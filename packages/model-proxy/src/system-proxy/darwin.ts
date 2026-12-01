import { bypassList, proxyUrlFromHostPort, type OsProxy } from './shared.js'

interface ScutilDump {
  values: Map<string, string>
  exceptions: string[]
}

function braceCount(line: string, brace: '{' | '}'): number {
  let count = 0
  for (const char of line) {
    if (char === brace) count += 1
  }
  return count
}

/**
 * Parse `scutil --proxy` dictionary text.
 * Only the top-level dictionary is used. Nested `__SCOPED__` and per-interface
 * dictionaries are ignored, including their exception lists.
 */
export function parseScutilProxy(stdout: string): ScutilDump {
  const values = new Map<string, string>()
  const exceptions: string[] = []
  let depth = 0
  let exceptionsAt = -1
  for (const line of stdout.split(/\r?\n/)) {
    const opens = braceCount(line, '{')
    const closes = braceCount(line, '}')
    const topLevel = depth <= 1
    if (exceptionsAt >= 0 && depth === exceptionsAt) {
      const item = /^\s*\d+\s*:\s*(.*?)\s*$/.exec(line)
      if (item?.[1] !== undefined && item[1] !== '' && !item[1].startsWith('<')) exceptions.push(item[1])
    } else if (topLevel && /^\s*ExceptionsList\s*:/.test(line) && opens > closes) {
      exceptionsAt = depth + 1
    } else if (topLevel) {
      const field = /^\s*([A-Za-z][A-Za-z0-9]*)\s*:\s*(.*?)\s*$/.exec(line)
      if (field?.[1] !== undefined && field[2] !== undefined && !field[2].startsWith('<')) {
        values.set(field[1], field[2])
      }
    }
    depth += opens - closes
    if (depth < 0) depth = 0
    if (exceptionsAt >= 0 && depth < exceptionsAt) exceptionsAt = -1
  }
  return { values, exceptions }
}

function enabled(value: string | undefined): boolean {
  return value !== undefined && Number.parseInt(value.trim(), 10) === 1
}

/** Map a `scutil --proxy` dump to HTTP/HTTPS URLs and warnings. */
export function proxyFromScutil(stdout: string): OsProxy {
  const dump = parseScutilProxy(stdout)
  const warnings: string[] = []
  const httpProxy = enabled(dump.values.get('HTTPEnable'))
    ? proxyUrlFromHostPort(dump.values.get('HTTPProxy') ?? '', dump.values.get('HTTPPort'))
    : undefined
  const httpsProxy = enabled(dump.values.get('HTTPSEnable'))
    ? proxyUrlFromHostPort(dump.values.get('HTTPSProxy') ?? '', dump.values.get('HTTPSPort'))
    : undefined
  if (enabled(dump.values.get('HTTPEnable')) && httpProxy === undefined) {
    warnings.push('macOS HTTP proxy is enabled but HTTPProxy or HTTPPort is missing or invalid.')
  }
  if (enabled(dump.values.get('HTTPSEnable')) && httpsProxy === undefined) {
    warnings.push('macOS HTTPS proxy is enabled but HTTPSProxy or HTTPSPort is missing or invalid.')
  }
  const pacEnabled = enabled(dump.values.get('ProxyAutoConfigEnable'))
  const pacUrl = dump.values.get('ProxyAutoConfigURLString')
  if (pacEnabled || (pacUrl !== undefined && pacUrl.trim() !== '')) {
    warnings.push('macOS proxy auto-config (PAC) is enabled and is not supported. HTTP and HTTPS proxies are still used when present.')
  }
  if (enabled(dump.values.get('SOCKSEnable')) && httpProxy === undefined && httpsProxy === undefined) {
    warnings.push('macOS SOCKS proxy is enabled without an HTTP or HTTPS proxy. SOCKS is not supported; connecting directly.')
  }
  if (enabled(dump.values.get('ExcludeSimpleHostnames'))) {
    warnings.push('macOS ExcludeSimpleHostnames is enabled. Simple-hostname bypass is not honored by @deepseek-ai/dsh-http-proxy.')
  }
  const bypass = bypassList(dump.exceptions, 'macOS ExceptionsList')
  warnings.push(...bypass.warnings)
  if (httpProxy === undefined && httpsProxy === undefined) {
    return {
      warnings,
      ...bypass.noProxy === undefined ? {} : { noProxy: bypass.noProxy },
    }
  }
  return {
    ...httpProxy === undefined ? {} : { httpProxy },
    ...httpsProxy === undefined ? {} : { httpsProxy },
    ...bypass.noProxy === undefined ? {} : { noProxy: bypass.noProxy },
    warnings,
  }
}
