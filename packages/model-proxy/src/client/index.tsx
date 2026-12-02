import { Panel, SectionIcon } from './Panel.js'
import { PanelController } from './panel-controller.js'
import { DICTIONARIES, NS } from './locale.js'
import { PACKAGE_NAME, ROW_ID, type ClientServices } from './contract.js'

interface ApplyContext extends ClientServices {
  effect(fn: () => (() => void) | void, label?: string): () => void
}

export const inject = ['slots', 'locale', 'configForms']

/**
 * Register the Settings section and the Plugins row against one live form.
 * @param raw - the browser plugin context. Typed locally so this file does not import Cordis.
 */
export function apply(raw: object): void {
  const ctx = raw as ApplyContext
  ctx.effect(() => ctx.locale.register(NS, DICTIONARIES), 'model-proxy: dictionaries')
  const t = ctx.locale.bind(NS)
  const controller = new PanelController(ctx.configForms.get(NS))
  ctx.effect(() => () => { controller.dispose() }, 'model-proxy: form subscription')
  ctx.effect(() => ctx.configForms.whileServed([NS], () => {
    const disposers = [
      ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
        name: 'plugins.row.config',
        key: `${PACKAGE_NAME}#${ROW_ID}`,
        locale: NS,
        inject: () => controller.inject(),
      }, Panel as never)),
      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: ROW_ID,
        order: 20,
        label: () => t('title'),
        locale: NS,
        inject: () => controller.inject(),
      }, Panel as never)),
      ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
        name: 'settings.section.icon',
        id: ROW_ID,
      }, SectionIcon as never)),
    ]
    return () => {
      for (const dispose of disposers.reverse()) dispose()
    }
  }), 'model-proxy: settings surfaces')
}
