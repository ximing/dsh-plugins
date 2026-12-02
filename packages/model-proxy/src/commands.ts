import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-config-editor'
import {
  readSnapshot,
  redactSecrets,
  resolveManualProxy,
  type Config,
  type ManualProxyInput,
} from './config.js'
import { validateNoProxy } from './shared/validate.js'
import type { InstalledProxy } from './env.js'
import { formatProxyStatus } from './status.js'

/** Live view the command reads. The plugin updates it after each successful install. */
export interface ProxyView {
  installed(): InstalledProxy | undefined
  lastError(): string | undefined
}

const HELP = [
  '/proxy status',
  '/proxy none | off | direct',
  '/proxy system',
  '/proxy manual <http-or-https-url> [--no-proxy host1,host2]',
  '/proxy manual    switch to manual using the saved proxy URLs',
].join('\n')

const NOT_CONFIGURABLE = 'Proxy settings cannot be saved in this profile.'
const INVALID_NO_PROXY = 'Invalid --no-proxy value. Provide comma-separated hostnames or patterns without schemes or credentials, e.g. localhost,.internal.'
const SAFE_COMMAND = /^[a-z0-9-]+$/i
const SAFE_OPTION = /^--?[a-z0-9-]+$/i

/**
 * Quote a token only after the whole input is redacted, and only when that
 * token is a safe name. Anything else is omitted so a split credential cannot leak.
 */
function displayToken(rawInput: string, tokenIndex: number, pattern: RegExp): string {
  const token = redactSecrets(rawInput).trim().split(/\s+/).filter((part) => part !== '')[tokenIndex]
  if (token !== undefined && pattern.test(token)) return ` "${token}"`
  return ''
}

function aborted(signal: AbortSignal): CommandResult | undefined {
  if (!signal.aborted) return undefined
  return { kind: 'error', text: 'Proxy command was aborted.' }
}

function errorText(error: unknown): string {
  return redactSecrets(error instanceof Error ? error.message : String(error))
}

const SAVED: Record<'none' | 'system' | 'manual', string> = {
  none: 'Saved proxy config as none. A live update was triggered.',
  system: 'Saved proxy config as system. A live update was triggered.',
  manual: 'Saved proxy config as manual. A live update was triggered.',
}

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function manualFrom(record: Record<string, unknown>): ManualProxyInput {
  const proxyUrl = stringField(record.proxyUrl)
  const httpProxy = stringField(record.httpProxy)
  const httpsProxy = stringField(record.httpsProxy)
  const allProxy = stringField(record.allProxy)
  const noProxy = stringField(record.noProxy)
  return {
    ...proxyUrl === undefined ? {} : { proxyUrl },
    ...httpProxy === undefined ? {} : { httpProxy },
    ...httpsProxy === undefined ? {} : { httpsProxy },
    ...allProxy === undefined ? {} : { allProxy },
    ...noProxy === undefined ? {} : { noProxy },
  }
}

interface ManualArgs {
  url?: string
  noProxy?: string
}

function parseManual(rawInput: string, tokens: readonly string[], offset: number): ManualArgs | CommandResult {
  let url: string | undefined
  let noProxy: string | undefined
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (token === undefined) continue
    if (token.toLowerCase() === '--no-proxy') {
      const value = tokens[index + 1]
      if (value === undefined || value.startsWith('--')) {
        return { kind: 'error', text: 'manual --no-proxy requires a comma-separated host list.' }
      }
      if (validateNoProxy(value) !== undefined) {
        return { kind: 'error', text: INVALID_NO_PROXY }
      }
      noProxy = value
      index += 1
      continue
    }
    if (token.startsWith('--')) {
      return { kind: 'error', text: `Unknown manual option${displayToken(rawInput, offset + index, SAFE_OPTION)}. ${HELP}` }
    }
    if (url !== undefined) {
      return { kind: 'error', text: `manual accepts one proxy URL. ${HELP}` }
    }
    url = token
  }
  return {
    ...url === undefined ? {} : { url },
    ...noProxy === undefined ? {} : { noProxy },
  }
}

function isCommandResult(value: ManualArgs | CommandResult): value is CommandResult {
  return 'kind' in value
}

