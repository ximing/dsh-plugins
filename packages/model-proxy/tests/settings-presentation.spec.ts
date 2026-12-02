import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { Context, type Fiber } from '@deepseek-ai/cordis'
import * as modelProxy from '../src/index.ts'
import { launchEnv, snapshotProxyEnv, undici } from './support.ts'

/** Cordis `FiberState.ACTIVE`. A const enum, so the test compares the numeric value. */
const FIBER_ACTIVE = 2

const fibers: Fiber[] = []
const roots: Context[] = []
let baseline: ReturnType<typeof undici.getGlobalDispatcher>
let envBaseline: Record<string, string | undefined>

async function disposeAll(): Promise<void> {
  for (const fiber of fibers.splice(0).reverse()) await fiber.dispose()
  for (const root of roots.splice(0)) await root.fiber.dispose()
}

describe('settings presentation', () => {
  beforeAll(() => {
    baseline = undici.getGlobalDispatcher()
    envBaseline = snapshotProxyEnv()
  })

  afterEach(async () => {
    await disposeAll()
    expect(undici.getGlobalDispatcher()).toBe(baseline)
    expect(snapshotProxyEnv()).toEqual(envBaseline)
  })

  it('opts out of automatic settings pages when settings is present', async () => {
    const calls: Array<{ auto: boolean | undefined, owner: unknown }> = []
    const ctx = new Context()
    roots.push(ctx)
    ctx.provide('launchEnvironment', launchEnv())
    ctx.provide('settings', {
      configure(presentation: { auto?: boolean }, owner: unknown) {
        calls.push({ auto: presentation.auto, owner })
        return () => undefined
      },
    })
    const fiber = ctx.plugin(modelProxy, { mode: 'none' })
    fibers.push(fiber)
    await fiber
    expect(fiber.state).toBe(FIBER_ACTIVE)
    expect(calls).toEqual([{ auto: false, owner: fiber.ctx?.fiber ?? fiber }])
  })

  it('loads when the settings service is absent', async () => {
    const ctx = new Context()
    roots.push(ctx)
    ctx.provide('launchEnvironment', launchEnv())
    const fiber = ctx.plugin(modelProxy, { mode: 'none' })
    fibers.push(fiber)
    await fiber
    expect(fiber.state).toBe(FIBER_ACTIVE)
  })
})
