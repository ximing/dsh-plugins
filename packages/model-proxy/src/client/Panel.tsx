import { useState } from 'react'
import type { PluginConfigViewProps } from './contract.js'
import type { AllowH2Choice, EditableField, Mode, PanelState, UrlField } from './panel-controller.js'

/** Props bound by either `plugins.row.config` or `settings.section`. */
export interface PanelProps extends Omit<PluginConfigViewProps, 'view'> {
  /** Settings sections do not pass a view; they always render the full page. */
  view?: PluginConfigViewProps['view']
  t: (key: string, params?: Record<string, unknown>) => string
  useModelProxy: <T>(select: (state: PanelState) => T) => T
  edit: (field: string, text: string) => void
  resetField: (field: string) => void
  discard: () => void
  save: () => void
}

const MODES: readonly Mode[] = ['none', 'manual', 'system']
const URL_FIELDS: readonly UrlField[] = ['proxyUrl', 'httpProxy', 'httpsProxy', 'allProxy']
const ALLOW: readonly AllowH2Choice[] = ['default', 'true', 'false']

const PANEL_CSS = `
.mp-panel {
  box-sizing: border-box;
  width: 100%;
  max-width: 720px;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 14px;
  line-height: 22px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.mp-panel * { box-sizing: border-box; }
.mp-header { display: flex; align-items: flex-start; gap: 12px; }
.mp-emblem {
  flex: none;
  width: 38px;
  height: 38px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--dsw-alias-state-business-primary);
  background: var(--dsw-alias-bg-layer-2);
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md);
}
.mp-heading { min-width: 0; }
.mp-title { margin: 0; font-size: 18px; line-height: 26px; font-weight: 600; letter-spacing: -0.01em; }
.mp-description { margin: 2px 0 0; max-width: 58ch; color: var(--dsw-alias-label-tertiary); font-size: 13px; line-height: 20px; }
.mp-sheet {
  overflow: hidden;
  border: 0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2));
  border-radius: var(--dsw-radius-xl, var(--dsw-radius-md));
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-2));
}
.mp-section { padding: 20px; display: flex; flex-direction: column; gap: 14px; }
.mp-section + .mp-section { border-top: 0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2)); }
.mp-section-head, .mp-field-head, .mp-footer, .mp-actions, .mp-inline {
  display: flex;
  align-items: center;
}
.mp-section-head, .mp-field-head, .mp-footer { justify-content: space-between; gap: 12px; }
.mp-section-head { align-items: flex-start; }
.mp-section-title { margin: 0; font-size: 14px; line-height: 22px; font-weight: 600; }
.mp-section-hint { margin: 2px 0 0; max-width: 62ch; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
.mp-mode-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.mp-panel button, .mp-panel input { font: inherit; }
.mp-panel button { color: inherit; cursor: pointer; }
.mp-panel button:disabled, .mp-panel input:disabled { cursor: default; opacity: 0.45; }
.mp-mode-option {
  min-width: 0;
  min-height: 78px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  text-align: left;
  border: 0.5px solid var(--dsw-alias-border-l3);
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
}
.mp-mode-option svg { color: var(--dsw-alias-label-tertiary); }
.mp-mode-option[aria-checked="true"] {
  border-color: var(--dsw-alias-state-business-primary);
  background: var(--dsw-alias-bg-layer-3);
  color: var(--dsw-alias-label-primary);
  box-shadow: inset 0 0 0 0.5px var(--dsw-alias-state-business-primary);
}
.mp-mode-option[aria-checked="true"] svg { color: var(--dsw-alias-state-business-primary); }
.mp-mode-name { font-weight: 500; }
.mp-route-note {
  margin: -2px 0 0;
  padding: 10px 12px;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
}
.mp-route-note svg { flex: none; margin-top: 1px; color: var(--dsw-alias-label-tertiary); }
.mp-route-note p { margin: 0; }
.mp-field { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.mp-field-head { min-height: 22px; }
.mp-label { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; font-weight: 500; }
.mp-panel input {
  width: 100%;
  height: 38px;
  padding: 0 11px;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-1);
  border: 0.5px solid var(--dsw-alias-border-l4);
  border-radius: var(--dsw-radius-md);
}
.mp-panel input::placeholder { color: var(--dsw-alias-label-dimmed, var(--dsw-alias-label-tertiary)); }
.mp-panel input:focus {
  outline: none;
  border-color: var(--dsw-alias-state-business-primary);
  box-shadow: 0 0 0 var(--dsw-focus-ring-width) var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
}
.mp-panel input[aria-invalid="true"] { border-color: var(--dsw-alias-state-error-primary); }
.mp-panel button:focus-visible, .mp-advanced summary:focus-visible {
  outline: none;
  box-shadow: 0 0 0 var(--dsw-focus-ring-width) var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
}
.mp-hint, .mp-preview-label { color: var(--dsw-alias-label-tertiary); }
.mp-hint { margin: 0; font-size: 12px; line-height: 18px; }
.mp-error, .mp-alert { color: var(--dsw-alias-state-error-primary); }
.mp-error { margin: 0; font-size: 12px; line-height: 18px; }
.mp-alert { margin: 0; padding: 10px 12px; border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-layer-2); }
.mp-text-button {
  flex: none;
  min-height: 26px;
  padding: 2px 7px;
  border: 0;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 18px;
}
.mp-text-button[aria-pressed="true"] { color: var(--dsw-alias-state-business-primary); background: var(--dsw-alias-bg-layer-1); }
.mp-advanced { border-top: 0.5px solid var(--dsw-alias-border-l4); }
.mp-advanced summary {
  min-height: 38px;
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
  font-weight: 500;
  cursor: pointer;
  list-style: none;
}
.mp-advanced summary::-webkit-details-marker { display: none; }
.mp-advanced summary::before { content: '+'; width: 14px; color: var(--dsw-alias-label-tertiary); font-size: 16px; font-weight: 400; }
.mp-advanced[open] summary::before { content: '−'; }
.mp-advanced-meta { margin-left: auto; color: var(--dsw-alias-label-tertiary); font-weight: 400; }
.mp-advanced-grid { padding: 4px 0 14px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 12px; }
.mp-advanced-grid .mp-field:last-child { grid-column: 1 / -1; }
.mp-effective { padding-top: 12px; border-top: 0.5px solid var(--dsw-alias-border-l4); }
.mp-effective-title { margin: 0 0 6px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; font-weight: 500; }
.mp-preview { margin: 0; display: grid; gap: 4px; }
.mp-preview-row { min-width: 0; display: grid; grid-template-columns: 52px minmax(0, 1fr); gap: 10px; font-size: 12px; line-height: 18px; }
.mp-preview-row dt { color: var(--dsw-alias-label-tertiary); }
.mp-preview-row dd { margin: 0; min-width: 0; overflow-wrap: anywhere; color: var(--dsw-alias-label-secondary); }
.mp-choice-row { display: inline-flex; flex-wrap: wrap; gap: 4px; padding: 3px; align-self: flex-start; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1); }
.mp-choice {
  min-height: 30px;
  padding: 4px 10px;
  border: 0;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 18px;
}
.mp-choice[aria-checked="true"] { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-3); box-shadow: 0 0 0 0.5px var(--dsw-alias-border-l3); }
.mp-footer { min-height: 38px; align-items: center; }
.mp-feedback { min-width: 0; font-size: 12px; line-height: 18px; }
.mp-feedback p { margin: 0; }
.mp-status { color: var(--dsw-alias-state-success-primary, var(--dsw-alias-state-business-primary)); }
.mp-dirty { color: var(--dsw-alias-label-tertiary); }
.mp-actions { flex: none; gap: 8px; }
.mp-primary, .mp-secondary {
  min-height: 36px;
  padding: 6px 14px;
  border-radius: var(--dsw-radius-md);
  font-size: 14px;
  line-height: 22px;
}
.mp-primary { min-width: 96px; border: 0; background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-state-business-primary)); color: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-layer-1)); }
.mp-panel .mp-primary:disabled { background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-bg-layer-3)); color: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-label-primary)); }
.mp-secondary { border: 0.5px solid var(--dsw-alias-border-l3); background: transparent; color: var(--dsw-alias-label-primary); }
@media (hover: hover) {
  .mp-mode-option:hover:not(:disabled), .mp-choice:hover:not(:disabled), .mp-text-button:hover:not(:disabled), .mp-secondary:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-3)); }
  .mp-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-state-business-primary)); }
}
@media (max-width: 540px) {
  .mp-section { padding: 16px; }
  .mp-mode-grid, .mp-advanced-grid { grid-template-columns: 1fr; }
  .mp-advanced-grid .mp-field:last-child { grid-column: auto; }
  .mp-mode-option { min-height: 56px; flex-direction: row; align-items: center; justify-content: flex-start; }
  .mp-footer { align-items: flex-end; }
}
@media (prefers-reduced-motion: reduce) {
  .mp-panel *, .mp-panel *::before, .mp-panel *::after { scroll-behavior: auto; transition: none; }
}
`

