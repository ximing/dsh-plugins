/** Local structural types. Do not import a Harness client package from this folder. */

export const PACKAGE_NAME = '@dsh-mod/example'
export const ROW_ID = 'example'

export interface ConfigFormSnapshot<T> {
  status: 'loading' | 'ready' | 'unavailable'
  value: T | undefined
  base: unknown
  user: unknown
  revision: number | undefined
  writable: boolean
}

export interface ConfigForm<T> {
  getSnapshot(): ConfigFormSnapshot<T>
  subscribe(listener: () => void): () => void
  mutate(ops: readonly { op: 'set' | 'unset', path: string[], value?: unknown }[], expectedRevision?: number): Promise<boolean>
}

export interface SlotsService {
  inject(key: string, callback: () => () => void): () => void
  register(options: Record<string, unknown>, component: (props: never) => unknown): () => void
}

export interface LocaleService {
  register(ns: string, dicts: Record<string, Record<string, string>>): () => void
}

export interface ConfigFormsService {
  get<T>(entryId: string): ConfigForm<T>
  whileServed(namespaces: readonly string[], register: (served: ReadonlySet<string>) => () => void): () => void
}

export interface ClientServices {
  slots: SlotsService
  locale: LocaleService
  configForms: ConfigFormsService
}
