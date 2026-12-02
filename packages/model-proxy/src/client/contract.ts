/**
 * Structural types for the browser half.
 * Nothing here is imported from a Harness client package. Those packages move
 * between dsh releases, and `lib/client.js` must not require them.
 */

export const PACKAGE_NAME = '@dsh-mod/model-proxy'
export const ROW_ID = 'model-proxy'

export interface ConfigFormSnapshot<T> {
  status: 'loading' | 'ready' | 'unavailable'
  value: T | undefined
  base: unknown
  user: unknown
  revision: number | undefined
  writable: boolean
}

export type SettingsPathOp =
  | { op: 'set'; path: string[]; value: unknown }
  | { op: 'unset'; path: string[] }

export interface ConfigForm<T> {
  getSnapshot(): ConfigFormSnapshot<T>
  subscribe(listener: () => void): () => void
  mutate(ops: readonly SettingsPathOp[], expectedRevision?: number): Promise<boolean>
}

export interface ConfigFormsService {
  get<T>(entryId: string): ConfigForm<T>
  whileServed(namespaces: readonly string[], register: (served: ReadonlySet<string>) => () => void): () => void
}

export interface Observable<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

export interface SlotsService {
  inject(key: string, callback: () => () => void): () => void
  register(options: Record<string, unknown>, component: (props: never) => unknown): () => void
}

export interface LocaleService {
  register(ns: string, dicts: Record<string, Record<string, string>>): () => void
  bind(ns: string): (key: string, params?: Record<string, unknown>) => string
}

export interface ClientServices {
  slots: SlotsService
  locale: LocaleService
  configForms: ConfigFormsService
}

/** Volatile fields this panel edits. `allowH2` is absent when the user wants undici's default. */
export interface ModelProxySettings {
  mode?: 'none' | 'manual' | 'system'
  proxyUrl?: string
  httpProxy?: string
  httpsProxy?: string
  allProxy?: string
  noProxy?: string
  allowH2?: boolean
}

/** Props the Plugins page passes into a `plugins.row.config` entry. */
export interface PluginConfigViewProps {
  readonly view: 'summary' | 'page'
  readonly form?: unknown
}