async function save(
  ctx: Context,
  signal: AbortSignal,
  change: (current: Record<string, unknown>) => Record<string, unknown>,
): Promise<CommandResult> {
  const stopped = aborted(signal)
  if (stopped !== undefined) return stopped
  const entry = ctx.fiber.entry
  const editor = ctx.get('configEditor')
  if (entry === undefined || editor === undefined) return { kind: 'error', text: NOT_CONFIGURABLE }
  try {
    await editor.edit(entry, (current) => change(current))
  } catch (error) {
    return { kind: 'error', text: errorText(error) }
  }
  return aborted(signal) ?? { kind: 'success', text: '' }
}

/**
 * `/proxy` handler. `commands` is optional; {@link registerProxyCommand} mounts this only while that service exists.
 */
export async function handleProxyCommand(
  ctx: Context,
  config: Config,
  view: ProxyView,
  invocation: CommandInvocation,
): Promise<CommandResult> {
  const stopped = aborted(invocation.signal)
  if (stopped !== undefined) return stopped
  const rawInput = invocation.rawInput
  const tokens = rawInput.trim().split(/\s+/).filter((token) => token !== '')
  const [head, ...rest] = tokens
  const command = head?.toLowerCase() ?? 'status'
  if (command === 'help') {
    if (rest.length > 0) return { kind: 'error', text: HELP }
    return { kind: 'success', text: HELP }
  }
  if (command === 'status' || command === '') {
    if (rest.length > 0) return { kind: 'error', text: `status does not take arguments. ${HELP}` }
    return { kind: 'success', text: formatProxyStatus(readSnapshot(config), view.installed(), view.lastError()) }
  }
  if (command === 'none' || command === 'off' || command === 'direct') {
    if (rest.length > 0) return { kind: 'error', text: `${command} does not take arguments. ${HELP}` }
    const saved = await save(ctx, invocation.signal, (current) => ({ ...current, mode: 'none' }))
    if (saved.kind === 'error') return saved
    return { kind: 'success', text: SAVED.none }
  }
  if (command === 'system') {
    if (rest.length > 0) return { kind: 'error', text: `system does not take arguments. ${HELP}` }
    const saved = await save(ctx, invocation.signal, (current) => ({ ...current, mode: 'system' }))
    if (saved.kind === 'error') return saved
    return { kind: 'success', text: SAVED.system }
  }
  if (command === 'manual') {
    const parsed = parseManual(rawInput, rest, tokens.length - rest.length)
    if (isCommandResult(parsed)) return parsed
    if (parsed.url === undefined) {
      try {
        resolveManualProxy(readSnapshot(config))
      } catch (error) {
        return { kind: 'error', text: errorText(error) }
      }
      const saved = await save(ctx, invocation.signal, (current) => {
        resolveManualProxy(manualFrom(current))
        return {
          ...current,
          mode: 'manual',
          ...parsed.noProxy === undefined ? {} : { noProxy: parsed.noProxy },
        }
      })
      if (saved.kind === 'error') return saved
      return { kind: 'success', text: SAVED.manual }
    }
    try {
      resolveManualProxy({ proxyUrl: parsed.url })
    } catch (error) {
      return { kind: 'error', text: errorText(error) }
    }
    const saved = await save(ctx, invocation.signal, (current) => {
      const next: Record<string, unknown> = { ...current, mode: 'manual', proxyUrl: parsed.url }
      delete next.httpProxy
      delete next.httpsProxy
      delete next.allProxy
      if (parsed.noProxy !== undefined) next.noProxy = parsed.noProxy
      resolveManualProxy(manualFrom(next))
      return next
    })
    if (saved.kind === 'error') return saved
    return { kind: 'success', text: SAVED.manual }
  }
  return { kind: 'error', text: `Unknown proxy command${displayToken(rawInput, 0, SAFE_COMMAND)}. ${HELP}` }
}

/** Register `/proxy` only while the `commands` service is available. */
export function registerProxyCommand(ctx: Context, config: Config, view: ProxyView): void {
  ctx.inject(['commands'], (child) => {
    child.effect(() => child.commands.register({
      name: 'proxy',
      description: 'Show or set the outbound HTTP proxy',
      input: { hint: '[status|none|system|manual <url> [--no-proxy <list>]]' },
      recordInput: false,
      handler: (invocation) => handleProxyCommand(ctx, config, view, invocation),
    }))
  })
}