function summaryText(t: PanelProps['t'], state: PanelState): string {
  if (state.mode === 'manual') {
    if (state.summaryEndpoint === '') return t('summary.manualEmpty')
    return t('summary.manual', { endpoint: state.summaryEndpoint })
  }
  return t(`summary.${state.mode}`)
}

export function RouteIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="6" cy="6" r="2.25" />
      <circle cx="18" cy="18" r="2.25" />
      <path d="M8.25 6h3.25a3 3 0 0 1 3 3v6a3 3 0 0 0 3 3" />
      <path d="m14.5 15.5 3.5 2.5-3.5 2.5" />
    </svg>
  )
}

export function SectionIcon({ size }: { size: number, active: boolean }) {
  return <RouteIcon size={size} />
}

function ModeIcon({ mode }: { mode: Mode }) {
  if (mode === 'manual') return <RouteIcon size={21} />
  if (mode === 'system') {
    return (
      <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="4" width="18" height="13" rx="2" />
        <path d="M8 21h8M12 17v4" />
      </svg>
    )
  }
  return (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 5l14 14M8.5 5H19v10.5M5 8.5V19h10.5" />
    </svg>
  )
}

function FieldError(props: { id: string, message: string | undefined }) {
  if (props.message === undefined) return null
  return <p className="mp-error" id={props.id} role="alert">{props.message}</p>
}

