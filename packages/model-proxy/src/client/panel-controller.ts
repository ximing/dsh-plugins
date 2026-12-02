import type { ManualProxyUrlIssue } from '../shared/validate.js'
import { redactProxyUrl } from '../shared/redact.js'
import { manualProxyUrlIssue, resolveEffectiveManualUrls, validateNoProxy } from '../shared/validate.js'
import type { ConfigForm, ConfigFormSnapshot, ModelProxySettings, Observable, SettingsPathOp } from './contract.js'

export type Mode = 'none' | 'manual' | 'system'
export type AllowH2Choice = 'default' | 'true' | 'false'
export type EditableField = 'mode' | 'proxyUrl' | 'httpProxy' | 'httpsProxy' | 'allProxy' | 'noProxy' | 'allowH2'
export type UrlField = 'proxyUrl' | 'httpProxy' | 'httpsProxy' | 'allProxy'

const FIELDS = ['mode', 'proxyUrl', 'httpProxy', 'httpsProxy', 'allProxy', 'noProxy', 'allowH2'] as const
const URL_FIELDS: readonly UrlField[] = ['proxyUrl', 'httpProxy', 'httpsProxy', 'allProxy']

const ISSUE_KEY: Record<ManualProxyUrlIssue, string> = {
  invalid: 'error.invalid',
  scheme: 'error.scheme',
  hostname: 'error.hostname',
  port: 'error.port',
  pac: 'error.pac',
}

interface Draft {
  text: string
  /** Reset-to-base. The save emits `unset` instead of writing the displayed text. */
  clear: boolean
  /** The user typed this field. Stale saved URLs are not "edited". */
  edited: boolean
}

export interface PanelState {
  available: boolean
  writable: boolean
  dirty: boolean
  invalid: boolean
  saving: boolean
  failed: boolean
  saved: boolean
  mode: Mode
  proxyUrl: string
  httpProxy: string
  httpsProxy: string
  allProxy: string
  noProxy: string
  allowH2: AllowH2Choice
  overridden: Record<EditableField, boolean>
  resettable: Record<EditableField, boolean>
  fieldIssues: Partial<Record<UrlField | 'noProxy', string>>
  manualMissingUrl: boolean
  /** Redacted base URL a cleared field will restore on save. */
  inheritedUrls: Partial<Record<UrlField, string>>
  /** What `allowH2: default` restores. `unset` means base leaves HTTP/2 unset. */
  allowH2Inherited: 'true' | 'false' | 'unset'
  effectiveHttp: string
  effectiveHttps: string
  effectiveAll: string
  summaryEndpoint: string
}

export interface PanelFace {
  hooks: { modelProxy: Observable<PanelState> }
  edit: (field: string, text: string) => void
  resetField: (field: string) => void
  discard: () => void
  save: () => void
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value !== null && typeof value === 'object') return value as Record<string, unknown>
  return {}
}

function isField(field: string): field is EditableField {
  return (FIELDS as readonly string[]).includes(field)
}

function formatField(field: EditableField, raw: unknown): string {
  if (field === 'allowH2') {
    if (raw === true) return 'true'
    if (raw === false) return 'false'
    return 'default'
  }
  if (field === 'mode') {
    if (raw === 'none' || raw === 'manual' || raw === 'system') return raw
    return 'system'
  }
  return typeof raw === 'string' ? raw : ''
}

function redactEndpoint(value: string | undefined): string {
  if (value === undefined || value === '') return ''
  return redactProxyUrl(value)
}

function inheritedAllowH2(base: Record<string, unknown>): PanelState['allowH2Inherited'] {
  if (base.allowH2 === true) return 'true'
  if (base.allowH2 === false) return 'false'
  return 'unset'
}

/**
 * Staged editor over `configForms.get('model-proxy')`.
 * `saving`, `failed`, and `saved` live on the instance. A snapshot delivered
 * while a save is in flight must not clear `saving`.
 */
export class PanelController {
  private readonly drafts = new Map<EditableField, Draft>()
  private readonly listeners = new Set<() => void>()
  private readonly unsubscribe: () => void
  private snapshot: PanelState
  private saving = false
  private failed = false
  private saved = false

