import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { Context, type Fiber } from '@deepseek-ai/cordis'
import { installProxyFromEnvironment, proxyRouteFor } from '@deepseek-ai/dsh-http-proxy'
import type { CommandDefinition, CommandResult } from '@deepseek-ai/dsh-commands'
import * as modelProxy from '../src/index.ts'
import type { CommandRunner } from '../src/system-proxy/run.ts'
import { invocation, launchEnv, pluginConfig, restoreProxyEnv, setVolatile, snapshotProxyEnv, undici } from './support.ts'

/** Not loopback: a loopback target always bypasses the proxy. The name does not resolve. */
const TARGET = 'http://origin.test/probe'

/** Cordis `FiberState.ACTIVE`. A const enum, so the test compares the numeric value. */
const FIBER_ACTIVE = 2

interface FakeProxy {
  server: Server
  url: string
  seen: string[]
  held: ServerResponse[]
}

interface Started {
  fiber: Fiber
  handler: CommandDefinition['handler']
}

const fibers: Fiber[] = []
const roots: Context[] = []
const restorers: Array<() => Promise<void>> = []

let baseline: ReturnType<typeof undici.getGlobalDispatcher>
let envBaseline: Record<string, string | undefined>
let launcher: FakeProxy
let proxyA: FakeProxy
let proxyB: FakeProxy

function listen(server: Server): Promise<AddressInfo> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve(server.address() as AddressInfo)
    })
  })
}

async function startProxy(): Promise<FakeProxy> {
  const seen: string[] = []
  const held: ServerResponse[] = []
  const server = createServer((request, response) => {
    seen.push(`${request.method ?? 'GET'} ${request.url ?? ''}`)
    if ((request.url ?? '').includes('/hold')) {
      response.writeHead(200, { 'content-type': 'text/plain' })
      response.write('partial')
      held.push(response)
      return
    }
    response.writeHead(200, { 'content-type': 'text/plain' })
    response.end('VIA-PROXY')
  })
  server.on('connect', (request, socket) => {
    seen.push(`CONNECT ${request.url ?? ''}`)
    socket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n')
    socket.end()
  })
  const address = await listen(server)
  return { server, url: `http://127.0.0.1:${String(address.port)}`, seen, held }
}

function releaseHeld(proxy: FakeProxy): void {
  for (const response of proxy.held.splice(0)) {
    if (!response.writableEnded) response.end('done')
  }
}

function closeProxy(proxy: FakeProxy): Promise<void> {
  proxy.server.closeAllConnections()
  return new Promise((resolve) => {
    proxy.server.close(() => {
      resolve()
    })
  })
}

function clear(proxies: readonly FakeProxy[]): void {
  for (const proxy of proxies) proxy.seen.length = 0
}

async function probe(): Promise<string> {
  const response = await undici.fetch(TARGET, { signal: AbortSignal.timeout(4000) })
  return await response.text()
}

async function expectVia(proxy: FakeProxy, others: readonly FakeProxy[]): Promise<void> {
  clear([proxy, ...others])
  await expect(probe()).resolves.toBe('VIA-PROXY')
  expect(proxy.seen.join('\n')).toContain('origin.test')
  for (const other of others) expect(other.seen.join('\n')).not.toContain('origin.test')
}

async function expectDirect(proxies: readonly FakeProxy[]): Promise<void> {
  clear(proxies)
  await expect(probe()).rejects.toThrow()
  for (const proxy of proxies) expect(proxy.seen).toEqual([])
}

function scutilFor(url: string): string {
  const parsed = new URL(url)
  return [
    '<dictionary> {',
    '  HTTPEnable : 1',
    `  HTTPProxy : ${parsed.hostname}`,
    `  HTTPPort : ${parsed.port}`,
    '  HTTPSEnable : 1',
    `  HTTPSProxy : ${parsed.hostname}`,
    `  HTTPSPort : ${parsed.port}`,
    '  SOCKSEnable : 0',
    '  ProxyAutoConfigEnable : 0',
    '}',
  ].join('\n')
}

function throwingRunner(): CommandRunner {
  return async () => {
    throw new Error('OS proxy discovery must not run')
  }
}