function InheritHint(props: { field: string, value: string | undefined, t: PanelProps['t'] }) {
  if (props.value === undefined) return null
  return <p className="mp-hint" data-inherit={props.field}>{props.t('inheritHint', { value: props.value })}</p>
}

function allowH2DefaultKey(inherited: PanelState['allowH2Inherited']): string {
  if (inherited === 'true') return 'allowH2.default.true'
  if (inherited === 'false') return 'allowH2.default.false'
  return 'allowH2.default'
}

export function Panel(props: PanelProps) {
  const state = props.useModelProxy((snapshot) => snapshot)
  const [hideCredentials, setHideCredentials] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const { t } = props
  if (props.view === 'summary') {
    return <span data-view="summary">{summaryText(t, state)}</span>
  }
  const locked = !state.writable || !state.available || state.saving
  const canSave = state.available && state.writable && state.dirty && !state.invalid && !state.saving
  const inputType = hideCredentials ? 'password' : 'text'
  const advancedConfigured = URL_FIELDS.some((field) => field !== 'proxyUrl' && state[field].trim() !== '')
  return (
    <form
      className="mp-panel"
      data-view="page"
      data-mode={state.mode}
      onSubmit={(event) => {
        event.preventDefault()
        if (canSave) props.save()
      }}
    >
      <style data-plugin="model-proxy">{PANEL_CSS}</style>
      <header className="mp-header">
        <span className="mp-emblem"><RouteIcon /></span>
        <div className="mp-heading">
          <h2 className="mp-title">{t('title')}</h2>
          <p className="mp-description">{t('description')}</p>
        </div>
      </header>
      {!state.available ? <p className="mp-alert" role="alert">{t('unavailable')}</p> : null}
      {!state.writable && state.available ? <p className="mp-alert">{t('readOnly')}</p> : null}
      <div className="mp-sheet">
        <section className="mp-section" aria-labelledby="model-proxy-mode-heading">
          <div className="mp-section-head">
            <div>
              <h3 className="mp-section-title" id="model-proxy-mode-heading">{t('mode')}</h3>
              <p className="mp-section-hint">{t(`modeHint.${state.mode}`)}</p>
            </div>
            <ResetButton field="mode" state={state} locked={locked} label={t('reset')} onReset={props.resetField} />
          </div>
          <div role="radiogroup" aria-label={t('mode')} className="mp-mode-grid">
            {MODES.map((mode) => (
              <button
                key={mode}
                type="button"
                role="radio"
                className="mp-mode-option"
                disabled={locked}
                aria-checked={state.mode === mode}
                onClick={() => { props.edit('mode', mode) }}
              >
                <ModeIcon mode={mode} />
                <span className="mp-mode-name">{t(`mode.${mode}`)}</span>
              </button>
            ))}
          </div>
          {state.mode === 'system' ? <div className="mp-route-note"><RouteIcon size={16} /><p>{t('systemHint')}</p></div> : null}
        </section>
        {state.mode === 'manual' ? (
          <section className="mp-section" aria-labelledby="model-proxy-endpoints-heading">
            <div className="mp-section-head">
              <div>
                <h3 className="mp-section-title" id="model-proxy-endpoints-heading">{t('manualEndpoints')}</h3>
                <p className="mp-section-hint">{t('proxyUrlHint')}</p>
              </div>
              <button
                type="button"
                className="mp-text-button"
                aria-pressed={hideCredentials}
                onClick={() => { setHideCredentials((current) => !current) }}
              >
                {hideCredentials ? t('showCredentials') : t('hideCredentials')}
              </button>
            </div>
            <div className="mp-field">
              <div className="mp-field-head">
                <label className="mp-label" htmlFor="model-proxy-proxy-url">{t('proxyUrl')}</label>
                <ResetButton field="proxyUrl" state={state} locked={locked} label={t('reset')} onReset={props.resetField} />
              </div>
              <input
                id="model-proxy-proxy-url"
                name="proxyUrl"
                type={inputType}
                autoComplete="off"
                placeholder={t('proxyPlaceholder')}
                value={state.proxyUrl}
                disabled={locked}
                aria-invalid={state.fieldIssues.proxyUrl !== undefined}
                aria-describedby="model-proxy-proxy-url-error"
                onChange={(event) => { props.edit('proxyUrl', event.target.value) }}
              />
              <InheritHint field="proxyUrl" value={state.inheritedUrls.proxyUrl} t={t} />
              <FieldError id="model-proxy-proxy-url-error" message={state.fieldIssues.proxyUrl === undefined ? undefined : t(state.fieldIssues.proxyUrl)} />
            </div>
            <details className="mp-advanced" open={advancedOpen} onToggle={(event) => { setAdvancedOpen(event.currentTarget.open) }}>
              <summary>
                {t('advanced')}
                <span className="mp-advanced-meta">{advancedConfigured ? t('configured') : t('optional')}</span>
              </summary>
              <div className="mp-advanced-grid">
                {URL_FIELDS.filter((field) => field !== 'proxyUrl').map((field) => (
                  <UrlFieldInput
                    key={field}
                    field={field}
                    label={t(field)}
                    value={state[field]}
                    inputType={inputType}
                    issue={state.fieldIssues[field]}
                    inheritValue={state.inheritedUrls[field]}
                    locked={locked}
                    resetLabel={t('reset')}
                    resettable={state.resettable[field]}
                    t={t}
                    onEdit={props.edit}
                    onReset={props.resetField}
                  />
                ))}
              </div>
            </details>
            <div className="mp-field">
              <div className="mp-field-head">
                <label className="mp-label" htmlFor="model-proxy-no-proxy">{t('noProxy')}</label>
                <ResetButton field="noProxy" state={state} locked={locked} label={t('reset')} onReset={props.resetField} />
              </div>
              <input
                id="model-proxy-no-proxy"
                name="noProxy"
                type="text"
                autoComplete="off"
                placeholder={t('noProxyPlaceholder')}
                value={state.noProxy}
                disabled={locked}
                aria-invalid={state.fieldIssues.noProxy !== undefined}
                aria-describedby="model-proxy-no-proxy-hint model-proxy-no-proxy-error"
                onChange={(event) => { props.edit('noProxy', event.target.value) }}
              />
              <p className="mp-hint" id="model-proxy-no-proxy-hint">{t('noProxyHint')}</p>
              <FieldError id="model-proxy-no-proxy-error" message={state.fieldIssues.noProxy === undefined ? undefined : t(state.fieldIssues.noProxy)} />
            </div>
            {state.manualMissingUrl ? <p className="mp-error" role="alert">{t('manualMissing')}</p> : null}
            <div className="mp-effective" data-preview="effective">
              <p className="mp-effective-title">{t('effectiveTitle')}</p>
              <dl className="mp-preview">
                <PreviewRow label={t('effective.http')} value={state.effectiveHttp} empty={t('effective.empty')} name="http" />
                <PreviewRow label={t('effective.https')} value={state.effectiveHttps} empty={t('effective.empty')} name="https" />
                <PreviewRow label={t('effective.all')} value={state.effectiveAll} empty={t('effective.empty')} name="all" />
              </dl>
            </div>
          </section>
        ) : null}
        <section className="mp-section" aria-labelledby="model-proxy-transport-heading">
          <div className="mp-section-head">
            <div>
              <h3 className="mp-section-title" id="model-proxy-transport-heading">{t('transport')}</h3>
              <p className="mp-section-hint">{t('allowH2Hint')}</p>
            </div>
            <ResetButton field="allowH2" state={state} locked={locked} label={t('reset')} onReset={props.resetField} />
          </div>
          <div className="mp-field">
            <span className="mp-label" id="model-proxy-allow-h2-label">{t('allowH2')}</span>
            <div role="radiogroup" aria-labelledby="model-proxy-allow-h2-label" className="mp-choice-row">
              {ALLOW.map((choice) => (
                <button
                  key={choice}
                  type="button"
                  role="radio"
                  className="mp-choice"
                  disabled={locked}
                  aria-checked={state.allowH2 === choice}
                  onClick={() => { props.edit('allowH2', choice) }}
                >
                  {choice === 'default' ? t(allowH2DefaultKey(state.allowH2Inherited)) : t(`allowH2.${choice}`)}
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>
      <footer className="mp-footer">
        <div className="mp-feedback" aria-live="polite">
          {state.saved ? <p className="mp-status" role="status">{t('saved')}</p> : null}
          {state.failed ? <p className="mp-alert" role="alert">{t('saveFailed')}</p> : null}
          {!state.saved && !state.failed && state.dirty ? <p className="mp-dirty">{t('unsaved')}</p> : null}
        </div>
        <div className="mp-actions">
          <button type="button" className="mp-secondary" data-action="discard" disabled={!state.dirty || state.saving} onClick={() => { props.discard() }}>
            {t('discard')}
          </button>
          <button type="submit" className="mp-primary" data-action="save" disabled={!canSave}>
            {state.saving ? t('saving') : t('save')}
          </button>
        </div>
      </footer>
    </form>
  )
}

function ResetButton(props: {
  field: EditableField
  state: PanelState
  locked: boolean
  label: string
  onReset: (field: string) => void
}) {
  if (!props.state.resettable[props.field]) return null
  return (
    <button
      type="button"
      className="mp-text-button"
      data-action={`reset-${props.field}`}
      disabled={props.locked}
      onClick={() => { props.onReset(props.field) }}
    >
      {props.label}
    </button>
  )
}

function UrlFieldInput(props: {
  field: UrlField
  label: string
  value: string
  inputType: string
  issue: string | undefined
  inheritValue: string | undefined
  locked: boolean
  resetLabel: string
  resettable: boolean
  t: PanelProps['t']
  onEdit: (field: string, text: string) => void
  onReset: (field: string) => void
}) {
  const id = `model-proxy-${props.field}`
  return (
    <div className="mp-field">
      <div className="mp-field-head">
        <label className="mp-label" htmlFor={id}>{props.label}</label>
        {props.resettable ? (
          <button
            type="button"
            className="mp-text-button"
            data-action={`reset-${props.field}`}
            disabled={props.locked}
            onClick={() => { props.onReset(props.field) }}
          >
            {props.resetLabel}
          </button>
        ) : null}
      </div>
      <input
        id={id}
        name={props.field}
        type={props.inputType}
        autoComplete="off"
        value={props.value}
        disabled={props.locked}
        aria-invalid={props.issue !== undefined}
        aria-describedby={`${id}-error`}
        onChange={(event) => { props.onEdit(props.field, event.target.value) }}
      />
      <InheritHint field={props.field} value={props.inheritValue} t={props.t} />
      <FieldError id={`${id}-error`} message={props.issue === undefined ? undefined : props.t(props.issue)} />
    </div>
  )
}

function PreviewRow(props: { label: string, value: string, empty: string, name: string }) {
  return (
    <div className="mp-preview-row">
      <dt>{props.label}</dt>
      <dd data-preview={props.name}>{props.value === '' ? props.empty : props.value}</dd>
    </div>
  )
}
