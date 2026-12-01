import type { Volatile } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'

/** Which outbound proxy policy the plugin installs. */
export type ProxyMode = 'none' | 'manual' | 'system'

/** Raw manual-mode fields. Blank strings are treated as unset. */
export interface ManualProxyInput {
  proxyUrl?: string | undefined
  httpProxy?: string | undefined
  httpsProxy?: string | undefined
  allProxy?: string | undefined
  noProxy?: string | undefined
}

/** Effective manual URLs after `proxyUrl` fills an empty scheme. */
export interface ResolvedManualProxy {
  httpProxy?: string
  httpsProxy?: string
  allProxy?: string
  noProxy?: string
}

/** Volatile plugin config. Every user field is a fixed top-level leaf. */
export interface Config {
  mode: Volatile<ProxyMode>
  proxyUrl: Volatile<string | undefined>
  httpProxy: Volatile<string | undefined>
  httpsProxy: Volatile<string | undefined>
  allProxy: Volatile<string | undefined>
  noProxy: Volatile<string | undefined>
  allowH2: Volatile<boolean | undefined>
}

const modeDescription = 'Proxy mode: none (direct), manual (configured URLs), or system (launch environment, then the OS proxy).'
const proxyUrlDescription = 'Manual-mode URL used for both HTTP and HTTPS when the matching field is empty.'
const httpProxyDescription = 'Manual-mode HTTP proxy URL. Overrides proxyUrl for HTTP.'
const httpsProxyDescription = 'Manual-mode HTTPS proxy URL. Overrides proxyUrl for HTTPS.'
const allProxyDescription = 'Manual-mode ALL_PROXY fallback for a scheme that has no URL of its own.'
const noProxyDescription = 'Comma-separated hosts that bypass the proxy. CIDR entries are not matched.'
const allowH2Description = 'Allow the proxy dispatcher to negotiate HTTP/2. Leave unset for undici\'s default; false pins HTTP/1.1.'

export const Config: Schema<Config> = Schema.object({
  mode: Schema.union(['none', 'manual', 'system'] as const).default('system').description(modeDescription).volatile(),
  proxyUrl: Schema.string().description(proxyUrlDescription).volatile(),
  httpProxy: Schema.string().description(httpProxyDescription).volatile(),
  httpsProxy: Schema.string().description(httpsProxyDescription).volatile(),
  allProxy: Schema.string().description(allProxyDescription).volatile(),
  noProxy: Schema.string().description(noProxyDescription).volatile(),
  allowH2: Schema.boolean().description(allowH2Description).volatile(),
}).i18n({
  en: {
    $description: 'Outbound HTTP proxy for model calls and other fetch traffic.',
    mode: modeDescription,
    proxyUrl: proxyUrlDescription,
    httpProxy: httpProxyDescription,
    httpsProxy: httpsProxyDescription,
    allProxy: allProxyDescription,
    noProxy: noProxyDescription,
    allowH2: allowH2Description,
  },
  zh: {
    $description: '模型调用和其它 fetch 流量的出站 HTTP 代理。',
    mode: '代理模式：none 直连，manual 使用配置的 URL，system 先用启动环境变量，再用操作系统代理。',
    proxyUrl: '手动模式下 HTTP 与 HTTPS 共用的代理 URL。某协议单独填写后，以单独填写的为准。',
    httpProxy: '手动模式的 HTTP 代理 URL，优先于 proxyUrl。',
    httpsProxy: '手动模式的 HTTPS 代理 URL，优先于 proxyUrl。',
    allProxy: '手动模式的 ALL_PROXY。只在对应协议没有自己的 URL 时作为后备。',
    noProxy: '不走代理的主机列表，逗号分隔。不支持 CIDR。',
    allowH2: '是否允许代理连接协商 HTTP/2。留空使用 undici 默认；false 固定为 HTTP/1.1。',
  },
}) as Schema<Config>

/** Plain snapshot of one config read. Optional keys are omitted when unset. */
export interface ConfigSnapshot {
  mode: ProxyMode
  proxyUrl?: string
  httpProxy?: string
  httpsProxy?: string
  allProxy?: string
  noProxy?: string
  allowH2?: boolean
}

/** Trim a config string. Blank becomes unset. */
export function blankToUndefined(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/** Read every volatile leaf once. */
export function readSnapshot(config: Config): ConfigSnapshot {
  const allowH2 = config.allowH2.get()
  const proxyUrl = blankToUndefined(config.proxyUrl.get())
  const httpProxy = blankToUndefined(config.httpProxy.get())
  const httpsProxy = blankToUndefined(config.httpsProxy.get())
  const allProxy = blankToUndefined(config.allProxy.get())
  const noProxy = blankToUndefined(config.noProxy.get())
  return {
    mode: config.mode.get(),
    ...proxyUrl === undefined ? {} : { proxyUrl },
    ...httpProxy === undefined ? {} : { httpProxy },
    ...httpsProxy === undefined ? {} : { httpsProxy },
    ...allProxy === undefined ? {} : { allProxy },
    ...noProxy === undefined ? {} : { noProxy },
    ...allowH2 === undefined ? {} : { allowH2 },
  }
}

/**
 * Replace credential userinfo with `***@`.
 * Valid URLs go through the URL parser. Malformed text is scrubbed too, including
 * whitespace, commas, semicolons, parentheses, a schemeless `user:secret@host`
 * authority, and userinfo that itself contains `@`.
 */
export function redactProxyUrl(url: string): string {
  try {
    const parsed = new URL(url)
    // `user:secret@host` parses as the scheme `user:` and a path, not as an authority.
    const hasAuthority = url.slice(parsed.protocol.length).startsWith('//')
    if (!hasAuthority) return scrubCredentials(url)
    if (parsed.username === '' && parsed.password === '') return url
    const host = parsed.hostname.startsWith('[')
      ? parsed.hostname
      : parsed.hostname.includes(':') ? `[${parsed.hostname}]` : parsed.hostname
    const port = parsed.port === '' ? '' : `:${parsed.port}`
    const suffix = parsed.pathname === '/' && parsed.search === '' && parsed.hash === ''
      ? ''
      : `${parsed.pathname}${parsed.search}${parsed.hash}`
    return `${parsed.protocol}//***@${host}${port}${suffix}`
  } catch {
    return scrubCredentials(url)
  }
}

const SCHEMELESS_USERINFO = /(^|[^\w%+.-])([^\s/"'),;]*:[^\s/"'),;]*)@([^\s@/"'),;]+)/g

