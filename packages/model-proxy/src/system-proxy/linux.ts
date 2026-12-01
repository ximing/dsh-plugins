import { bypassList, directProxy, proxyUrlFromHostPort, type OsProxy } from './shared.js'

function unescapeQuoted(body: string, quote: "'" | '"'): string {
  let out = ''
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index]
    if (char === '\\' && index + 1 < body.length) {
      const next = body[index + 1]
      if (next === quote || next === '\\') {
        out += next
        index += 1
        continue
      }
    }
    out += char
  }
  return out
}

/** Strip GVariant quotes from one `gsettings get` string value. */
export function parseGnomeString(stdout: string): string {
  const trimmed = stdout.trim()
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return unescapeQuoted(trimmed.slice(1, -1), "'")
  }
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return unescapeQuoted(trimmed.slice(1, -1), '"')
  }
  return trimmed
}

/** Parse a GVariant string, int, or `uint32` port. */
export function parseGnomePort(stdout: string): number | undefined {
  const trimmed = stdout.trim()
  const typed = /^(?:uint32|int32|uint16|int16)\s+(-?\d+)$/.exec(trimmed)
  const text = typed?.[1] ?? (/^-?\d+$/.test(trimmed) ? trimmed : undefined)
  if (text === undefined) return undefined
  const port = Number(text)
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return undefined
  return port
}

/** Parse a GVariant array of strings such as `['localhost', '::1']` or `["a\\"b"]`. */
export function parseGnomeStringList(stdout: string): string[] {
  const values: string[] = []
  for (let index = 0; index < stdout.length; index += 1) {
    const quote = stdout[index]
    if (quote !== "'" && quote !== '"') continue
    let body = ''
    index += 1
    while (index < stdout.length) {
      const char = stdout[index]
      if (char === '\\' && index + 1 < stdout.length) {
        const next = stdout[index + 1]
        if (next === quote || next === '\\') {
          body += next
          index += 2
          continue
        }
      }
      if (char === quote) break
      body += char
      index += 1
    }
    values.push(body)
  }
  return values
}

/** Classify `org.gnome.system.proxy` mode. */
export function parseGnomeMode(stdout: string): 'none' | 'manual' | 'auto' | 'unknown' {
  const mode = parseGnomeString(stdout)
  if (mode === 'none' || mode === 'manual' || mode === 'auto') return mode
  return 'unknown'
}

/** Build a proxy from already-read GNOME manual settings. */
export function proxyFromGnomeManual(input: {
  httpHost: string
  httpPort: number | undefined
  httpsHost: string
  httpsPort: number | undefined
  ignoreHosts: readonly string[]
  socksHost?: string | undefined
  socksPort?: number | undefined
}): OsProxy {
  const warnings: string[] = []
  const socksHost = input.socksHost?.trim() ?? ''
  if (socksHost !== '' && input.socksPort !== undefined && input.socksPort > 0) {
    warnings.push('GNOME SOCKS proxy is set and is not supported by @deepseek-ai/dsh-http-proxy. HTTP and HTTPS proxies are still used when they are set; otherwise the connection is direct.')
  }
  const httpProxy = input.httpHost.trim() === ''
    ? undefined
    : proxyUrlFromHostPort(input.httpHost, input.httpPort === undefined ? undefined : String(input.httpPort))
  const httpsProxy = input.httpsHost.trim() === ''
    ? undefined
    : proxyUrlFromHostPort(input.httpsHost, input.httpsPort === undefined ? undefined : String(input.httpsPort))
  if (input.httpHost.trim() !== '' && httpProxy === undefined) {
    warnings.push('GNOME HTTP proxy host is set but the port is missing or invalid.')
  }
  if (input.httpsHost.trim() !== '' && httpsProxy === undefined) {
    warnings.push('GNOME HTTPS proxy host is set but the port is missing or invalid.')
  }
  const bypass = bypassList([...input.ignoreHosts], 'GNOME ignore-hosts')
  warnings.push(...bypass.warnings)
  if (httpProxy === undefined && httpsProxy === undefined) return directProxy(warnings)
  return {
    ...httpProxy === undefined ? {} : { httpProxy },
    ...httpsProxy === undefined ? {} : { httpsProxy },
    ...bypass.noProxy === undefined ? {} : { noProxy: bypass.noProxy },
    warnings,
  }
}
