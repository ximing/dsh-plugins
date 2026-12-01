import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { Context, type Fiber } from '@deepseek-ai/cordis'
import type { CommandDefinition, CommandResult } from '@deepseek-ai/dsh-commands'
import * as modelProxy from '../src/index.ts'
import { formatProxyStatus } from '../src/status.ts'
import { invocation, launchEnv, snapshotProxyEnv, undici } from './support.ts'

/** Cordis `FiberState.ACTIVE`. A const enum, so the test compares the numeric value. */
const FIBER_ACTIVE = 2

interface MountOptions {
  commands?: boolean
  editor?: boolean
  entry?: boolean
  onEdit?: () => void
}

interface Mounted {
  fiber: Fiber
  handler: CommandDefinition['handler']
  edits: Record<string, unknown>[]
  stored: Record<string, unknown>
  definition: CommandDefinition
}

const SAVED_NONE = 'Saved proxy config as none. A live update was triggered.'
const SAVED_SYSTEM = 'Saved proxy config as system. A live update was triggered.'
const SAVED_MANUAL = 'Saved proxy config as manual. A live update was triggered.'

const fibers: Fiber[] = []
const roots: Context[] = []
let baseline: ReturnType<typeof undici.getGlobalDispatcher>
let envBaseline: Record<string, string | undefined>

/**
 * `ctx.plugin()` returns a thenable whose prototype is the fiber.
 * Loader writes `entry` on the fiber, which is what `/proxy` reads.
 */
function attachEntry(fiber: Fiber): void {
  const real = fiber.ctx?.fiber ?? fiber
  ;(real as { entry?: { id: string } }).entry = { id: 'model-proxy' }
}

