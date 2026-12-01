import { redactProxyUrl } from '../config.js'
import { acceptedHttpUrl, bypassList, directProxy, proxyUrlFromHostPort, type OsProxy } from './shared.js'

const LOCAL_BYPASS_WARNING = 'Windows ProxyOverride <local> means dotless intranet hostnames. @deepseek-ai/dsh-http-proxy does not support that bypass. Loopback is still bypassed automatically.'

/** Parse `reg query` stdout into name/value pairs. */
export function parseRegistryQuery(stdout: string): Map<string, string> {
  const values = new Map<string, string>()
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z][A-Za-z0-9]*)\s+REG_\w+\s+(.*?)\s*$/.exec(line)
    if (match?.[1] === undefined || match[2] === undefined) continue
    values.set(match[1], match[2])
  }
  return values
}

function proxyEnabled(value: string | undefined): boolean {
  if (value === undefined) return false
  const trimmed = value.trim().toLowerCase()
  const parsed = trimmed.startsWith('0x') ? Number.parseInt(trimmed, 16) : Number.parseInt(trimmed, 10)
  return parsed === 1
}

function normalizeServer(raw: string): { url?: string, warning?: string } {
  const trimmed = raw.trim()
  if (trimmed === '') return {}
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    const url = acceptedHttpUrl(trimmed)
    if (url !== undefined) return { url }
    let protocol = 'unknown'
    try {
      protocol = new URL(trimmed).protocol
    } catch {
      protocol = 'malformed'
    }
    return { warning: `Ignoring Windows proxy ${redactProxyUrl(trimmed)} (${protocol}). Only http:// and https:// proxies are used.` }
  }
  const bracketed = /^\[([^\]]+)\]:(\d+)$/.exec(trimmed)
  if (bracketed?.[1] !== undefined && bracketed[2] !== undefined) {
    const url = proxyUrlFromHostPort(bracketed[1], bracketed[2])
    return url === undefined ? { warning: `Ignoring malformed Windows proxy ${redactProxyUrl(trimmed)}.` } : { url }
  }
  const hostPort = /^(.*):(\d+)$/.exec(trimmed)
  if (hostPort?.[1] !== undefined && hostPort[2] !== undefined) {
    const url = proxyUrlFromHostPort(hostPort[1], hostPort[2])
    return url === undefined ? { warning: `Ignoring malformed Windows proxy ${redactProxyUrl(trimmed)}.` } : { url }
  }
  return { warning: `Ignoring malformed Windows proxy ${redactProxyUrl(trimmed)}.` }
}

function parseProxyServer(raw: string): { httpProxy?: string, httpsProxy?: string, warnings: string[] } {
  const warnings: string[] = []
  if (!raw.includes('=')) {
    const normalized = normalizeServer(raw)
    if (normalized.warning !== undefined) warnings.push(normalized.warning)
    if (normalized.url === undefined) return { warnings }
    return { httpProxy: normalized.url, httpsProxy: normalized.url, warnings }
  }
  let httpProxy: string | undefined
  let httpsProxy: string | undefined
  for (const part of raw.split(';')) {
    const separator = part.indexOf('=')
    if (separator <= 0) continue
    const scheme = part.slice(0, separator).trim().toLowerCase()
    const value = part.slice(separator + 1).trim()
    if (scheme === 'socks' || scheme.startsWith('socks')) {
      warnings.push('Ignoring socks= in Windows ProxyServer. SOCKS proxies are not supported.')
      continue
    }
    if (scheme !== 'http' && scheme !== 'https') continue
    const normalized = normalizeServer(value)
    if (normalized.warning !== undefined) warnings.push(normalized.warning)
    if (normalized.url === undefined) continue
    if (scheme === 'http') httpProxy = normalized.url
    else httpsProxy = normalized.url
  }
  return {
    ...httpProxy === undefined ? {} : { httpProxy },
    ...httpsProxy === undefined ? {} : { httpsProxy },
    warnings,
  }
}

function parseOverride(raw: string | undefined): { noProxy?: string, warnings: string[] } {
  if (raw === undefined || raw.trim() === '') return { warnings: [] }
  const entries: string[] = []
  const warnings: string[] = []
  let sawLocal = false
  for (const part of raw.split(';')) {
    const token = part.trim()
    if (token === '' || /\s/.test(token)) continue
    if (token.toLowerCase() === '<local>') {
      sawLocal = true
      continue
    }
    entries.push(token)
  }
  if (sawLocal) warnings.push(LOCAL_BYPASS_WARNING)
  const bypass = bypassList(entries, 'Windows ProxyOverride')
  return {
    ...bypass.noProxy === undefined ? {} : { noProxy: bypass.noProxy },
    warnings: [...warnings, ...bypass.warnings],
  }
}

/** Map Internet Settings registry text to HTTP/HTTPS URLs and warnings. */
export function proxyFromRegistry(stdout: string): OsProxy {
  const values = parseRegistryQuery(stdout)
  const warnings: string[] = []
  const autoConfig = values.get('AutoConfigURL')
  if (autoConfig !== undefined && autoConfig.trim() !== '') {
    warnings.push('Windows AutoConfigURL (PAC) is set and is not supported.')
  }
  if (!proxyEnabled(values.get('ProxyEnable'))) return directProxy(warnings)
  const server = values.get('ProxyServer')
  if (server === undefined || server.trim() === '') {
    warnings.push('Windows ProxyEnable is on but ProxyServer is empty.')
    return directProxy(warnings)
  }
  const parsed = parseProxyServer(server)
  warnings.push(...parsed.warnings)
  const bypass = parseOverride(values.get('ProxyOverride'))
  warnings.push(...bypass.warnings)
  if (parsed.httpProxy === undefined && parsed.httpsProxy === undefined) return directProxy(warnings)
  return {
    ...parsed.httpProxy === undefined ? {} : { httpProxy: parsed.httpProxy },
    ...parsed.httpsProxy === undefined ? {} : { httpsProxy: parsed.httpsProxy },
    ...bypass.noProxy === undefined ? {} : { noProxy: bypass.noProxy },
    warnings,
  }
}
