import { createRequire } from 'node:module'
import type { Fiber } from '@deepseek-ai/cordis'
import type { CommandInvocation } from '@deepseek-ai/dsh-commands'
import type { Config } from '../src/config.ts'
import type { EnvLookup } from '../src/env.ts'

const require = createRequire(import.meta.resolve('@deepseek-ai/dsh-http-proxy/package.json'))

/** The undici copy `@deepseek-ai/dsh-http-proxy` itself loads. */
export const undici = require('undici') as typeof import('undici')

const volatileWrite = Symbol.for('cosmokit.volatile.write')

export function setVolatile(config: Config, key: 'mode' | 'proxyUrl' | 'httpProxy' | 'httpsProxy' | 'allProxy' | 'noProxy' | 'allowH2', value: unknown): void {
  const reference = config[key] as object
  const write = (reference as Record<symbol, ((next: unknown) => void) | undefined>)[volatileWrite]
  if (write === undefined) throw new Error(`volatile reference ${key} has no write hook`)
  write(value)
}

export function launchEnv(values: Record<string, string> = {}): EnvLookup {
  return {
    get(name) {
      const value = values[name]
      return value === undefined ? undefined : { value }
    },
  }
}

export function invocation(rawInput: string, signal = new AbortController().signal): CommandInvocation {
  return {
    rawInput,
    signal,
    commandId: 'test-command' as CommandInvocation['commandId'],
    agent: {} as CommandInvocation['agent'],
    attachments: [],
  }
}

export async function waitFor(read: () => string | undefined, includes: string): Promise<string> {
  const started = Date.now()
  let last = ''
  while (Date.now() - started < 5000) {
    last = read() ?? ''
    if (last.includes(includes)) return last
    await new Promise((resolve) => setTimeout(resolve, 15))
  }
  throw new Error(`timed out waiting for ${JSON.stringify(includes)} in:\n${last}`)
}

export function pluginConfig(fiber: Fiber): Config {
  return fiber.effectiveConfig as Config
}

const PROXY_ENV_NAMES = [
  'http_proxy',
  'HTTP_PROXY',
  'https_proxy',
  'HTTPS_PROXY',
  'all_proxy',
  'ALL_PROXY',
  'no_proxy',
  'NO_PROXY',
] as const

/** Proxy variables `installProxyFromEnvironment` may publish. */
export function snapshotProxyEnv(): Record<string, string | undefined> {
  return Object.fromEntries(PROXY_ENV_NAMES.map((name) => [name, process.env[name]]))
}

/** Put `process.env` proxy variables back to a {@link snapshotProxyEnv} result. */
export function restoreProxyEnv(snapshot: Record<string, string | undefined>): void {
  for (const name of PROXY_ENV_NAMES) {
    const value = snapshot[name]
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
}