async function installLauncher(): Promise<ReturnType<typeof undici.getGlobalDispatcher>> {
  const dispose = await installProxyFromEnvironment(
    launchEnv({ http_proxy: launcher.url, https_proxy: launcher.url }),
    () => undefined,
  )
  restorers.push(dispose)
  return undici.getGlobalDispatcher()
}

async function startPlugin(
  raw: Record<string, unknown>,
  launch: ReturnType<typeof launchEnv>,
  run?: CommandRunner,
): Promise<Started> {
  const ctx = new Context()
  roots.push(ctx)
  ctx.provide('launchEnvironment', launch)
  let definition: CommandDefinition | undefined
  ctx.provide('commands', {
    register(next: CommandDefinition) {
      definition = next
      return () => {
        if (definition === next) definition = undefined
      }
    },
  })
  if (run !== undefined) ctx.provide('modelProxyDiscovery', { platform: 'darwin', run })
  const fiber = ctx.plugin(modelProxy, raw)
  fibers.push(fiber)
  await fiber
  const started = Date.now()
  while (definition === undefined) {
    if (Date.now() - started > 2000) throw new Error('proxy command was not registered')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  return { fiber, handler: definition.handler }
}

function update(fiber: Fiber, key: 'mode' | 'proxyUrl', value: string): void {
  setVolatile(pluginConfig(fiber), key, value)
  fiber.ctx.emit('loader/volatile-update', [[key]])
}

async function untilStatus(handler: CommandDefinition['handler'], includes: string): Promise<string> {
  const started = Date.now()
  let last = ''
  while (Date.now() - started < 5000) {
    const result = await handler(invocation('status'))
    last = result.text ?? ''
    if (result.kind === 'success' && last.includes(includes)) return last
    await new Promise((resolve) => setTimeout(resolve, 15))
  }
  throw new Error(`timed out waiting for ${JSON.stringify(includes)} in:\n${last}`)
}

async function statusText(handler: CommandDefinition['handler']): Promise<string> {
  const result: CommandResult = await handler(invocation('status'))
  expect(result.kind).toBe('success')
  return result.text ?? ''
}

const VOLATILE_KEYS = ['mode', 'proxyUrl', 'httpProxy', 'httpsProxy', 'allProxy', 'noProxy', 'allowH2'] as const

function attachEntry(fiber: Fiber): void {
  const real = fiber.ctx?.fiber ?? fiber
  ;(real as { entry?: { id: string } }).entry = { id: 'model-proxy' }
}

/** Write the editor's next raw config into the live volatile refs and emit the loader event. */
function applyLiveConfig(fiber: Fiber, stored: Record<string, unknown>, next: Record<string, unknown>): string[][] {
  const paths: string[][] = []
  for (const key of VOLATILE_KEYS) {
    const before = Object.hasOwn(stored, key) ? stored[key] : undefined
    const after = Object.hasOwn(next, key) ? next[key] : undefined
    if (Object.is(before, after)) continue
    setVolatile(pluginConfig(fiber), key, after)
    if (after === undefined) delete stored[key]
    else stored[key] = after
    paths.push([key])
  }
  fiber.ctx.emit('loader/volatile-update', paths)
  return paths
}

async function untilProxied(proxyUrl: string): Promise<void> {
  const started = Date.now()
  let last = ''
  while (Date.now() - started < 5000) {
    const route = proxyRouteFor(new URL('http://example.invalid'))
    last = JSON.stringify(route)
    if (route.proxied && route.proxy === proxyUrl) return
    await new Promise((resolve) => setTimeout(resolve, 15))
  }
  throw new Error(`timed out waiting for ${proxyUrl} in ${last}`)
}

beforeAll(async () => {
  baseline = undici.getGlobalDispatcher()
  envBaseline = snapshotProxyEnv()
  launcher = await startProxy()
  proxyA = await startProxy()
  proxyB = await startProxy()
})

afterEach(async () => {
  releaseHeld(launcher)
  releaseHeld(proxyA)
  releaseHeld(proxyB)
  const envBeforeDispose = snapshotProxyEnv()
  // Installations stack. Dispose the newest fiber first so each one restores the dispatcher under it.
  for (const fiber of fibers.splice(0).reverse()) await fiber.dispose()
  for (const restore of restorers.splice(0).reverse()) await restore()
  for (const root of roots.splice(0)) await root.fiber.dispose()
  expect(undici.getGlobalDispatcher()).toBe(baseline)
  expect(snapshotProxyEnv()).toEqual(envBaseline)
  expect(Object.keys(envBeforeDispose).sort()).toEqual(Object.keys(envBaseline).sort())
})

afterAll(async () => {
  await closeProxy(launcher)
  await closeProxy(proxyA)
  await closeProxy(proxyB)
  expect(undici.getGlobalDispatcher()).toBe(baseline)
})

describe('proxy installation', () => {
  it('routes manual mode through the configured proxy', async () => {
    await installLauncher()
    const started = await startPlugin(
      { mode: 'manual', proxyUrl: proxyA.url, allowH2: false },
      launchEnv({ http_proxy: launcher.url, https_proxy: launcher.url }),
      throwingRunner(),
    )
    const status = await statusText(started.handler)
    expect(status).toContain('configured mode: manual')
    expect(status).toContain('active source: manual')
    expect(status).toContain(proxyA.url)
    await expectVia(proxyA, [launcher, proxyB])
  })

  it('connects directly in none mode even when launch env names a proxy', async () => {
    await installLauncher()
    const started = await startPlugin(
      { mode: 'none', allowH2: false },
      launchEnv({ http_proxy: proxyA.url, https_proxy: proxyA.url, ALL_PROXY: proxyA.url }),
      throwingRunner(),
    )
    const status = await statusText(started.handler)
    expect(status).toContain('active source: none')
    await expectDirect([launcher, proxyA, proxyB])
  })

  it('uses launch env in system mode and does not ask the OS', async () => {
    await installLauncher()
    const calls: string[] = []
    const run: CommandRunner = async (file) => {
      calls.push(file)
      throw new Error('OS proxy discovery must not run')
    }
    const started = await startPlugin(
      { mode: 'system', allowH2: false },
      launchEnv({ ALL_PROXY: proxyA.url, NO_PROXY: 'example.com' }),
      run,
    )
    const status = await statusText(started.handler)
    expect(status).toContain('active source: launch-env')
    expect(status).toContain(proxyA.url)
    expect(calls).toEqual([])
    await expectVia(proxyA, [launcher, proxyB])
  })

  it('falls back to the OS proxy when launch env has no proxy URL', async () => {
    await installLauncher()
    const run: CommandRunner = async (file, args) => {
      expect(file).toBe('scutil')
      expect([...args]).toEqual(['--proxy'])
      return { stdout: scutilFor(proxyA.url), stderr: '' }
    }
    const started = await startPlugin(
      { mode: 'system', allowH2: false },
      launchEnv(),
      run,
    )
    const status = await untilStatus(started.handler, 'active source: os-darwin')
    expect(status).toContain(proxyA.url)
    await expectVia(proxyA, [launcher, proxyB])
  })

  it('switches policies on volatile updates and one dispose restores the launcher', async () => {
    const launcherDispatcher = await installLauncher()
    const started = await startPlugin(
      { mode: 'manual', proxyUrl: proxyA.url, allowH2: false },
      launchEnv(),
      throwingRunner(),
    )
    await untilStatus(started.handler, proxyA.url)
    await expectVia(proxyA, [launcher, proxyB])

    update(started.fiber, 'proxyUrl', proxyB.url)
    await untilStatus(started.handler, proxyB.url)
    await expectVia(proxyB, [launcher, proxyA])

    update(started.fiber, 'proxyUrl', proxyA.url)
    await untilStatus(started.handler, proxyA.url)
    await expectVia(proxyA, [launcher, proxyB])

    update(started.fiber, 'mode', 'none')
    await untilStatus(started.handler, 'active source: none')
    await expectDirect([launcher, proxyA, proxyB])

    update(started.fiber, 'mode', 'manual')
    await untilStatus(started.handler, proxyA.url)
    await expectVia(proxyA, [launcher, proxyB])

    await started.fiber.dispose()
    fibers.splice(fibers.indexOf(started.fiber), 1)
    expect(undici.getGlobalDispatcher()).toBe(launcherDispatcher)
    await expectVia(launcher, [proxyA, proxyB])
  })

  it('keeps the previous dispatcher when a live manual URL is invalid', async () => {
    const launcherDispatcher = await installLauncher()
    const started = await startPlugin(
      { mode: 'manual', proxyUrl: proxyA.url, allowH2: false },
      launchEnv(),
      throwingRunner(),
    )
    await untilStatus(started.handler, proxyA.url)
    const installed = undici.getGlobalDispatcher()
    expect(installed).not.toBe(launcherDispatcher)

    update(started.fiber, 'proxyUrl', 'socks5://user:s3cret@127.0.0.1:1080')
    const status = await untilStatus(started.handler, 'SOCKS')
    expect(undici.getGlobalDispatcher()).toBe(installed)
    expect(status).toContain(proxyA.url)
    expect(status).not.toContain('lastError: (none)')
    expect(status).not.toContain('s3cret')
    expect(status).toContain('***')
    await expectVia(proxyA, [launcher, proxyB])

    await started.fiber.dispose()
    fibers.splice(fibers.indexOf(started.fiber), 1)
    expect(undici.getGlobalDispatcher()).toBe(launcherDispatcher)
  })

  it('fails startup on an invalid manual URL without touching the dispatcher', async () => {
    const launcherDispatcher = await installLauncher()
    const ctx = new Context()
    ctx.provide('launchEnvironment', launchEnv({ http_proxy: proxyA.url }))
    const fiber = ctx.plugin(modelProxy, { mode: 'manual', proxyUrl: 'socks5://127.0.0.1:1080' })
    fibers.push(fiber)
    await expect(fiber).rejects.toThrow(/not supported/)
    expect(undici.getGlobalDispatcher()).toBe(launcherDispatcher)
    expect(fiber.state).not.toBe(FIBER_ACTIVE)
  })

  it('fails startup when manual mode has no URL', async () => {
    const launcherDispatcher = await installLauncher()
    const ctx = new Context()
    ctx.provide('launchEnvironment', launchEnv())
    const fiber = ctx.plugin(modelProxy, { mode: 'manual' })
    fibers.push(fiber)
    await expect(fiber).rejects.toThrow(/Manual proxy mode needs/)
    expect(undici.getGlobalDispatcher()).toBe(launcherDispatcher)
  })

  it('ignores a volatile update that does not touch proxy config', async () => {
    await installLauncher()
    const started = await startPlugin(
      { mode: 'manual', proxyUrl: proxyA.url, allowH2: false },
      launchEnv(),
      throwingRunner(),
    )
    await untilStatus(started.handler, proxyA.url)
    const installed = undici.getGlobalDispatcher()
    started.fiber.ctx.emit('loader/volatile-update', [['somethingElse']])
    expect(undici.getGlobalDispatcher()).toBe(installed)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(undici.getGlobalDispatcher()).toBe(installed)
    const status = await statusText(started.handler)
    expect(status).toContain(proxyA.url)
    expect(status).toContain('lastError: (none)')
  })

  it('does not install an OS proxy that resolves after dispose', async () => {
    const launcherDispatcher = await installLauncher()
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let startedDiscovery = false
    const run: CommandRunner = async () => {
      startedDiscovery = true
      await gate
      return { stdout: scutilFor(proxyB.url), stderr: '' }
    }
    const started = await startPlugin(
      { mode: 'manual', proxyUrl: proxyA.url, allowH2: false },
      launchEnv(),
      run,
    )
    await expectVia(proxyA, [launcher, proxyB])
    update(started.fiber, 'mode', 'system')
    const waitStarted = Date.now()
    while (!startedDiscovery) {
      if (Date.now() - waitStarted > 2000) throw new Error('OS discovery did not start')
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    const disposing = started.fiber.dispose()
    await new Promise((resolve) => setTimeout(resolve, 50))
    if (release === undefined) throw new Error('discovery gate was not installed')
    release()
    await disposing
    fibers.splice(fibers.indexOf(started.fiber), 1)
    expect(undici.getGlobalDispatcher()).toBe(launcherDispatcher)
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(undici.getGlobalDispatcher()).toBe(launcherDispatcher)
    await expectVia(launcher, [proxyA, proxyB])
  })

  it('restores the baseline when dispose races the first OS discovery', async () => {
    const envBefore = snapshotProxyEnv()
    const emptyDispose = await installProxyFromEnvironment(launchEnv(), () => undefined)
    restorers.push(emptyDispose)
    expect(undici.getGlobalDispatcher()).toBe(baseline)
    expect(proxyRouteFor(new URL('http://example.invalid'))).toEqual({ proxied: false })

    let release!: () => void
    let entered!: () => void
    const ready = new Promise<void>((resolve) => {
      entered = resolve
    })
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const ctx = new Context()
    roots.push(ctx)
    ctx.provide('launchEnvironment', launchEnv())
    ctx.provide('modelProxyDiscovery', {
      platform: 'darwin',
      run: async () => {
        entered()
        await gate
        return {
          stdout: [
            'HTTPEnable : 1',
            'HTTPProxy : initial.example',
            'HTTPPort : 8080',
            'HTTPSEnable : 0',
            'SOCKSEnable : 0',
            'ProxyAutoConfigEnable : 0',
          ].join('\n'),
          stderr: '',
        }
      },
    })
    const fiber = ctx.plugin(modelProxy, { mode: 'system' })
    fibers.push(fiber)
    const load = fiber.then(() => 'fulfilled' as const, (error: unknown) => error)
    await ready
    const unload = fiber.dispose().then(() => 'fulfilled' as const, (error: unknown) => error)
    release()
    await expect(load).resolves.toBe('fulfilled')
    await expect(unload).resolves.toBe('fulfilled')
    fibers.splice(fibers.indexOf(fiber), 1)
    expect(undici.getGlobalDispatcher()).toBe(baseline)
    expect(proxyRouteFor(new URL('http://example.invalid'))).toEqual({ proxied: false })
    expect(snapshotProxyEnv()).toEqual(envBefore)
  })

  it('routes a new request through the replacement proxy while an old stream is still open', async () => {
    const launcherDispatcher = await installLauncher()
    const envUnderLauncher = snapshotProxyEnv()
    const started = await startPlugin(
      { mode: 'manual', proxyUrl: proxyA.url, allowH2: false },
      launchEnv(),
      throwingRunner(),
    )
    await untilStatus(started.handler, proxyA.url)
    expect(snapshotProxyEnv().http_proxy).toBe(proxyA.url)
    expect(snapshotProxyEnv().https_proxy).toBe(proxyA.url)
    expect(snapshotProxyEnv().HTTP_PROXY).toBe(proxyA.url)
    expect(snapshotProxyEnv().HTTPS_PROXY).toBe(proxyA.url)

    const pending = undici.fetch('http://origin.test/hold', { signal: AbortSignal.timeout(15000) })
    try {
      const holdStarted = Date.now()
      while (proxyA.held.length === 0) {
        if (Date.now() - holdStarted > 4000) {
          throw new Error(`proxy A did not hold the stream; seen=${proxyA.seen.join(' | ')}`)
        }
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      update(started.fiber, 'proxyUrl', proxyB.url)
      await untilStatus(started.handler, proxyB.url)
      expect(proxyA.held).toHaveLength(1)
      expect(proxyRouteFor(new URL('http://example.invalid'))).toMatchObject({ proxied: true, proxy: proxyB.url })
      expect(snapshotProxyEnv().http_proxy).toBe(proxyB.url)
      expect(snapshotProxyEnv().https_proxy).toBe(proxyB.url)
      await expectVia(proxyB, [launcher, proxyA])
    } finally {
      releaseHeld(proxyA)
      await pending.then(async (response) => {
        await response.text()
      }).catch(() => undefined)
    }

    await started.fiber.dispose()
    fibers.splice(fibers.indexOf(started.fiber), 1)
    expect(undici.getGlobalDispatcher()).toBe(launcherDispatcher)
    expect(snapshotProxyEnv()).toEqual(envUnderLauncher)
  })

  it('does not reuse a manual install as the launch environment when switching to system', async () => {
    const before = snapshotProxyEnv()
    const ctx = new Context()
    roots.push(ctx)
    let fiber: Fiber | undefined
    try {
      for (const name of Object.keys(before)) delete process.env[name]
      let calls = 0
      const run: CommandRunner = async (file, args) => {
        calls += 1
        expect(file).toBe('scutil')
        expect([...args]).toEqual(['--proxy'])
        return { stdout: scutilFor(proxyB.url), stderr: '' }
      }
      ctx.provide('modelProxyDiscovery', { platform: 'darwin', run })
      fiber = ctx.plugin(modelProxy, { mode: 'manual', proxyUrl: proxyA.url, allowH2: false })
      fibers.push(fiber)
      await fiber
      await expectVia(proxyA, [launcher, proxyB])
      expect(calls).toBe(0)
      expect(snapshotProxyEnv().http_proxy).toBe(proxyA.url)

      setVolatile(pluginConfig(fiber), 'mode', 'system')
      fiber.ctx.emit('loader/volatile-update', [['mode']])
      const waitStarted = Date.now()
      while (calls === 0) {
        if (Date.now() - waitStarted > 2000) throw new Error('OS discovery did not run after switching to system')
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      await untilProxied(proxyB.url)
      await expectVia(proxyB, [launcher, proxyA])
      expect(snapshotProxyEnv().http_proxy).toBe(proxyB.url)
      expect(calls).toBe(1)
    } finally {
      if (fiber !== undefined) {
        const index = fibers.indexOf(fiber)
        if (index !== -1) fibers.splice(index, 1)
        await fiber.dispose()
      }
      const rootIndex = roots.indexOf(ctx)
      if (rootIndex !== -1) roots.splice(rootIndex, 1)
      await ctx.fiber.dispose()
      restoreProxyEnv(before)
    }
    expect(snapshotProxyEnv()).toEqual(before)
    expect(undici.getGlobalDispatcher()).toBe(baseline)
  })

  it('applies /proxy manual through the config editor onto the live route', async () => {
    const launcherDispatcher = await installLauncher()
    const envUnderLauncher = snapshotProxyEnv()
    const stored: Record<string, unknown> = {
      mode: 'manual',
      proxyUrl: proxyA.url,
      httpProxy: proxyA.url,
      httpsProxy: proxyA.url,
      allowH2: false,
    }
    const ctx = new Context()
    roots.push(ctx)
    ctx.provide('launchEnvironment', launchEnv())
    let handler: CommandDefinition['handler'] | undefined
    ctx.provide('commands', {
      register(next: CommandDefinition) {
        handler = next.handler
        return () => {
          if (handler === next.handler) handler = undefined
        }
      },
    })
    let fiber!: Fiber
    ctx.provide('configEditor', {
      async edit(_entry: unknown, change: (current: Record<string, unknown>) => Record<string, unknown>) {
        const next = change({ ...stored })
        const paths = applyLiveConfig(fiber, stored, next)
        expect(paths).toEqual([['proxyUrl'], ['httpProxy'], ['httpsProxy']])
      },
    })
    fiber = ctx.plugin(modelProxy, { ...stored })
    fibers.push(fiber)
    await fiber
    attachEntry(fiber)
    if (handler === undefined) throw new Error('proxy command was not registered')
    await untilStatus(handler, proxyA.url)
    await expectVia(proxyA, [launcher, proxyB])

    const result = await handler(invocation(`manual ${proxyB.url}`))
    expect(result).toEqual({
      kind: 'success',
      text: 'Saved proxy config as manual. A live update was triggered.',
    })
    expect(stored.proxyUrl).toBe(proxyB.url)
    expect(stored.httpProxy).toBeUndefined()
    expect(stored.httpsProxy).toBeUndefined()
    await untilStatus(handler, proxyB.url)
    await untilProxied(proxyB.url)
    await expectVia(proxyB, [launcher, proxyA])
    expect(snapshotProxyEnv().http_proxy).toBe(proxyB.url)
    expect(snapshotProxyEnv().https_proxy).toBe(proxyB.url)

    await fiber.dispose()
    fibers.splice(fibers.indexOf(fiber), 1)
    expect(undici.getGlobalDispatcher()).toBe(launcherDispatcher)
    expect(snapshotProxyEnv()).toEqual(envUnderLauncher)
  })
})
