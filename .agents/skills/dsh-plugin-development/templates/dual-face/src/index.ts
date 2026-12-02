import type { Context, Volatile } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-settings'
import Schema from '@deepseek-ai/schemastery'

export const name = 'example'

export interface Config {
  enabled: Volatile<boolean>
}

// Schemastery infers `enabled?: boolean | null` for a volatile field. `Schema<Config>`
// does not. The cast is the same one `packages/model-proxy/src/config.ts` uses.
export const Config: Schema<Config> = Schema.object({
  enabled: Schema.boolean().default(true).volatile(),
}) as Schema<Config>

export function apply(ctx: Context, config: Config): void {
  // Before the first await, so a Settings service that appears later still inherits the opt-out.
  ctx.inject(['settings'], (child) => {
    child.effect(() => child.settings.configure({ auto: false }, ctx.fiber))
  })
  if (!config.enabled.get()) return
  ctx.logger.info('example plugin is active')
}
