import type { Context } from '@deepseek-ai/cordis'
import { resolveManualProxy, type ManualProxyInput, type ProxyMode } from './config.js'
import {
  defaultCommandRunner,
  discoverSystemProxy,
  type CommandRunner,
  type OsProxySource,
} from './system-proxy/index.js'

/**
 * What {@link installProxyFromEnvironment} reads. The package root does not export this type.
 * A value is unset when `get` returns undefined or the value is blank.
 */
export interface EnvLookup {
  get(name: string): { readonly value: string } | undefined
}

/** Where the installed policy came from. */
export type ProxySource = 'none' | 'manual' | 'launch-env' | OsProxySource

/** The policy currently installed, with proxy URLs already redacted. */
export interface InstalledProxy {
  readonly mode: ProxyMode
  readonly source: ProxySource
  readonly httpProxy?: string
  readonly httpsProxy?: string
  readonly allProxy?: string
  readonly noProxy?: string
  readonly allowH2?: boolean
  readonly warnings: readonly string[]
}

/** Resolved lookup plus the raw URLs it exposes. Callers redact before display. */
export interface ProxyResolution {
  readonly mode: ProxyMode
  readonly source: ProxySource
  readonly lookup: EnvLookup
  readonly warnings: readonly string[]
  readonly httpProxy?: string
  readonly httpsProxy?: string
  readonly allProxy?: string
  readonly noProxy?: string
}

/**
 * Optional test seam. Production leaves it unset and shells out with {@link defaultCommandRunner}.
 * Providing it does not change `none` or `manual`.
 */
export interface ModelProxyDiscovery {
  platform?: NodeJS.Platform
  run?: CommandRunner
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    modelProxyDiscovery?: ModelProxyDiscovery
  }
}

const LAUNCH_PROXY_NAMES = ['http_proxy', 'HTTP_PROXY', 'https_proxy', 'HTTPS_PROXY', 'all_proxy', 'ALL_PROXY'] as const

/** Lookup that installs a direct agent and ignores the shell environment. */
export const EMPTY_LOOKUP: EnvLookup = { get: () => undefined }

/** True when any launch-env proxy URL is non-blank. `no_proxy` alone does not count. */
export function lookupHasProxy(env: EnvLookup): boolean {
  return LAUNCH_PROXY_NAMES.some((name) => {
    const value = env.get(name)?.value
    return value !== undefined && value.trim() !== ''
  })
}

function readNamed(env: EnvLookup, lower: string): string | undefined {
  for (const name of [lower, lower.toUpperCase()]) {
    const value = env.get(name)?.value.trim()
    if (value !== undefined && value !== '') return value
  }
  return undefined
}

/** Build a lookup that answers only the names this policy sets. */
export function envLookupFrom(values: {
  httpProxy?: string | undefined
  httpsProxy?: string | undefined
  allProxy?: string | undefined
  noProxy?: string | undefined
}): EnvLookup {
  const map = new Map<string, string>()
  const assign = (names: readonly string[], value: string | undefined) => {
    if (value === undefined || value.trim() === '') return
    for (const name of names) map.set(name, value)
  }
  assign(['http_proxy', 'HTTP_PROXY'], values.httpProxy)
  assign(['https_proxy', 'HTTPS_PROXY'], values.httpsProxy)
  assign(['all_proxy', 'ALL_PROXY'], values.allProxy)
  assign(['no_proxy', 'NO_PROXY'], values.noProxy)
  return {
    get(name) {
      const value = map.get(name)
      return value === undefined ? undefined : { value }
    },
  }
}

function described(lookup: EnvLookup): Pick<ProxyResolution, 'httpProxy' | 'httpsProxy' | 'allProxy' | 'noProxy'> {
  const httpProxy = readNamed(lookup, 'http_proxy')
  const httpsProxy = readNamed(lookup, 'https_proxy')
  const allProxy = readNamed(lookup, 'all_proxy')
  const noProxy = readNamed(lookup, 'no_proxy')
  return {
    ...httpProxy === undefined ? {} : { httpProxy },
    ...httpsProxy === undefined ? {} : { httpsProxy },
    ...allProxy === undefined ? {} : { allProxy },
    ...noProxy === undefined ? {} : { noProxy },
  }
}

export interface ResolveProxyInput {
  mode: ProxyMode
  manual: ManualProxyInput
  launch: EnvLookup
  platform: NodeJS.Platform
  run: CommandRunner
}

/**
 * Choose the lookup for one mode.
 * `manual` throws on invalid URLs. `none` and `system` do not.
 * `system` returns `launch` itself when any launch proxy variable is set, so OS `http_proxy` cannot replace launch `ALL_PROXY`.
 */
export async function resolveProxyEnv(input: ResolveProxyInput): Promise<ProxyResolution> {
  if (input.mode === 'none') {
    return { mode: 'none', source: 'none', lookup: EMPTY_LOOKUP, warnings: [] }
  }
  if (input.mode === 'manual') {
    const manual = resolveManualProxy(input.manual)
    const lookup = envLookupFrom(manual)
    return { mode: 'manual', source: 'manual', lookup, warnings: [], ...described(lookup) }
  }
  if (lookupHasProxy(input.launch)) {
    return {
      mode: 'system',
      source: 'launch-env',
      lookup: input.launch,
      warnings: [],
      ...described(input.launch),
    }
  }
  const discovered = await discoverSystemProxy({
    platform: input.platform,
    run: input.run,
    launchNoProxy: readNamed(input.launch, 'no_proxy'),
  })
  const lookup = envLookupFrom(discovered)
  return {
    mode: 'system',
    source: discovered.source,
    lookup,
    warnings: discovered.warnings,
    ...described(lookup),
  }
}

/** Read the optional discovery override from a plugin context. */
export function discoveryFrom(ctx: Context): { platform: NodeJS.Platform, run: CommandRunner } {
  const discovery = ctx.get('modelProxyDiscovery')
  return {
    platform: discovery?.platform ?? process.platform,
    run: discovery?.run ?? defaultCommandRunner,
  }
}
