import { redactProxyUrl, redactSecrets, type ConfigSnapshot } from './config.js'
import type { InstalledProxy } from './env.js'

function show(value: string | undefined, unset = '(unset)'): string {
  return value === undefined || value === '' ? unset : value
}

/** Status text. Proxy URLs are redacted again so a raw value cannot leak. */
export function formatProxyStatus(
  configured: ConfigSnapshot,
  installed: InstalledProxy | undefined,
  lastError: string | undefined,
): string {
  const warnings = installed?.warnings ?? []
  return [
    'Proxy status',
    `configured mode: ${configured.mode}`,
    `active mode: ${installed?.mode ?? '(none)'}`,
    `active source: ${installed?.source ?? '(none)'}`,
    `http: ${show(installed?.httpProxy === undefined ? undefined : redactProxyUrl(installed.httpProxy))}`,
    `https: ${show(installed?.httpsProxy === undefined ? undefined : redactProxyUrl(installed.httpsProxy))}`,
    `all: ${show(installed?.allProxy === undefined ? undefined : redactProxyUrl(installed.allProxy))}`,
    `noProxy: ${show(installed?.noProxy === undefined ? undefined : redactSecrets(installed.noProxy))}`,
    `allowH2: ${installed?.allowH2 === undefined ? '(default)' : String(installed.allowH2)}`,
    `warnings: ${warnings.length === 0 ? '(none)' : warnings.map((warning) => redactSecrets(warning)).join('; ')}`,
    `lastError: ${lastError === undefined ? '(none)' : redactSecrets(lastError)}`,
  ].join('\n')
}
