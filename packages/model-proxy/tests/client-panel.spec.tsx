/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { en, zh } from '../src/client/locale.ts'
import { Panel, type PanelProps } from '../src/client/Panel.tsx'
import type { PanelState } from '../src/client/panel-controller.ts'

const FIELDS = ['mode', 'proxyUrl', 'httpProxy', 'httpsProxy', 'allProxy', 'noProxy', 'allowH2'] as const

function flags(on = false): PanelState['overridden'] {
  return {
    mode: on,
    proxyUrl: on,
    httpProxy: on,
    httpsProxy: on,
    allProxy: on,
    noProxy: on,
    allowH2: on,
  }
}

function state(partial: Partial<PanelState> = {}): PanelState {
  return {
    available: true,
    writable: true,
    dirty: false,
    invalid: false,
    saving: false,
    failed: false,
    saved: false,
    mode: 'system',
    proxyUrl: '',
    httpProxy: '',
    httpsProxy: '',
    allProxy: '',
    noProxy: '',
    allowH2: 'default',
    overridden: flags(),
    resettable: flags(),
    fieldIssues: {},
    manualMissingUrl: false,
    inheritedUrls: {},
    allowH2Inherited: 'unset',
    effectiveHttp: '',
    effectiveHttps: '',
    effectiveAll: '',
    summaryEndpoint: '',
    ...partial,
  }
}

function translate(dict: Record<string, string>) {
  return (key: string, params?: Record<string, unknown>) => {
    const template = dict[key] ?? key
    if (params === undefined) return template
    return template.replace(/\{(\w+)\}/g, (match, name: string) => (
      typeof name === 'string' && Object.hasOwn(params, name) ? String(params[name]) : match
    ))
  }
}

function renderPanel(view: PanelProps['view'], lang: 'en' | 'zh', partial: Partial<PanelState> = {}, actions: Partial<Pick<PanelProps, 'edit' | 'save' | 'discard' | 'resetField'>> = {}) {
  const current = state(partial)
  return render(
    <Panel
      view={view}
      t={translate(lang === 'zh' ? zh : en)}
      useModelProxy={(select) => select(current)}
      edit={actions.edit ?? (() => undefined)}
      resetField={actions.resetField ?? (() => undefined)}
      discard={actions.discard ?? (() => undefined)}
      save={actions.save ?? (() => undefined)}
    />,
  )
}

function saveButton(): HTMLButtonElement {
  const button = document.querySelector('[data-action="save"]')
  if (!(button instanceof HTMLButtonElement)) throw new Error('save button missing')
  return button
}

afterEach(() => {
  cleanup()
})