/**
 * Whitespace ends the host after userinfo. A space before the final `@`
 * stays inside a malformed password such as `user:sec ret@host`.
 */
function authorityEnd(text: string, from: number): number {
  let seenAt = false
  for (let index = from; index < text.length; index += 1) {
    const char = text[index] ?? ''
    if (char === '/' || char === '?' || char === '#') return index
    if (char === '@') {
      seenAt = true
      continue
    }
    if (seenAt && /\s/.test(char) && !laterAtInSameAuthority(text, index + 1)) return index
  }
  return text.length
}

/** True when a later `@` still belongs to this authority, not a following URL. */
function laterAtInSameAuthority(text: string, from: number): boolean {
  for (let index = from; index < text.length; index += 1) {
    const char = text[index] ?? ''
    if (char === '/' || char === '?' || char === '#') return false
    if (char === ':' && text.startsWith('//', index + 1)) return false
    if (char === '@') return true
  }
  return false
}

/** Replace `scheme://userinfo@host` through the last `@` in that authority. */
function scrubSchemeUserinfo(text: string): string {
  const schemeRe = /[a-z][a-z0-9+.-]*:\/\//gi
  let result = ''
  let cursor = 0
  for (const match of text.matchAll(schemeRe)) {
    const start = match.index ?? 0
    if (start < cursor) continue
    const scheme = match[0]
    const end = authorityEnd(text, start + scheme.length)
    const span = text.slice(start + scheme.length, end)
    const lastAt = span.lastIndexOf('@')
    result += text.slice(cursor, start)
    result += lastAt === -1 ? text.slice(start, end) : `${scheme}***@${span.slice(lastAt + 1)}`
    cursor = end
  }
  result += text.slice(cursor)
  return result
}

/** Remove credential-like authorities from a diagnostic string. */
function scrubCredentials(text: string): string {
  return scrubSchemeUserinfo(text).replace(SCHEMELESS_USERINFO, '$1***@$3')
}

/** Redact every credential-like authority in a diagnostic sentence. */
export function redactSecrets(text: string): string {
  return scrubCredentials(text)
}

function assertProxyUrl(field: string, value: string): void {
  const shown = redactProxyUrl(value)
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error(`Manual proxy ${field} is not a valid URL (${shown}). Use an http:// or https:// URL such as http://127.0.0.1:7890.`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Manual proxy ${field} uses ${parsed.protocol}// (${shown}), which is not supported. Set an http:// or https:// URL. SOCKS and PAC proxies are not supported.`)
  }
  if (parsed.hostname === '') {
    throw new Error(`Manual proxy ${field} (${shown}) is missing a hostname.`)
  }
  if (parsed.port === '0') {
    throw new Error(`Manual proxy ${field} (${shown}) uses port 0, which is not a valid proxy port.`)
  }
  const path = parsed.pathname.replace(/\/+$/, '')
  if (path.toLowerCase().endsWith('.pac')) {
    throw new Error(`Manual proxy ${field} (${shown}) is a PAC file. PAC proxies are not supported. Set an http:// or https:// proxy endpoint.`)
  }
}

/**
 * Validate manual URLs and resolve effective scheme URLs.
 * Call this only when `mode === 'manual'`. `none` and `system` keep stale manual fields.
 * @throws Error when no proxy URL is set, or any non-empty proxy URL is not `http:`/`https:` with a hostname.
 */
export function resolveManualProxy(input: ManualProxyInput): ResolvedManualProxy {
  const proxyUrl = blankToUndefined(input.proxyUrl)
  const httpProxy = blankToUndefined(input.httpProxy)
  const httpsProxy = blankToUndefined(input.httpsProxy)
  const allProxy = blankToUndefined(input.allProxy)
  const noProxy = blankToUndefined(input.noProxy)
  if (proxyUrl === undefined && httpProxy === undefined && httpsProxy === undefined && allProxy === undefined) {
    throw new Error('Manual proxy mode needs an http:// or https:// URL in proxyUrl, httpProxy, httpsProxy, or allProxy. Example: /proxy manual http://127.0.0.1:7890')
  }
  const named = [
    ['proxyUrl', proxyUrl],
    ['httpProxy', httpProxy],
    ['httpsProxy', httpsProxy],
    ['allProxy', allProxy],
  ] as const
  for (const [field, value] of named) {
    if (value !== undefined) assertProxyUrl(field, value)
  }
  const effectiveHttp = httpProxy ?? proxyUrl
  const effectiveHttps = httpsProxy ?? proxyUrl
  return {
    ...effectiveHttp === undefined ? {} : { httpProxy: effectiveHttp },
    ...effectiveHttps === undefined ? {} : { httpsProxy: effectiveHttps },
    ...allProxy === undefined ? {} : { allProxy },
    ...noProxy === undefined ? {} : { noProxy },
  }
}
