import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-settings'
import { installProxyFromEnvironment, type DispatcherOptions } from '@deepseek-ai/dsh-http-proxy'
import { launchEnvironmentOf } from '@deepseek-ai/dsh-launch-environment'
import { registerProxyCommand, type ProxyView } from './commands.js'
import { readSnapshot, redactProxyUrl, redactSecrets, type Config, type ConfigSnapshot } from './config.js'
import { discoveryFrom, resolveProxyEnv, type EnvLookup, type InstalledProxy, type ProxyResolution } from './env.js'

export const name = 'model-proxy'

export {
  Config,
  redactProxyUrl,
  redactSecrets,
  resolveManualProxy,
} from './config.js'
export type { ConfigSnapshot, ManualProxyInput, ProxyMode, ResolvedManualProxy } from './config.js'
export type { EnvLookup, InstalledProxy, ProxySource } from './env.js'
export { formatProxyStatus } from './status.js'

const PROXY_CONFIG_KEYS: ReadonlySet<string> = new Set([
  'mode',
  'proxyUrl',
  'httpProxy',
  'httpsProxy',
  'allProxy',
  'noProxy',
  'allowH2',
])

function errorText(error: unknown): string {
  return redactSecrets(error instanceof Error ? error.message : String(error))
}

function dispatcherOptions(allowH2: boolean | undefined): DispatcherOptions {
  return allowH2 === undefined ? {} : { allowH2 }
}

function toInstalled(snapshot: ConfigSnapshot, resolved: ProxyResolution, warnings: readonly string[]): InstalledProxy {
  return {
    mode: snapshot.mode,
    source: resolved.source,
    ...resolved.httpProxy === undefined ? {} : { httpProxy: redactProxyUrl(resolved.httpProxy) },
    ...resolved.httpsProxy === undefined ? {} : { httpsProxy: redactProxyUrl(resolved.httpsProxy) },
    ...resolved.allProxy === undefined ? {} : { allProxy: redactProxyUrl(resolved.allProxy) },
    ...resolved.noProxy === undefined ? {} : { noProxy: resolved.noProxy },
    ...snapshot.allowH2 === undefined ? {} : { allowH2: snapshot.allowH2 },
    warnings,
  }
}

function touchesProxyConfig(paths: readonly (readonly string[])[]): boolean {
  return paths.some((path) => {
    const key = path[0]
    return key !== undefined && PROXY_CONFIG_KEYS.has(key)
  })
}

/**
 * Install the configured proxy policy and refresh it on volatile edits.
 * A failed startup throws so the fiber is FAILED. A failed live edit keeps the previous dispatcher.
 */