describe('panel rendering', () => {
  it('uses the same keys in English and Chinese', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
    expect(FIELDS).toHaveLength(7)
  })

  it('renders summary lines in both locales without credentials', () => {
    const { unmount } = renderPanel('summary', 'zh', { mode: 'none' })
    expect(screen.getByText('无代理')).toBeTruthy()
    unmount()

    renderPanel('summary', 'en', {
      mode: 'manual',
      summaryEndpoint: 'http://***@proxy.example:8080',
      proxyUrl: 'http://user:s3cret@proxy.example:8080',
    })
    const summary = document.querySelector('[data-view="summary"]')
    expect(summary?.textContent).toBe('Manual · http://***@proxy.example:8080')
    expect(summary?.textContent).not.toContain('s3cret')

    cleanup()
    renderPanel('summary', 'zh', { mode: 'system' })
    expect(screen.getByText('系统代理')).toBeTruthy()
    cleanup()
    renderPanel('summary', 'en', { mode: 'manual', summaryEndpoint: '' })
    expect(screen.getByText('Manual')).toBeTruthy()
  })

  it('renders the page in English and Chinese and redacts the preview', () => {
    const { unmount } = renderPanel('page', 'zh', { mode: 'manual', dirty: true })
    expect(screen.getByRole('radio', { name: '无代理' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: '默认（继承基础配置）' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: '手动' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: '系统' })).toBeTruthy()
    expect(screen.queryByText('系统模式先读启动环境里的代理变量，再用操作系统代理。当前生效来源见 /proxy status。')).toBeNull()
    unmount()
    const system = renderPanel('page', 'en', { mode: 'system' })
    expect(screen.getByText('System mode reads proxy variables from the launch environment before the OS proxy. /proxy status reports which source is installed.')).toBeTruthy()
    system.unmount()

    renderPanel('page', 'en', {
      mode: 'manual',
      dirty: true,
      proxyUrl: 'http://user:s3cret@proxy.example:8080',
      effectiveHttp: 'http://***@proxy.example:8080',
      effectiveHttps: 'http://***@proxy.example:8080',
      summaryEndpoint: 'http://***@proxy.example:8080',
    })
    expect(screen.getByRole('radio', { name: 'No proxy' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Manual' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'System' })).toBeTruthy()
    expect(screen.getByLabelText('Proxy URL').getAttribute('type')).toBe('text')
    expect(screen.getByLabelText('Proxy URL').getAttribute('autocomplete')).toBe('off')
    expect(document.querySelector('[data-preview="http"]')?.textContent).toBe('http://***@proxy.example:8080')
    expect(document.querySelector('[data-preview="effective"]')?.textContent).not.toContain('s3cret')
    const css = document.querySelector('style[data-plugin="model-proxy"]')?.textContent ?? ''
    expect(css).toContain('--dsw-alias-label-primary')
    expect(css).toContain('--dsw-alias-bg-layer-2')
    expect(css).not.toContain('--dsw-alias-bg-layer-4')
    expect(css).toContain('var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary))')
    expect(screen.getByRole('radio', { name: 'Default (inherit base)' })).toBeTruthy()
    expect(saveButton().disabled).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: 'Hide credentials' }))
    expect(screen.getByLabelText('Proxy URL').getAttribute('type')).toBe('password')
  })

  it('renders a full settings section without view and hides manual-only fields in system mode', () => {
    renderPanel(undefined, 'zh', { mode: 'system' })
    expect(screen.getByRole('heading', { name: '模型代理' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: '系统' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByLabelText('代理 URL')).toBeNull()
    expect(screen.queryByText('手动模式将使用')).toBeNull()
    expect(document.querySelector('[data-view="page"]')).toBeTruthy()
  })

  it('disables save when the form is clean, invalid, or read-only, and shows safe errors', () => {
    const { unmount } = renderPanel('page', 'en', { mode: 'system', dirty: false })
    expect(saveButton().disabled).toBe(true)
    unmount()

    const { unmount: unmountInvalid } = renderPanel('page', 'en', {
      mode: 'manual',
      dirty: true,
      invalid: true,
      manualMissingUrl: true,
      fieldIssues: { proxyUrl: 'error.scheme' },
      proxyUrl: 'socks5://user:s3cret@127.0.0.1:1080',
    })
    expect(saveButton().disabled).toBe(true)
    expect(screen.getByText('Only http:// and https:// proxies are supported. SOCKS and PAC are not.')).toBeTruthy()
    expect(screen.getByText('Manual mode needs a proxy URL.')).toBeTruthy()
    expect(document.body.textContent).not.toContain('s3cret')
    unmountInvalid()

    const { unmount: unmountReadOnly } = renderPanel('page', 'en', { mode: 'manual', dirty: true, writable: false, proxyUrl: 'http://127.0.0.1:7890' })
    expect(saveButton().disabled).toBe(true)
    expect(screen.getByText('This profile cannot edit the proxy config.')).toBeTruthy()
    expect(screen.getByLabelText('Proxy URL').hasAttribute('disabled') || (screen.getByLabelText('Proxy URL') as HTMLInputElement).disabled).toBe(true)
    unmountReadOnly()

    renderPanel('page', 'zh', {
      mode: 'system',
      available: false,
      failed: true,
      saving: true,
      dirty: true,
    })
    expect(screen.getByText('代理设置不可用。')).toBeTruthy()
    expect(screen.getByText('保存被拒绝。编辑还在。')).toBeTruthy()
    expect(saveButton().textContent).toBe('正在保存…')
    expect(saveButton().disabled).toBe(true)
    expect(document.querySelector('[data-view="page"]')).toBeTruthy()
  })

  it('names the inherited HTTP/2 value and the restored URL', () => {
    const { unmount } = renderPanel('page', 'en', {
      mode: 'manual',
      allowH2Inherited: 'true',
      httpProxy: '',
      inheritedUrls: { httpProxy: 'http://base.test:8081' },
      effectiveHttp: 'http://base.test:8081',
    })
    expect(screen.getByRole('radio', { name: 'Default (inherit base: Allow)' })).toBeTruthy()
    expect(screen.getByText('Saving restores the inherited value http://base.test:8081.')).toBeTruthy()
    unmount()

    renderPanel('page', 'zh', {
      mode: 'manual',
      allowH2Inherited: 'false',
      proxyUrl: '',
      inheritedUrls: { proxyUrl: 'http://***@base.test:8080' },
    })
    expect(screen.getByRole('radio', { name: '默认（继承基础配置：仅 HTTP/1.1）' })).toBeTruthy()
    expect(screen.getByText('保存后会恢复继承的值 http://***@base.test:8080。')).toBeTruthy()
    expect(document.body.textContent).not.toContain('secret')
  })
})