  readonly store: Observable<PanelState> = {
    getSnapshot: () => this.snapshot,
    subscribe: (listener) => {
      this.listeners.add(listener)
      return () => { this.listeners.delete(listener) }
    },
  }

  constructor(private readonly form: ConfigForm<ModelProxySettings>) {
    this.snapshot = this.project()
    this.unsubscribe = form.subscribe(() => { this.publish() })
  }

  /** Face passed to `plugins.row.config`. `modelProxy` becomes `useModelProxy`. */
  inject(): PanelFace {
    return {
      hooks: { modelProxy: this.store },
      edit: (field, text) => { this.edit(field, text) },
      resetField: (field) => { this.reset(field) },
      discard: () => { this.discard() },
      save: () => { void this.save() },
    }
  }

  edit(field: string, text: string): void {
    if (!isField(field) || this.saving) return
    this.drafts.set(field, { text, clear: false, edited: true })
    this.saved = false
    this.failed = false
    this.publish()
  }

  /** Show the base value and unset the user override on the next save. */
  reset(field: string): void {
    if (!isField(field) || this.saving) return
    const base = asRecord(this.form.getSnapshot().base)
    this.drafts.set(field, { text: formatField(field, base[field]), clear: true, edited: false })
    this.saved = false
    this.failed = false
    this.publish()
  }

  discard(): void {
    if (this.saving) return
    this.drafts.clear()
    this.saved = false
    this.failed = false
    this.publish()
  }

  async save(): Promise<void> {
    if (this.saving) return
    this.publish()
    const state = this.snapshot
    if (!state.available || !state.writable || !state.dirty || state.invalid) return
    const current = this.form.getSnapshot()
    const ops = this.operations(current)
    const revision = current.revision
    this.saving = true
    this.failed = false
    this.saved = false
    this.publish()
    try {
      const accepted = ops.length === 0
        ? true
        : revision === undefined
          ? await this.form.mutate(ops)
          : await this.form.mutate(ops, revision)
      this.saving = false
      if (accepted) {
        this.drafts.clear()
        this.saved = true
        this.failed = false
      } else {
        this.failed = true
        this.saved = false
      }
    } catch {
      this.saving = false
      this.failed = true
      this.saved = false
    }
    this.publish()
  }

  dispose(): void {
    this.unsubscribe()
    this.listeners.clear()
  }

  private publish(): void {
    this.snapshot = this.project()
    for (const listener of [...this.listeners]) listener()
  }

  private displayed(field: EditableField, value: Record<string, unknown>): string {
    return this.drafts.get(field)?.text ?? formatField(field, value[field])
  }

  /**
   * URL this field will have after save.
   * An empty draft and a reset both emit `unset`, which restores `base[field]`.
   * The input still shows the draft (or the base text after an explicit Reset).
   */
  private resolvedUrl(field: UrlField, value: Record<string, unknown>, base: Record<string, unknown>): string {
    const draft = this.drafts.get(field)
    if (draft !== undefined && (draft.clear || draft.text.trim() === '')) {
      const inherited = base[field]
      return typeof inherited === 'string' ? inherited : ''
    }
    return this.displayed(field, value)
  }

  private differs(field: EditableField, draft: Draft, value: Record<string, unknown>, overridden: boolean): boolean {
    if (draft.clear) return overridden
    return draft.text.trim() !== formatField(field, value[field]).trim()
  }

