import { readFileSync } from 'node:fs'
import { createContext, runInContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

interface Registration {
  id: string
  factory: (require: (id: string) => unknown) => { apply: (ctx: object) => void, inject: readonly string[] }
}

describe('client artifact', () => {
  it('loads a React-only lazy CJS factory and registers the row config slot', () => {
    const code = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
    expect(code).not.toContain('@deepseek-ai/')
    expect(code).not.toContain('node:')
    expect(code).not.toContain('schemastery')

    let registration: Registration | undefined
    const required: string[] = []
    const sandbox = {
      window: {
        __ModuleLoader__: {
          load(entry: Registration) { registration = entry },
        },
      },
      console,
    }
    runInContext(code, createContext(sandbox), { filename: 'client.js' })
    expect(registration?.id).toBe('@dsh-mod/model-proxy')
    if (registration === undefined) throw new Error('client bundle did not register a factory')

    const plugin = registration.factory((id) => {
      required.push(id)
      if (id === 'react') return { useState: <T,>(initial: T) => [initial, () => undefined] }
      if (id === 'react/jsx-runtime') return { jsx: () => null, jsxs: () => null }
      throw new Error(`unexpected require ${id}`)
    })
    expect(plugin.inject).toEqual(['slots', 'locale', 'configForms'])
    expect([...new Set(required)].sort()).toEqual(['react', 'react/jsx-runtime'])

    const seen: Array<Record<string, unknown>> = []
    plugin.apply({
      effect(fn: () => (() => void) | void) {
        return fn()
      },
      locale: {
        register(ns: string, dicts: Record<string, Record<string, string>>) {
          seen.push({ kind: 'locale', ns, locales: Object.keys(dicts).sort() })
          return () => undefined
        },
      },
      configForms: {
        get(id: string) {
          seen.push({ kind: 'get', id })
          return {
            getSnapshot: () => ({ status: 'loading', value: undefined, base: {}, user: {}, revision: 0, writable: false }),
            subscribe: () => () => undefined,
            mutate: async () => true,
          }
        },
        whileServed(namespaces: readonly string[], register: (served: ReadonlySet<string>) => () => void) {
          seen.push({ kind: 'served', namespaces: [...namespaces] })
          return register(new Set(namespaces))
        },
      },
      slots: {
        inject(_name: string, callback: () => () => void) {
          return callback()
        },
        register(options: Record<string, unknown>) {
          seen.push({ kind: 'slot', key: options.key, name: options.name, locale: options.locale })
          return () => undefined
        },
      },
    })

    expect(seen).toEqual([
      { kind: 'locale', ns: 'model-proxy', locales: ['en', 'zh'] },
      { kind: 'get', id: 'model-proxy' },
      { kind: 'served', namespaces: ['model-proxy'] },
      { kind: 'slot', key: '@dsh-mod/model-proxy#model-proxy', name: 'plugins.row.config', locale: 'model-proxy' },
    ])
  })
})
