import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ConfigForm, ConfigFormSnapshot, ModelProxySettings, SettingsPathOp } from '../src/client/contract.ts'
import { PanelController } from '../src/client/panel-controller.ts'

interface FakeForm {
  form: ConfigForm<ModelProxySettings>
  calls: Array<{ ops: readonly SettingsPathOp[], revision: number | undefined }>
  emit: () => void
  replace: (next: ConfigFormSnapshot<ModelProxySettings>) => void
  setMutate: (mutate: ConfigForm<ModelProxySettings>['mutate']) => void
}

function snapshot(partial: Partial<ConfigFormSnapshot<ModelProxySettings>> = {}): ConfigFormSnapshot<ModelProxySettings> {
  return {
    status: 'ready',
    value: { mode: 'system' },
    base: { mode: 'system' },
    user: {},
    revision: 3,
    writable: true,
    ...partial,
  }
}

function createForm(initial?: Partial<ConfigFormSnapshot<ModelProxySettings>>): FakeForm {
  let current = snapshot(initial)
  const listeners = new Set<() => void>()
  const calls: FakeForm['calls'] = []
  let mutate: ConfigForm<ModelProxySettings>['mutate'] = async () => true
  return {
    calls,
    emit() {
      for (const listener of [...listeners]) listener()
    },
    replace(next) {
      current = next
      this.emit()
    },
    setMutate(next) {
      mutate = next
    },
    form: {
      getSnapshot: () => current,
      subscribe(listener) {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
      async mutate(ops, revision) {
        calls.push({ ops: ops.map((op) => ({ ...op, path: [...op.path] })), revision })
        return mutate(ops, revision)
      },
    },
  }
}

function secretPreview(state: ReturnType<PanelController['store']['getSnapshot']>): string {
  return [
    state.effectiveHttp,
    state.effectiveHttps,
    state.effectiveAll,
    state.summaryEndpoint,
    ...Object.values(state.fieldIssues),
    ...Object.values(state.inheritedUrls),
  ].join('\n')
}

describe('panel controller', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('stages a draft and discards it', () => {
    const fake = createForm()
    const controller = new PanelController(fake.form)
    expect(controller.store.getSnapshot().dirty).toBe(false)
    controller.edit('mode', 'none')
    expect(controller.store.getSnapshot()).toMatchObject({ mode: 'none', dirty: true, invalid: false })
    controller.discard()
    expect(controller.store.getSnapshot()).toMatchObject({ mode: 'system', dirty: false })
    controller.dispose()
  })

  it('switches manual to none or system without blocking on a stale URL', async () => {
    const stale = 'socks5://user:s3cret@127.0.0.1:1080'
    const fake = createForm({
      value: { mode: 'manual', proxyUrl: stale },
      user: { mode: 'manual', proxyUrl: stale },
      base: { mode: 'system' },
    })
    const controller = new PanelController(fake.form)
    expect(controller.store.getSnapshot().invalid).toBe(true)
    expect(secretPreview(controller.store.getSnapshot())).not.toContain('s3cret')

    controller.edit('mode', 'none')
    expect(controller.store.getSnapshot().invalid).toBe(false)
    await controller.save()
    expect(fake.calls[0]).toEqual({
      ops: [{ op: 'set', path: ['mode'], value: 'none' }],
      revision: 3,
    })

    fake.calls.length = 0
    fake.replace(snapshot({
      value: { mode: 'none', proxyUrl: stale },
      user: { mode: 'none', proxyUrl: stale },
      revision: 4,
    }))
    const switched = new PanelController(fake.form)
    expect(switched.store.getSnapshot().invalid).toBe(false)
    switched.edit('mode', 'system')
    expect(switched.store.getSnapshot().invalid).toBe(false)
    await switched.save()
    expect(fake.calls[0]).toEqual({
      ops: [{ op: 'set', path: ['mode'], value: 'system' }],
      revision: 4,
    })
    controller.dispose()
    switched.dispose()
  })

  it('validates manual URLs and noProxy, and redacts the effective preview', async () => {
    const fake = createForm({ value: { mode: 'manual', proxyUrl: 'http://127.0.0.1:7890' }, user: { mode: 'manual', proxyUrl: 'http://127.0.0.1:7890' } })
    const controller = new PanelController(fake.form)
    expect(controller.store.getSnapshot()).toMatchObject({
      invalid: false,
      effectiveHttp: 'http://127.0.0.1:7890',
      effectiveHttps: 'http://127.0.0.1:7890',
      summaryEndpoint: 'http://127.0.0.1:7890',
    })

    controller.edit('proxyUrl', 'http://user:s3cret@proxy.example:8080')
    controller.edit('httpsProxy', 'https://secure.example:8443')
    expect(controller.store.getSnapshot().effectiveHttp).toBe('http://***@proxy.example:8080')
    expect(controller.store.getSnapshot().effectiveHttps).toBe('https://secure.example:8443')
    expect(secretPreview(controller.store.getSnapshot())).not.toContain('s3cret')

    controller.edit('proxyUrl', '')
    controller.edit('httpsProxy', '')
    expect(controller.store.getSnapshot().manualMissingUrl).toBe(true)
    await controller.save()
    expect(fake.calls).toEqual([])

    const cases: Array<[string, string]> = [
      ['socks5://127.0.0.1:1080', 'error.scheme'],
      ['http://example.com/proxy.pac', 'error.pac'],
      ['not a url', 'error.invalid'],
      ['http://example.com:0', 'error.port'],
    ]
    for (const [url, issue] of cases) {
      controller.discard()
      controller.edit('proxyUrl', url)
      expect(controller.store.getSnapshot().fieldIssues.proxyUrl).toBe(issue)
      expect(controller.store.getSnapshot().invalid).toBe(true)
    }

    controller.discard()
    controller.edit('proxyUrl', 'http://127.0.0.1:7890')
    controller.edit('noProxy', 'localhost,example.com')
    expect(controller.store.getSnapshot().invalid).toBe(false)
    controller.edit('noProxy', 'http://user:bypass@host')
    expect(controller.store.getSnapshot().fieldIssues.noProxy).toBe('error.noProxy')
    controller.edit('noProxy', 'user:secret@host')
    expect(controller.store.getSnapshot().fieldIssues.noProxy).toBe('error.noProxy')
    expect(secretPreview(controller.store.getSnapshot())).not.toContain('bypass')
    expect(secretPreview(controller.store.getSnapshot())).not.toContain('secret')

    controller.edit('mode', 'none')
    controller.discard()
    expect(controller.store.getSnapshot().invalid).toBe(false)
    controller.edit('proxyUrl', 'socks5://127.0.0.1:1080')
    expect(controller.store.getSnapshot().invalid).toBe(true)

    const leaked = ['sec/ret', 'sec?ret', 'sec#ret', 'user:sec']
    const malformed = [
      'http://user:sec/ret@proxy.test:8080',
      'http://user:sec?ret@proxy.test:8080',
      'http://user:sec#ret@proxy.test:8080',
      'user:sec/ret@proxy.test:8080',
    ]
    for (const url of malformed) {
      controller.discard()
      controller.edit('mode', 'manual')
      controller.edit('proxyUrl', url)
      const preview = controller.store.getSnapshot()
      expect(preview.proxyUrl).toBe(url)
      expect(preview.fieldIssues.proxyUrl).toBe(url.startsWith('http://') ? 'error.invalid' : 'error.scheme')
      expect(preview.effectiveHttp).not.toContain('user:sec')
      expect(preview.effectiveHttps).not.toContain('user:sec')
      expect(secretPreview(preview)).not.toContain('user:sec')
      for (const token of leaked) {
        expect(preview.effectiveHttp).not.toContain(token)
        expect(secretPreview(preview)).not.toContain(token)
      }
      if (url.startsWith('http://')) expect(preview.effectiveHttp).toBe('http://***@proxy.test:8080')
      else expect(preview.effectiveHttp).toBe('***@proxy.test:8080')
    }
    controller.dispose()
  })

  it('writes allowH2 as a tri-state set or unset', async () => {
    const fake = createForm({
      value: { mode: 'system', allowH2: true },
      user: { allowH2: true },
      base: { mode: 'system' },
    })
    const controller = new PanelController(fake.form)
    controller.edit('allowH2', 'false')
    await controller.save()
    expect(fake.calls[0]?.ops).toEqual([{ op: 'set', path: ['allowH2'], value: false }])

    fake.calls.length = 0
    fake.replace(snapshot({
      value: { mode: 'system', allowH2: false },
      user: { allowH2: false },
      revision: 8,
    }))
    controller.edit('allowH2', 'true')
    await controller.save()
    expect(fake.calls[0]).toEqual({
      ops: [{ op: 'set', path: ['allowH2'], value: true }],
      revision: 8,
    })

    fake.calls.length = 0
    controller.edit('allowH2', 'default')
    await controller.save()
    expect(fake.calls[0]?.ops).toEqual([{ op: 'unset', path: ['allowH2'] }])

    fake.calls.length = 0
    fake.replace(snapshot({
      value: { mode: 'system', allowH2: true },
      user: { allowH2: true },
      base: { mode: 'system' },
      revision: 9,
    }))
    controller.reset('allowH2')
    expect(controller.store.getSnapshot().allowH2).toBe('default')
    await controller.save()
    expect(fake.calls[0]?.ops).toEqual([{ op: 'unset', path: ['allowH2'] }])
    controller.dispose()
  })

  it('unsets a cleared string and a field reset to base', async () => {
    const fake = createForm({
      value: { mode: 'manual', proxyUrl: 'http://user.example:8080', noProxy: 'local.test' },
      user: { mode: 'manual', proxyUrl: 'http://user.example:8080', noProxy: 'local.test' },
      base: { mode: 'system', proxyUrl: 'http://base.example:1' },
      revision: 11,
    })
    const controller = new PanelController(fake.form)
    controller.edit('noProxy', '   ')
    controller.reset('proxyUrl')
    expect(controller.store.getSnapshot().proxyUrl).toBe('http://base.example:1')
    await controller.save()
    expect(fake.calls[0]).toEqual({
      ops: [
        { op: 'unset', path: ['proxyUrl'] },
        { op: 'unset', path: ['noProxy'] },
      ],
      revision: 11,
    })
    controller.dispose()
  })

  it('projects a cleared URL against base before save', async () => {
    const fake = createForm({
      value: {
        mode: 'manual',
        proxyUrl: 'http://fallback.test:8080',
        httpProxy: 'http://user.test:8082',
      },
      user: { httpProxy: 'http://user.test:8082' },
      base: {
        mode: 'manual',
        proxyUrl: 'http://fallback.test:8080',
        httpProxy: 'http://base.test:8081',
        allowH2: true,
      },
      revision: 12,
    })
    const controller = new PanelController(fake.form)
    expect(controller.store.getSnapshot()).toMatchObject({
      effectiveHttp: 'http://user.test:8082',
      allowH2Inherited: 'true',
      manualMissingUrl: false,
    })
    controller.edit('httpProxy', '')
    const cleared = controller.store.getSnapshot()
    expect(cleared.httpProxy).toBe('')
    expect(cleared.effectiveHttp).toBe('http://base.test:8081')
    expect(cleared.effectiveHttps).toBe('http://fallback.test:8080')
    expect(cleared.manualMissingUrl).toBe(false)
    expect(cleared.invalid).toBe(false)
    expect(cleared.inheritedUrls.httpProxy).toBe('http://base.test:8081')
    await controller.save()
    expect(fake.calls[0]).toEqual({
      ops: [{ op: 'unset', path: ['httpProxy'] }],
      revision: 12,
    })
    controller.dispose()
  })

  it('rejects a cleared override that restores an unsupported base URL', async () => {
    const fake = createForm({
      value: { mode: 'manual', proxyUrl: 'http://user.test:8080' },
      user: { proxyUrl: 'http://user.test:8080' },
      base: { mode: 'manual', proxyUrl: 'socks5://base.test:1080' },
    })
    const controller = new PanelController(fake.form)
    controller.edit('proxyUrl', '')
    const cleared = controller.store.getSnapshot()
    expect(cleared.fieldIssues.proxyUrl).toBe('error.scheme')
    expect(cleared.invalid).toBe(true)
    await controller.save()
    expect(fake.calls).toEqual([])
    controller.dispose()
  })

  it('keeps saving set when a snapshot arrives, and recovers from refusal or a transport error', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => undefined)
    const fake = createForm()
    let release: ((value: boolean) => void) | undefined
    fake.setMutate(() => new Promise((resolve) => { release = resolve }))
    const controller = new PanelController(fake.form)
    controller.edit('mode', 'none')
    const pending = controller.save()
    expect(controller.store.getSnapshot().saving).toBe(true)
    fake.emit()
    fake.replace(snapshot({ revision: 4, value: { mode: 'system' } }))
    expect(controller.store.getSnapshot().saving).toBe(true)
    expect(controller.store.getSnapshot().mode).toBe('none')
    if (release === undefined) throw new Error('mutate did not start')
    release(true)
    await pending
    expect(controller.store.getSnapshot()).toMatchObject({ saving: false, saved: true, failed: false, dirty: false, mode: 'system' })

    fake.setMutate(async () => false)
    controller.edit('mode', 'manual')
    controller.edit('proxyUrl', 'http://127.0.0.1:7890')
    await controller.save()
    expect(controller.store.getSnapshot()).toMatchObject({ saving: false, failed: true, saved: false, dirty: true, mode: 'manual' })

    fake.setMutate(async () => { throw new Error('http://user:s3cret@proxy.example:8080') })
    await controller.save()
    expect(controller.store.getSnapshot()).toMatchObject({ saving: false, failed: true, dirty: true })
    expect(log).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
    expect(debug).not.toHaveBeenCalled()
    controller.dispose()
  })

  it('stops publishing after dispose', () => {
    const fake = createForm()
    const controller = new PanelController(fake.form)
    let updates = 0
    const stop = controller.store.subscribe(() => { updates += 1 })
    controller.edit('mode', 'none')
    expect(updates).toBe(1)
    controller.dispose()
    fake.emit()
    expect(updates).toBe(1)
    expect(controller.store.getSnapshot().mode).toBe('none')
    stop()
  })
})