  private project(): PanelState {
    const snap = this.form.getSnapshot()
    const value = asRecord(snap.value)
    const user = asRecord(snap.user)
    const base = asRecord(snap.base)
    const modeText = this.displayed('mode', value)
    const mode: Mode = modeText === 'none' || modeText === 'manual' || modeText === 'system' ? modeText : 'system'
    const modeOk = modeText === mode
    const fieldIssues: PanelState['fieldIssues'] = {}
    for (const field of URL_FIELDS) {
      const edited = this.drafts.get(field)?.edited === true
      // Untouched stale URLs must not block a switch to none or system.
      if (mode !== 'manual' && !edited) continue
      const text = this.resolvedUrl(field, value, base)
      if (text.trim() === '') continue
      const issue = manualProxyUrlIssue(text)
      if (issue !== undefined) fieldIssues[field] = ISSUE_KEY[issue]
    }
    const noProxy = this.displayed('noProxy', value)
    const noProxyEdited = this.drafts.get('noProxy')?.edited === true
    if (noProxy.trim() !== '' && (mode === 'manual' || noProxyEdited) && validateNoProxy(noProxy) !== undefined) {
      fieldIssues.noProxy = 'error.noProxy'
    }
    const manualMissingUrl = mode === 'manual' && URL_FIELDS.every((field) => this.resolvedUrl(field, value, base).trim() === '')
    const overridden = {} as Record<EditableField, boolean>
    const resettable = {} as Record<EditableField, boolean>
    let dirty = false
    for (const field of FIELDS) {
      const draft = this.drafts.get(field)
      const owns = Object.hasOwn(user, field)
      const fieldDirty = draft !== undefined && this.differs(field, draft, value, owns)
      overridden[field] = owns
      resettable[field] = fieldDirty || owns
      if (fieldDirty) dirty = true
    }
    const inheritedUrls: Partial<Record<UrlField, string>> = {}
    for (const field of URL_FIELDS) {
      const draft = this.drafts.get(field)
      if (draft === undefined || draft.clear || draft.text.trim() !== '') continue
      const inherited = base[field]
      if (typeof inherited !== 'string' || inherited.trim() === '') continue
      inheritedUrls[field] = redactProxyUrl(inherited.trim())
    }
    const effective = resolveEffectiveManualUrls({
      proxyUrl: this.resolvedUrl('proxyUrl', value, base),
      httpProxy: this.resolvedUrl('httpProxy', value, base),
      httpsProxy: this.resolvedUrl('httpsProxy', value, base),
      allProxy: this.resolvedUrl('allProxy', value, base),
    })
    const effectiveHttp = redactEndpoint(effective.httpProxy)
    const effectiveHttps = redactEndpoint(effective.httpsProxy)
    const effectiveAll = redactEndpoint(effective.allProxy)
    const allowText = this.displayed('allowH2', value)
    const allowH2: AllowH2Choice = allowText === 'true' || allowText === 'false' ? allowText : 'default'
    return {
      available: snap.status === 'ready',
      writable: snap.writable,
      dirty,
      invalid: !modeOk || manualMissingUrl || Object.keys(fieldIssues).length > 0,
      saving: this.saving,
      failed: this.failed,
      saved: this.saved,
      mode,
      proxyUrl: this.displayed('proxyUrl', value),
      httpProxy: this.displayed('httpProxy', value),
      httpsProxy: this.displayed('httpsProxy', value),
      allProxy: this.displayed('allProxy', value),
      noProxy,
      allowH2,
      overridden,
      resettable,
      fieldIssues,
      manualMissingUrl,
      inheritedUrls,
      allowH2Inherited: inheritedAllowH2(base),
      effectiveHttp,
      effectiveHttps,
      effectiveAll,
      summaryEndpoint: effectiveHttp || effectiveHttps || effectiveAll,
    }
  }

  private operations(snap: ConfigFormSnapshot<ModelProxySettings>): SettingsPathOp[] {
    const value = asRecord(snap.value)
    const user = asRecord(snap.user)
    const ops: SettingsPathOp[] = []
    for (const field of FIELDS) {
      const draft = this.drafts.get(field)
      if (draft === undefined || !this.differs(field, draft, value, Object.hasOwn(user, field))) continue
      if (draft.clear) {
        ops.push({ op: 'unset', path: [field] })
        continue
      }
      if (field === 'allowH2') {
        if (draft.text === 'default') ops.push({ op: 'unset', path: ['allowH2'] })
        else if (draft.text === 'true' || draft.text === 'false') {
          ops.push({ op: 'set', path: ['allowH2'], value: draft.text === 'true' })
        }
        continue
      }
      if (field === 'mode') {
        if (draft.text === 'none' || draft.text === 'manual' || draft.text === 'system') {
          ops.push({ op: 'set', path: ['mode'], value: draft.text })
        }
        continue
      }
      const trimmed = draft.text.trim()
      if (trimmed === '') ops.push({ op: 'unset', path: [field] })
      else ops.push({ op: 'set', path: [field], value: trimmed })
    }
    return ops
  }
}