async function mount(raw: Record<string, unknown>, options: MountOptions = {}): Promise<Mounted> {
  const stored: Record<string, unknown> = { ...raw }
  const edits: Record<string, unknown>[] = []
  const ctx = new Context()
  roots.push(ctx)
  ctx.provide('launchEnvironment', launchEnv())
  let definition: CommandDefinition | undefined
  if (options.commands !== false) {
    ctx.provide('commands', {
      register(next: CommandDefinition) {
        definition = next
        return () => {
          if (definition === next) definition = undefined
        }
      },
    })
  }
  if (options.editor !== false) {
    ctx.provide('configEditor', {
      async edit(_entry: unknown, change: (current: Record<string, unknown>) => Record<string, unknown>) {
        const next = change({ ...stored })
        options.onEdit?.()
        for (const key of Object.keys(stored)) delete stored[key]
        Object.assign(stored, next)
        edits.push({ ...stored })
      },
    })
  }
  const fiber = ctx.plugin(modelProxy, raw)
  fibers.push(fiber)
  await fiber
  if (options.entry !== false) attachEntry(fiber)
  if (options.commands === false) {
    return {
      fiber,
      handler: () => {
        throw new Error('commands service is absent')
      },
      edits,
      stored,
      definition: undefined as unknown as CommandDefinition,
    }
  }
  const started = Date.now()
  while (definition === undefined) {
    if (Date.now() - started > 2000) throw new Error('proxy command was not registered')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  return { fiber, handler: definition.handler, edits, stored, definition }
}

function textOf(result: CommandResult): string {
  return result.text ?? ''
}

beforeAll(() => {
  baseline = undici.getGlobalDispatcher()
  envBaseline = snapshotProxyEnv()
})

afterEach(async () => {
  // Installations stack. Dispose the newest fiber first so each one restores the dispatcher under it.
  for (const fiber of fibers.splice(0).reverse()) await fiber.dispose()
  for (const root of roots.splice(0)) await root.fiber.dispose()
  expect(undici.getGlobalDispatcher()).toBe(baseline)
  expect(snapshotProxyEnv()).toEqual(envBaseline)
})

afterAll(() => {
  expect(undici.getGlobalDispatcher()).toBe(baseline)
})

describe('/proxy command', () => {
  it('reports status with the configured mode and the active source', async () => {
    const mounted = await mount({ mode: 'none' })
    const result = await mounted.handler(invocation('status'))
    expect(result.kind).toBe('success')
    const text = textOf(result)
    expect(text).toContain('configured mode: none')
    expect(text).toContain('active mode: none')
    expect(text).toContain('active source: none')
    expect(text).toContain('allowH2: (default)')
    expect(text).toContain('lastError: (none)')
    const empty = await mounted.handler(invocation(''))
    expect(empty.kind).toBe('success')
    expect(textOf(empty)).toContain('Proxy status')
  })

  it('redacts credentials in status and shows allowH2', async () => {
    const mounted = await mount({
      mode: 'manual',
      proxyUrl: 'http://user:s3cret@127.0.0.1:9',
      allowH2: false,
    })
    const result = await mounted.handler(invocation(''))
    expect(result.kind).toBe('success')
    const text = textOf(result)
    expect(text).toContain('http://***@127.0.0.1:9')
    expect(text).not.toContain('s3cret')
    expect(text).toContain('allowH2: false')
    expect(text).toContain('active source: manual')
  })

  it('sets mode none from none, off, and direct', async () => {
    for (const command of ['none', 'off', 'direct'] as const) {
      const mounted = await mount({ mode: 'manual', proxyUrl: 'http://127.0.0.1:9', allowH2: false })
      const result = await mounted.handler(invocation(command))
      expect(result).toEqual({ kind: 'success', text: SAVED_NONE })
      expect(mounted.stored.mode).toBe('none')
      expect(mounted.edits).toHaveLength(1)
      await mounted.fiber.dispose()
      fibers.splice(fibers.indexOf(mounted.fiber), 1)
    }
  })

  it('sets mode system', async () => {
    const mounted = await mount({ mode: 'none' })
    const result = await mounted.handler(invocation('system'))
    expect(result).toEqual({ kind: 'success', text: SAVED_SYSTEM })
    expect(mounted.stored.mode).toBe('system')
  })

  it('persists a manual URL and an optional bypass list', async () => {
    const mounted = await mount({ mode: 'none' })
    const result = await mounted.handler(invocation('manual http://127.0.0.1:7890 --no-proxy a.example,b.example'))
    expect(result).toEqual({ kind: 'success', text: SAVED_MANUAL })
    expect(mounted.stored).toMatchObject({
      mode: 'manual',
      proxyUrl: 'http://127.0.0.1:7890',
      noProxy: 'a.example,b.example',
    })
  })

  it('switches to manual without a URL when one is already saved', async () => {
    const mounted = await mount({ mode: 'none', proxyUrl: 'http://127.0.0.1:7890' })
    const result = await mounted.handler(invocation('manual'))
    expect(result).toEqual({ kind: 'success', text: SAVED_MANUAL })
    expect(mounted.stored.mode).toBe('manual')
    expect(mounted.stored.proxyUrl).toBe('http://127.0.0.1:7890')
  })

  it('refuses manual mode when no proxy URL is saved', async () => {
    const mounted = await mount({ mode: 'none' })
    const result = await mounted.handler(invocation('manual'))
    expect(result.kind).toBe('error')
    expect(textOf(result)).toContain('Manual proxy mode needs')
    expect(mounted.edits).toEqual([])
  })

  it('rejects socks and malformed manual URLs before saving', async () => {
    const socks = await mount({ mode: 'none' })
    const socksResult = await socks.handler(invocation('manual socks5://user:s3cret@127.0.0.1:1080'))
    expect(socksResult.kind).toBe('error')
    expect(textOf(socksResult)).toContain('SOCKS')
    expect(textOf(socksResult)).not.toContain('s3cret')
    expect(textOf(socksResult)).toContain('***')
    expect(socks.edits).toEqual([])

    const malformed = await mount({ mode: 'none' })
    const malformedResult = await malformed.handler(invocation('manual not-a-url'))
    expect(malformedResult.kind).toBe('error')
    expect(malformed.edits).toEqual([])
  })

  it('rejects extra arguments, unknown commands, and prints help', async () => {
    const mounted = await mount({ mode: 'none' })
    const extra = await mounted.handler(invocation('none now'))
    expect(extra.kind).toBe('error')
    expect(mounted.edits).toEqual([])

    const unknown = await mounted.handler(invocation('banana'))
    expect(unknown.kind).toBe('error')
    expect(textOf(unknown)).toContain('Unknown proxy command "banana"')

    const help = await mounted.handler(invocation('help'))
    expect(help.kind).toBe('success')
    expect(textOf(help)).toContain('/proxy manual')
    expect(textOf(help)).toContain('/proxy status')
  })

  it('stops an already aborted invocation before editing', async () => {
    const controller = new AbortController()
    controller.abort()
    const mounted = await mount({ mode: 'none' })
    const result = await mounted.handler(invocation('none', controller.signal))
    expect(result).toEqual({ kind: 'error', text: 'Proxy command was aborted.' })
    expect(mounted.edits).toEqual([])
  })

  it('reports abort when the signal fires while the edit is in flight', async () => {
    const controller = new AbortController()
    const mounted = await mount({ mode: 'none' }, { onEdit: () => controller.abort() })
    const result = await mounted.handler(invocation('system', controller.signal))
    expect(result).toEqual({ kind: 'error', text: 'Proxy command was aborted.' })
  })

  it('explains when the profile cannot save settings', async () => {
    const missingEditor = await mount({ mode: 'none' }, { editor: false })
    const editorResult = await missingEditor.handler(invocation('none'))
    expect(editorResult).toEqual({ kind: 'error', text: 'Proxy settings cannot be saved in this profile.' })

    const missingEntry = await mount({ mode: 'none' }, { entry: false })
    const entryResult = await missingEntry.handler(invocation('system'))
    expect(entryResult).toEqual({ kind: 'error', text: 'Proxy settings cannot be saved in this profile.' })
  })

  it('loads and stays active when the commands service is absent', async () => {
    const mounted = await mount({ mode: 'none' }, { commands: false })
    expect(mounted.fiber.state).toBe(FIBER_ACTIVE)
    expect(mounted.definition).toBeUndefined()
  })

  it('registers the proxy command hint', async () => {
    const mounted = await mount({ mode: 'none' })
    expect(mounted.definition.name).toBe('proxy')
    expect(mounted.definition.input?.hint).toContain('manual')
    expect(mounted.definition.description.length).toBeGreaterThan(0)
  })

  it('does not record credential-bearing input on the command definition or in its output', async () => {
    const secret = 'manual http://user:s3cret@proxy.example:8080'
    const mounted = await mount({ mode: 'none' })
    expect(mounted.definition.recordInput).toBe(false)
    expect(JSON.stringify({
      name: mounted.definition.name,
      description: mounted.definition.description,
      input: mounted.definition.input,
      recordInput: mounted.definition.recordInput,
    })).not.toContain('s3cret')
    const runRecord = {
      commandId: 'cmd',
      name: mounted.definition.name,
      ...mounted.definition.recordInput === false ? {} : { args: secret },
      source: { kind: 'user' },
    }
    expect(runRecord).not.toHaveProperty('args')
    expect(JSON.stringify(runRecord)).not.toContain('s3cret')
    const result = await mounted.handler(invocation(secret))
    expect(result.kind).toBe('success')
    expect(textOf(result)).not.toContain('s3cret')
    const doneRecord = {
      commandId: 'cmd',
      kind: result.kind,
      ...result.text === undefined ? {} : { text: result.text },
    }
    expect(JSON.stringify(doneRecord)).not.toContain('s3cret')
  })

  it('redacts secrets echoed from an unknown command or an unknown option', async () => {
    const mounted = await mount({ mode: 'none' })
    const unknown = await mounted.handler(invocation('http://user:s3cret@proxy.example:8080'))
    expect(unknown.kind).toBe('error')
    expect(textOf(unknown)).toContain('Unknown proxy command')
    expect(textOf(unknown)).not.toContain('s3cret')
    expect(textOf(unknown)).not.toContain('http://')

    const schemeless = await mounted.handler(invocation('user:s3cret@host:8080'))
    expect(schemeless.kind).toBe('error')
    expect(textOf(schemeless)).not.toContain('s3cret')
    expect(textOf(schemeless)).not.toContain('user:')

    const option = await mounted.handler(invocation('manual --http://user:s3cret@proxy.example:8080'))
    expect(option.kind).toBe('error')
    expect(textOf(option)).not.toContain('s3cret')
    expect(textOf(option)).not.toContain('--http')
    expect(mounted.edits).toEqual([])
  })

  it('does not echo credential fragments from split, multi-at, or bypass input', async () => {
    const mounted = await mount({ mode: 'none' })
    const split = await mounted.handler(invocation('http://user:sec ret@host:bad'))
    expect(split.kind).toBe('error')
    expect(textOf(split)).toContain('Unknown proxy command.')
    expect(textOf(split)).not.toContain('user:sec')
    expect(textOf(split)).not.toContain('sec ret')
    expect(textOf(split)).not.toContain('ret@host')

    const option = await mounted.handler(invocation('manual --http://user:sec ret@host:bad'))
    expect(option.kind).toBe('error')
    expect(textOf(option)).toContain('Unknown manual option.')
    expect(textOf(option)).not.toContain('user:sec')
    expect(textOf(option)).not.toContain('sec ret')
    expect(textOf(option)).not.toContain('ret@host')

    const multi = await mounted.handler(invocation('manual http://u:sec@ret@host:bad'))
    expect(multi.kind).toBe('error')
    expect(textOf(multi)).toContain('http://***@host:bad')
    expect(textOf(multi)).not.toContain('u:sec')
    expect(textOf(multi)).not.toContain('sec@ret')
    expect(textOf(multi)).not.toContain('@ret')

    const bypass = await mounted.handler(invocation('manual http://localhost:7890 --no-proxy http://user:bypass-secret@host'))
    expect(bypass.kind).toBe('error')
    expect(textOf(bypass)).toContain('Invalid --no-proxy value')
    expect(textOf(bypass)).not.toContain('bypass-secret')
    expect(textOf(bypass)).not.toContain('user:bypass')
    expect(textOf(bypass)).not.toContain('http://user')
    expect(mounted.edits).toEqual([])
  })

  it('redacts a credential-bearing noProxy already stored in config', async () => {
    const secret = 'http://user:bypass-secret@host'
    const formatted = formatProxyStatus(
      { mode: 'manual', proxyUrl: 'http://127.0.0.1:7890', noProxy: secret },
      {
        mode: 'manual',
        source: 'manual',
        httpProxy: 'http://127.0.0.1:7890',
        httpsProxy: 'http://127.0.0.1:7890',
        noProxy: secret,
        warnings: [],
      },
      undefined,
    )
    expect(formatted).toContain('noProxy: http://***@host')
    expect(formatted).not.toContain('bypass-secret')
    expect(formatted).not.toContain('user:bypass')

    const mounted = await mount({
      mode: 'manual',
      proxyUrl: 'http://127.0.0.1:7890',
      noProxy: secret,
    })
    const status = await mounted.handler(invocation('status'))
    expect(status.kind).toBe('success')
    expect(textOf(status)).toContain('noProxy: http://***@host')
    expect(textOf(status)).not.toContain('bypass-secret')
    expect(textOf(status)).not.toContain('user:bypass')
    const doneRecord = {
      commandId: 'cmd',
      kind: status.kind,
      ...status.text === undefined ? {} : { text: status.text },
    }
    expect(JSON.stringify(doneRecord)).not.toContain('bypass-secret')
  })

  it('replaces saved scheme URLs when manual is given an explicit URL', async () => {
    const valid = await mount({
      mode: 'manual',
      proxyUrl: 'http://old.example:8080',
      httpProxy: 'http://old.example:8080',
      httpsProxy: 'http://old.example:8080',
      allProxy: 'http://old.example:8080',
      noProxy: 'keep.example',
    })
    const validResult = await valid.handler(invocation('manual http://new.example:8080'))
    expect(validResult).toEqual({ kind: 'success', text: SAVED_MANUAL })
    expect(valid.stored.proxyUrl).toBe('http://new.example:8080')
    expect(valid.stored.httpProxy).toBeUndefined()
    expect(valid.stored.httpsProxy).toBeUndefined()
    expect(valid.stored.allProxy).toBeUndefined()
    expect(valid.stored.noProxy).toBe('keep.example')

    const invalid = await mount({
      mode: 'none',
      httpProxy: 'socks5://user:s3cret@old.example:1080',
      httpsProxy: 'http://user:sec,ret@old.example:bad',
      allProxy: 'http://user:sec ret@old.example:bad',
    })
    const invalidResult = await invalid.handler(invocation('manual http://new.example:8080'))
    expect(invalidResult.kind).toBe('success')
    expect(textOf(invalidResult)).not.toContain('s3cret')
    expect(textOf(invalidResult)).not.toContain('sec,ret')
    expect(textOf(invalidResult)).not.toContain('sec ret')
    expect(invalid.stored).toMatchObject({ mode: 'manual', proxyUrl: 'http://new.example:8080' })
    expect(invalid.stored.httpProxy).toBeUndefined()
    expect(invalid.stored.httpsProxy).toBeUndefined()
    expect(invalid.stored.allProxy).toBeUndefined()
  })

  it('keeps saved scheme URLs when manual is invoked without a URL', async () => {
    const mounted = await mount({
      mode: 'none',
      httpProxy: 'http://only-http.example:8080',
      httpsProxy: 'http://only-https.example:8080',
      allProxy: 'http://all.example:9',
    })
    const result = await mounted.handler(invocation('manual'))
    expect(result).toEqual({ kind: 'success', text: SAVED_MANUAL })
    expect(mounted.stored.httpProxy).toBe('http://only-http.example:8080')
    expect(mounted.stored.httpsProxy).toBe('http://only-https.example:8080')
    expect(mounted.stored.allProxy).toBe('http://all.example:9')
  })
})
