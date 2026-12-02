import type { Volatile } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { blankToUndefined, resolveEffectiveManualUrls, validateManualProxyUrl } from './shared/validate.js'

export { redactProxyUrl, redactSecrets } from './shared/redact.js'
export { blankToUndefined } from './shared/validate.js'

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
    if (value === undefined) continue
    const message = validateManualProxyUrl(value, field)
    if (message !== undefined) throw new Error(message)
  }
  return {
    ...resolveEffectiveManualUrls({ proxyUrl, httpProxy, httpsProxy, allProxy }),
    ...noProxy === undefined ? {} : { noProxy },
  }
}
