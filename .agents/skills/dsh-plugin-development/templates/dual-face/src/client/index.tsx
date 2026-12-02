import { PACKAGE_NAME, ROW_ID, type ClientServices } from './contract.js'
import { DICTIONARIES, NS } from './locale.js'

interface ApplyContext extends ClientServices {
  effect(fn: () => (() => void) | void, label?: string): () => void
}

export const inject = ['slots', 'locale', 'configForms']

function ExamplePanel(props: { view?: 'summary' | 'page', t: (key: string) => string }) {
  const label = props.t('title')
  if (props.view === 'summary') return <span>{label}</span>
  return (
    <section>
      <style data-plugin="example">{'.example-panel { color: var(--dsw-alias-label-primary); }'}</style>
      <p className="example-panel">{label}</p>
    </section>
  )
}

/** Register the row page while the Host serves this row's namespace. */
export function apply(raw: object): void {
  const ctx = raw as ApplyContext
  ctx.effect(() => ctx.locale.register(NS, DICTIONARIES), 'example: dictionaries')
  ctx.effect(() => ctx.configForms.whileServed([NS], () => ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
    name: 'plugins.row.config',
    key: `${PACKAGE_NAME}#${ROW_ID}`,
    locale: NS,
    inject: () => ({ hooks: {} }),
  }, ExamplePanel as never))), 'example: row page')
}
