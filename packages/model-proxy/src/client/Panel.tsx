import { useState } from 'react'
import type { PluginConfigViewProps } from './contract.js'
import type { AllowH2Choice, EditableField, Mode, PanelState, UrlField } from './panel-controller.js'

/**
 * Props the slot renderer binds.
 * `hooks.modelProxy` becomes `useModelProxy` (`standardHookPropName`).
 * `edit`, `resetField`, `discard`, and `save` are sibling action props, same as AgentLoopCard.
 * `t` is the locale seat. `view` comes from `plugins.row.config`.
 */
export interface PanelProps extends PluginConfigViewProps {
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
  color: var(--dsw-alias-label-primary);
  font: inherit;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.mp-panel * { box-sizing: border-box; }
.mp-label, .mp-legend {
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-weight: 600;
}
.mp-hint, .mp-preview-label {
  color: var(--dsw-alias-label-tertiary);
  margin: 0;
}
.mp-segment, .mp-actions, .mp-inline, .mp-preview {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.mp-segment { border: 0; margin: 0; padding: 0; }
.mp-panel button, .mp-panel input {
  font: inherit;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-3);
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-sm);
}
.mp-panel button { padding: 6px 12px; cursor: pointer; }
.mp-panel button:disabled, .mp-panel input:disabled { cursor: default; opacity: 0.6; }
.mp-panel button:focus-visible, .mp-panel input:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 2px;
}
.mp-segment button[aria-checked="true"] {
  background: var(--dsw-alias-bg-layer-2);
  border-color: var(--dsw-alias-state-business-primary);
  color: var(--dsw-alias-state-business-primary);
}
.mp-manual {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-3);
}
.mp-manual-on {
  border-color: var(--dsw-alias-state-business-primary);
  background: var(--dsw-alias-bg-layer-2);
}
.mp-field { display: flex; flex-direction: column; gap: 4px; }
.mp-panel input { padding: 8px 10px; width: 100%; }
.mp-error, .mp-alert { color: var(--dsw-alias-state-error-primary); margin: 0; }
.mp-status { color: var(--dsw-alias-state-business-primary); margin: 0; }
.mp-preview {
  padding: 8px 10px;
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-bg-layer-3);
  border: 1px solid var(--dsw-alias-border-l4);
}
.mp-preview dd { margin: 0; }
.mp-advanced { display: flex; flex-direction: column; gap: 12px; }
`

function summaryText(t: PanelProps['t'], state: PanelState): string {
  if (state.mode === 'manual') {
    if (state.summaryEndpoint === '') return t('summary.manualEmpty')
    return t('summary.manual', { endpoint: state.summaryEndpoint })
  }
  return t(`summary.${state.mode}`)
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
  const { t } = props
  if (props.view === 'summary') {
    return <span data-view="summary">{summaryText(t, state)}</span>
  }
  const locked = !state.writable || !state.available || state.saving
  const canSave = state.available && state.writable && state.dirty && !state.invalid && !state.saving
  const inputType = hideCredentials ? 'password' : 'text'
  return (
    <form
      className="mp-panel"
      data-view="page"
      onSubmit={(event) => {
        event.preventDefault()
        if (canSave) props.save()
      }}
    >
      <style data-plugin="model-proxy">{PANEL_CSS}</style>
      {!state.available ? <p className="mp-alert" role="alert">{t('unavailable')}</p> : null}
      {!state.writable && state.available ? <p className="mp-hint">{t('readOnly')}</p> : null}
      <fieldset className="mp-segment" disabled={locked}>
        <legend className="mp-legend">{t('mode')}</legend>
        <div role="radiogroup" aria-label={t('mode')} className="mp-segment">
          {MODES.map((mode) => (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={state.mode === mode}
              onClick={() => { props.edit('mode', mode) }}
            >
              {t(`mode.${mode}`)}
            </button>
          ))}
        </div>
      </fieldset>
      <p className="mp-hint">{t(`modeHint.${state.mode}`)}</p>
      {state.mode === 'system' ? <p className="mp-hint">{t('systemHint')}</p> : null}
      <section className={state.mode === 'manual' ? 'mp-manual mp-manual-on' : 'mp-manual'} aria-label={t('mode.manual')}>
        <div className="mp-field">
          <div className="mp-inline">
            <label className="mp-label" htmlFor="model-proxy-proxy-url">{t('proxyUrl')}</label>
            <button
              type="button"
              aria-pressed={hideCredentials}
              onClick={() => { setHideCredentials((current) => !current) }}
            >
              {hideCredentials ? t('showCredentials') : t('hideCredentials')}
            </button>
            <ResetButton field="proxyUrl" state={state} locked={locked} label={t('reset')} onReset={props.resetField} />
          </div>
          <input
            id="model-proxy-proxy-url"
            name="proxyUrl"
            type={inputType}
            autoComplete="off"
            value={state.proxyUrl}
            disabled={locked}
            aria-invalid={state.fieldIssues.proxyUrl !== undefined}
            aria-describedby="model-proxy-proxy-url-error"
            onChange={(event) => { props.edit('proxyUrl', event.target.value) }}
          />
          <p className="mp-hint">{t('proxyUrlHint')}</p>
          <InheritHint field="proxyUrl" value={state.inheritedUrls.proxyUrl} t={t} />
          <FieldError id="model-proxy-proxy-url-error" message={state.fieldIssues.proxyUrl === undefined ? undefined : t(state.fieldIssues.proxyUrl)} />
        </div>
        <div className="mp-advanced">
          <p className="mp-label">{t('advanced')}</p>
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
          <div className="mp-field">
            <div className="mp-inline">
              <label className="mp-label" htmlFor="model-proxy-no-proxy">{t('noProxy')}</label>
              <ResetButton field="noProxy" state={state} locked={locked} label={t('reset')} onReset={props.resetField} />
            </div>
            <input
              id="model-proxy-no-proxy"
              name="noProxy"
              type="text"
              autoComplete="off"
              value={state.noProxy}
              disabled={locked}
              aria-invalid={state.fieldIssues.noProxy !== undefined}
              onChange={(event) => { props.edit('noProxy', event.target.value) }}
            />
            <p className="mp-hint">{t('noProxyHint')}</p>
            <FieldError id="model-proxy-no-proxy-error" message={state.fieldIssues.noProxy === undefined ? undefined : t(state.fieldIssues.noProxy)} />
          </div>
          <div className="mp-field">
            <div className="mp-inline">
              <span className="mp-label" id="model-proxy-allow-h2-label">{t('allowH2')}</span>
              <ResetButton field="allowH2" state={state} locked={locked} label={t('reset')} onReset={props.resetField} />
            </div>
            <div role="radiogroup" aria-labelledby="model-proxy-allow-h2-label" className="mp-segment">
              {ALLOW.map((choice) => (
                <button
                  key={choice}
                  type="button"
                  role="radio"
                  disabled={locked}
                  aria-checked={state.allowH2 === choice}
                  onClick={() => { props.edit('allowH2', choice) }}
                >
                  {choice === 'default' ? t(allowH2DefaultKey(state.allowH2Inherited)) : t(`allowH2.${choice}`)}
                </button>
              ))}
            </div>
            <p className="mp-hint">{t('allowH2Hint')}</p>
          </div>
        </div>
        {state.manualMissingUrl ? <p className="mp-error" role="alert">{t('manualMissing')}</p> : null}
        <div className="mp-preview" data-preview="effective">
          <p className="mp-label">{t('effectiveTitle')}</p>
          <PreviewRow label={t('effective.http')} value={state.effectiveHttp} empty={t('effective.empty')} name="http" />
          <PreviewRow label={t('effective.https')} value={state.effectiveHttps} empty={t('effective.empty')} name="https" />
          <PreviewRow label={t('effective.all')} value={state.effectiveAll} empty={t('effective.empty')} name="all" />
        </div>
      </section>
      <div className="mp-actions">
        <button type="submit" data-action="save" disabled={!canSave}>
          {state.saving ? t('saving') : t('save')}
        </button>
        <button type="button" data-action="discard" disabled={!state.dirty || state.saving} onClick={() => { props.discard() }}>
          {t('discard')}
        </button>
        <ResetButton field="mode" state={state} locked={locked} label={t('reset')} onReset={props.resetField} />
      </div>
      {state.saved ? <p className="mp-status" role="status">{t('saved')}</p> : null}
      {state.failed ? <p className="mp-alert" role="alert">{t('saveFailed')}</p> : null}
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
  return (
    <button
      type="button"
      data-action={`reset-${props.field}`}
      disabled={props.locked || !props.state.resettable[props.field]}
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
      <div className="mp-inline">
        <label className="mp-label" htmlFor={id}>{props.label}</label>
        <button
          type="button"
          data-action={`reset-${props.field}`}
          disabled={props.locked || !props.resettable}
          onClick={() => { props.onReset(props.field) }}
        >
          {props.resetLabel}
        </button>
      </div>
      <input
        id={id}
        name={props.field}
        type={props.inputType}
        autoComplete="off"
        value={props.value}
        disabled={props.locked}
        aria-invalid={props.issue !== undefined}
        onChange={(event) => { props.onEdit(props.field, event.target.value) }}
      />
      <InheritHint field={props.field} value={props.inheritValue} t={props.t} />
      <FieldError id={`${id}-error`} message={props.issue === undefined ? undefined : props.t(props.issue)} />
    </div>
  )
}

function PreviewRow(props: { label: string, value: string, empty: string, name: string }) {
  return (
    <div className="mp-inline">
      <span className="mp-preview-label">{props.label}</span>
      <span data-preview={props.name}>{props.value === '' ? props.empty : props.value}</span>
    </div>
  )
}