export async function apply(ctx: Context, config: Config): Promise<() => Promise<void>> {
  // Before the first await, so a Settings service that appears later still inherits the opt-out.
  ctx.inject(['settings'], (child) => {
    child.effect(() => child.settings.configure({ auto: false }, ctx.fiber))
  })

  let disposed = false
  let lastError: string | undefined
  let installed: InstalledProxy | undefined
  let activeDispose: (() => Promise<void>) | undefined
  let activeLookup: EnvLookup | undefined
  let activeOptions: DispatcherOptions = {}
  let chain: Promise<void> = Promise.resolve()
  let stopping: Promise<void> | undefined
  const pendingDrains = new Set<Promise<void>>()
  // Taken once, before any install publishes proxy variables into process.env.
  // A later system-mode read must not treat this plugin's own manual policy as the launch environment.
  const initialLaunchEnv = launchEnvironmentOf(ctx)

  const view: ProxyView = {
    installed: () => installed,
    lastError: () => lastError,
  }

  function enqueue(operation: () => Promise<void>): Promise<void> {
    const run = chain.then(operation, operation)
    chain = run.then(() => undefined, () => undefined)
    return run
  }

  function trackDrain(drain: Promise<void>): void {
    const tracked = drain.then(() => undefined, (error: unknown) => {
      ctx.logger.error('%s', errorText(error))
    }).finally(() => {
      pendingDrains.delete(tracked)
    })
    pendingDrains.add(tracked)
  }

  function release(dispose: () => Promise<void>): void {
    let drain: Promise<void>
    try {
      // Invoke immediately. The host disposer restores the global dispatcher
      // before it awaits agent.close(), and that restore must not wait a turn.
      drain = dispose()
    } catch (error) {
      drain = Promise.reject(error)
    }
    trackDrain(drain)
  }

  async function settleDrains(): Promise<void> {
    while (pendingDrains.size > 0) {
      await Promise.all([...pendingDrains])
    }
  }

  function stop(): Promise<void> {
    disposed = true
    stopping ??= (async () => {
      await chain
      const current = activeDispose
      activeDispose = undefined
      activeLookup = undefined
      if (current !== undefined) release(current)
      await settleDrains()
    })()
    return stopping
  }

  // The host disposer restores the previous dispatcher synchronously, then awaits agent.close().
  // Start that close without waiting so a held stream cannot stall the replacement.
  function detachActive(): void {
    const previous = activeDispose
    activeDispose = undefined
    if (previous !== undefined) release(previous)
  }

  async function installCurrent(): Promise<void> {
    if (disposed) return
    const snapshot = readSnapshot(config)
    const discovery = discoveryFrom(ctx)
    const resolved = await resolveProxyEnv({
      mode: snapshot.mode,
      manual: snapshot,
      launch: initialLaunchEnv,
      platform: discovery.platform,
      run: discovery.run,
    })
    if (disposed) return
    const options = dispatcherOptions(snapshot.allowH2)
    const previousLookup = activeLookup
    const previousOptions = activeOptions
    const previousInstalled = installed
    detachActive()
    if (disposed) return
    const warnings = resolved.warnings.map((warning) => redactSecrets(warning))
    for (const warning of warnings) ctx.logger.warn('%s', warning)
    let created: (() => Promise<void>) | undefined
    let published = false
    try {
      created = await installProxyFromEnvironment(resolved.lookup, (message) => {
        const redacted = redactSecrets(message)
        warnings.push(redacted)
        ctx.logger.warn('%s', redacted)
      }, options)
      if (disposed) {
        release(created)
        created = undefined
        return
      }
      activeDispose = created
      created = undefined
      activeLookup = resolved.lookup
      activeOptions = options
      installed = toInstalled(snapshot, resolved, warnings)
      lastError = undefined
      published = true
      ctx.logger.info('proxy installed (%s)', resolved.source)
    } catch (error) {
      if (created !== undefined) {
        release(created)
        created = undefined
      }
      if (!published && previousLookup !== undefined && !disposed) {
        let restored: (() => Promise<void>) | undefined
        try {
          restored = await installProxyFromEnvironment(previousLookup, () => undefined, previousOptions)
          if (disposed) {
            release(restored)
            restored = undefined
          } else {
            activeDispose = restored
            restored = undefined
            activeLookup = previousLookup
            activeOptions = previousOptions
            installed = previousInstalled
          }
        } catch (restoreError) {
          if (restored !== undefined) release(restored)
          ctx.logger.error('%s', errorText(restoreError))
        }
      }
      throw error
    }
  }

  // Own cleanup before the first await. Disposal during startup still runs this effect.
  ctx.effect(() => () => {
    disposed = true
    return stop()
  })

  await enqueue(() => installCurrent())

  if (!disposed && ctx.fiber.uid !== null) {
    ctx.on('loader/volatile-update', (paths) => {
      if (disposed || !touchesProxyConfig(paths)) return
      void enqueue(async () => {
        if (disposed) return
        try {
          await installCurrent()
        } catch (error) {
          lastError = errorText(error)
          ctx.logger.error('%s', lastError)
        }
      })
    })

    registerProxyCommand(ctx, config, view)
  }

  return stop
}
