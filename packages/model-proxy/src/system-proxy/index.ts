import { proxyFromScutil } from './darwin.js'
import { parseGnomeMode, parseGnomePort, parseGnomeString, parseGnomeStringList, proxyFromGnomeManual } from './linux.js'
import { execFileCommand, SYSTEM_PROXY_TIMEOUT_MS, type CommandOutput, type CommandRunner } from './run.js'
import { directProxy, splitBypass, type OsProxy } from './shared.js'
import { proxyFromRegistry } from './win32.js'

export { proxyFromScutil, parseScutilProxy } from './darwin.js'
export { parseGnomeMode, parseGnomePort, parseGnomeString, parseGnomeStringList, proxyFromGnomeManual } from './linux.js'
export { execFileCommand, SYSTEM_PROXY_TIMEOUT_MS, type CommandOutput, type CommandRunner } from './run.js'
export { isCidrEntry, proxyUrlFromHostPort, type OsProxy } from './shared.js'
export { parseRegistryQuery, proxyFromRegistry } from './win32.js'

/** Where a system-mode lookup came from when launch env had no proxy URL. */
export type OsProxySource = 'os-darwin' | 'os-win32' | 'os-linux' | 'system-direct'

/** OS discovery plus the launch-env bypass list merged into `noProxy`. */
export interface DiscoveredProxy extends OsProxy {
  source: OsProxySource
}

export interface DiscoverRequest {
  platform: NodeJS.Platform
  run: CommandRunner
  launchNoProxy?: string | undefined
  timeoutMs?: number | undefined
}

function commandFailure(file: string, error: unknown): string {
  const timedOut = typeof error === 'object' && error !== null && 'killed' in error && (error as { killed?: boolean }).killed === true
  if (timedOut) return `${file} timed out during OS proxy discovery; connecting directly.`
  const code = typeof error === 'object' && error !== null && 'code' in error ? (error as { code?: unknown }).code : undefined
  if (code === 'ENOENT') return `${file} is not available; connecting directly.`
  const message = error instanceof Error ? error.message : String(error)
  return `${file} failed during OS proxy discovery (${message}); connecting directly.`
}

async function runCommand(run: CommandRunner, file: string, args: readonly string[], timeout: number): Promise<CommandOutput> {
  return run(file, args, { timeout })
}

function withLaunchBypass(proxy: OsProxy, launchNoProxy: string | undefined, source: OsProxySource): DiscoveredProxy {
  if (proxy.httpProxy === undefined && proxy.httpsProxy === undefined) {
    return { ...directProxy(proxy.warnings), source: 'system-direct' }
  }
  const merged = [...splitBypass(proxy.noProxy), ...splitBypass(launchNoProxy)]
  const noProxy = [...new Set(merged)]
  return {
    ...proxy.httpProxy === undefined ? {} : { httpProxy: proxy.httpProxy },
    ...proxy.httpsProxy === undefined ? {} : { httpsProxy: proxy.httpsProxy },
    ...noProxy.length === 0 ? {} : { noProxy: noProxy.join(',') },
    warnings: proxy.warnings,
    source,
  }
}

async function discoverDarwin(run: CommandRunner, timeout: number): Promise<OsProxy> {
  try {
    const result = await runCommand(run, 'scutil', ['--proxy'], timeout)
    return proxyFromScutil(result.stdout)
  } catch (error) {
    return directProxy([commandFailure('scutil', error)])
  }
}

async function discoverWindows(run: CommandRunner, timeout: number): Promise<OsProxy> {
  try {
    const result = await runCommand(run, 'reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'], timeout)
    return proxyFromRegistry(result.stdout)
  } catch (error) {
    return directProxy([commandFailure('reg', error)])
  }
}

async function gnomeGet(run: CommandRunner, timeout: number, schema: string, key: string): Promise<string> {
  const result = await runCommand(run, 'gsettings', ['get', schema, key], timeout)
  return result.stdout
}

async function discoverLinux(run: CommandRunner, timeout: number): Promise<OsProxy> {
  let modeText: string
  try {
    modeText = await gnomeGet(run, timeout, 'org.gnome.system.proxy', 'mode')
  } catch (error) {
    return directProxy([commandFailure('gsettings', error)])
  }
  const mode = parseGnomeMode(modeText)
  if (mode === 'none') return directProxy([])
  if (mode === 'auto') {
    return directProxy(['GNOME proxy mode is auto (PAC), which is not supported; connecting directly.'])
  }
  if (mode === 'unknown') {
    return directProxy([`GNOME proxy mode ${parseGnomeString(modeText)} is not recognized; connecting directly.`])
  }
  try {
    const [httpHost, httpPort, httpsHost, httpsPort, ignoreHosts, socksHost, socksPort] = await Promise.all([
      gnomeGet(run, timeout, 'org.gnome.system.proxy.http', 'host'),
      gnomeGet(run, timeout, 'org.gnome.system.proxy.http', 'port'),
      gnomeGet(run, timeout, 'org.gnome.system.proxy.https', 'host'),
      gnomeGet(run, timeout, 'org.gnome.system.proxy.https', 'port'),
      gnomeGet(run, timeout, 'org.gnome.system.proxy', 'ignore-hosts'),
      gnomeGet(run, timeout, 'org.gnome.system.proxy.socks', 'host'),
      gnomeGet(run, timeout, 'org.gnome.system.proxy.socks', 'port'),
    ])
    return proxyFromGnomeManual({
      httpHost: parseGnomeString(httpHost),
      httpPort: parseGnomePort(httpPort),
      httpsHost: parseGnomeString(httpsHost),
      httpsPort: parseGnomePort(httpsPort),
      ignoreHosts: parseGnomeStringList(ignoreHosts),
      socksHost: parseGnomeString(socksHost),
      socksPort: parseGnomePort(socksPort),
    })
  } catch (error) {
    return directProxy([commandFailure('gsettings', error)])
  }
}

/**
 * Best-effort OS proxy discovery. Never throws.
 * A failure, timeout, PAC, or SOCKS-only configuration becomes a direct result plus warnings.
 */
export async function discoverSystemProxy(request: DiscoverRequest): Promise<DiscoveredProxy> {
  const timeout = request.timeoutMs ?? SYSTEM_PROXY_TIMEOUT_MS
  const run = request.run
  let proxy: OsProxy
  let source: OsProxySource
  switch (request.platform) {
    case 'darwin':
      proxy = await discoverDarwin(run, timeout)
      source = 'os-darwin'
      break
    case 'win32':
      proxy = await discoverWindows(run, timeout)
      source = 'os-win32'
      break
    case 'linux':
      proxy = await discoverLinux(run, timeout)
      source = 'os-linux'
      break
    default:
      proxy = directProxy([`OS proxy discovery is not implemented for ${request.platform}; connecting directly.`])
      source = 'system-direct'
  }
  return withLaunchBypass(proxy, request.launchNoProxy, source)
}

/** The production runner. Tests inject their own. */
export const defaultCommandRunner: CommandRunner = execFileCommand
