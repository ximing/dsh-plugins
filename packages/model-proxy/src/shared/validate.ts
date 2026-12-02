/**
 * Pure proxy-field checks shared by the Host and the browser panel.
 * No Node built-ins and no Schemastery: the client bundle inlines this file.
 */
import { redactProxyUrl } from './redact.js'

/** Why a manual proxy URL was rejected. Empty text is not an issue. */
export type ManualProxyUrlIssue = 'invalid' | 'scheme' | 'hostname' | 'port' | 'pac'

/** Trim a config string. Blank becomes unset. */
export function blankToUndefined(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

interface Inspection {
  issue: ManualProxyUrlIssue
  protocol?: string
}

function inspect(value: string): Inspection | undefined {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return { issue: 'invalid' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { issue: 'scheme', protocol: parsed.protocol }
  }
  if (parsed.hostname === '') return { issue: 'hostname' }
  if (parsed.port === '0') return { issue: 'port' }
  const path = parsed.pathname.replace(/\/+$/, '')
  if (path.toLowerCase().endsWith('.pac')) return { issue: 'pac' }
  return undefined
}

/** Classify a manual proxy URL. Blank text is accepted (the field is unset). */
export function manualProxyUrlIssue(value: string): ManualProxyUrlIssue | undefined {
  const trimmed = value.trim()
  if (trimmed === '') return undefined
  return inspect(trimmed)?.issue
}

/**
 * Validate one manual proxy URL.
 * @returns The Host's error sentence, or undefined when the value is blank or acceptable.
 * The sentence redacts userinfo. `field` is the config key named in the sentence.
 */
export function validateManualProxyUrl(value: string, field: string): string | undefined {
  const trimmed = value.trim()
  if (trimmed === '') return undefined
  const found = inspect(trimmed)
  if (found === undefined) return undefined
  const shown = redactProxyUrl(trimmed)
  switch (found.issue) {
    case 'invalid':
      return `Manual proxy ${field} is not a valid URL (${shown}). Use an http:// or https:// URL such as http://127.0.0.1:7890.`
    case 'scheme':
      return `Manual proxy ${field} uses ${found.protocol ?? ''}// (${shown}), which is not supported. Set an http:// or https:// URL. SOCKS and PAC proxies are not supported.`
    case 'hostname':
      return `Manual proxy ${field} (${shown}) is missing a hostname.`
    case 'port':
      return `Manual proxy ${field} (${shown}) uses port 0, which is not a valid proxy port.`
    case 'pac':
      return `Manual proxy ${field} (${shown}) is a PAC file. PAC proxies are not supported. Set an http:// or https:// proxy endpoint.`
    default: {
      const unreachable: never = found.issue
      return unreachable
    }
  }
}

/**
 * Reject a bypass list that carries a scheme or userinfo.
 * @returns An error sentence, or undefined when the value is blank or a host list.
 */
export function validateNoProxy(value: string): string | undefined {
  const trimmed = value.trim()
  if (trimmed === '') return undefined
  if (trimmed.includes('://') || trimmed.includes('@')) {
    return 'Invalid noProxy value. Use comma-separated hostnames or patterns without schemes or credentials, for example localhost,.internal.'
  }
  return undefined
}

/** Effective manual URLs after `proxyUrl` fills an empty scheme. Does not validate. */
export interface EffectiveManualUrls {
  httpProxy?: string
  httpsProxy?: string
  allProxy?: string
}

/** Resolve the URLs manual mode would install. Blank fields are omitted. */
export function resolveEffectiveManualUrls(input: {
  proxyUrl?: string | undefined
  httpProxy?: string | undefined
  httpsProxy?: string | undefined
  allProxy?: string | undefined
}): EffectiveManualUrls {
  const proxyUrl = blankToUndefined(input.proxyUrl)
  const httpProxy = blankToUndefined(input.httpProxy)
  const httpsProxy = blankToUndefined(input.httpsProxy)
  const allProxy = blankToUndefined(input.allProxy)
  const effectiveHttp = httpProxy ?? proxyUrl
  const effectiveHttps = httpsProxy ?? proxyUrl
  return {
    ...effectiveHttp === undefined ? {} : { httpProxy: effectiveHttp },
    ...effectiveHttps === undefined ? {} : { httpsProxy: effectiveHttps },
    ...allProxy === undefined ? {} : { allProxy },
  }
}
