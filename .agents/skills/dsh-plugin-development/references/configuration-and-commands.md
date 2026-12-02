# Configuration and commands

## Schema

Export a `Config` interface and a same-named Schemastery schema. Defaults live on the schema. The Loader validates the row's `config` with that schema at activation. Invalid config fails the load. Do not export a plain object as `Config`.

```ts
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'

export interface Config {
  mode: 'system' | 'off'
}

export const Config: Schema<Config> = Schema.object({
  mode: Schema.union(['system', 'off']).default('system'),
})

export function apply(ctx: Context, config: Config): void {
  ctx.logger.info(config.mode)
}
```

Field copy rides on the schema: `.description('text')` or `.i18n({ en: { mode: 'Mode', $description: '...' }, zh: { mode: '模式', $description: '...' } })`. Package-root `locale/*.json` does not label fields. `Meta.description` is `string` or a locale dict.

`!!js` values in the patch are evaluated when the row mounts. Prefer `ctx.credentials` for secrets (below) over a `!!js process.env` token in the patch.

## Ordinary fields and `.volatile()`

An ordinary field change remounts the plugin under HMR: disposers run, then `apply` runs again. Without HMR the running composition keeps the old config until restart. Use ordinary fields when the plugin should rebuild all of its state from `config` on each load. A proxy policy installed by returning a disposer from `apply` is this case: unload restores the previous dispatcher, and the next `apply` installs the next one.

`.volatile()` updates in place and does not remount. Declare it on the schema. Output types:

- `.default(...)` or `.required()` then `.volatile()` → `Volatile<T>`
- bare `.volatile()` → `Volatile<T | undefined>`

```ts
import type { Volatile } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'

export interface Config {
  mode: Volatile<'system' | 'off'>
  proxy: Volatile<string | undefined>
}

export const Config: Schema<Config> = Schema.object({
  mode: Schema.union(['system', 'off']).default('system').volatile(),
  proxy: Schema.string().volatile(),
})
```

`Volatile<T>` is `{ get(): T }` (or `T | undefined` for an absent optional). Object and array snapshots are deeply frozen plain data. Functions, class instances, and cycles are rejected. Keep the `Volatile` reference. Call `.get()` for one operation; do not cache the snapshot across updates.

Volatile leaves need a fixed object path. A volatile field inside another volatile field, or volatile leaves inside arrays, dicts, unions, lazy schemas, or transforms, fails validation.

The Loader emits one event per commit, after every new value is visible. Equal values do not emit. Ordinary-field changes take the remount path and do not emit. The event is instance-local: a listener registered in your `apply` receives only your entry's paths. Do not pass `{ global: true }`. The payload is paths only, so a global listener cannot tell which plugin changed. Listener promises are not awaited. Serialize the async re-apply yourself.

```ts
ctx.on('loader/volatile-update', (paths) => {
  if (paths.some((path) => path[0] === 'mode' || path[0] === 'proxy')) {
    void reinstall()
  }
})
```

`reinstall` must not overlap itself. A volatile field the plugin never reads does not change behavior.

## Settings UI

The browser page, slot key, client bundle, and build are specified in `client-ui.md`. This section is the Host config contract that page writes through.

`ctx.settings` (`@deepseek-ai/dsh-settings`) returns descriptors. It renders nothing. A descriptor is `{ ns, autoGenerate, schema, value, base?, user?, revision, applies: 'live', secrets? }`. Only volatile fields are projected. `schema` is `volatileForm(schema).toJSON()` and keeps `meta.description`, `role`, and `default`.

`autoGenerate` defaults to true. No shipped client renders a schema-generated settings card from it. `.volatile()` alone does not produce a Settings or Plugins card. Editing surfaces that exist today are the profile YAML, programmatic `ctx.settings`, and a browser companion you ship yourself.

A visible page is the same package's Client half (`dsh.client`, `exports["./client"]`, `lib/client.js`) registering `plugins.row.config`. The key is `` `${packageName}#${rowId}` `` (`rowConfigKey` in the plugin-manager UI). The `configForms` namespace is the patch row id, not the package name. Official cards use `plugins.item`; a bundle's own config does not. Do not register `settings.plugins.tab`: it existed at rc.5 and was removed at `0.2.3-alpha.3`. Model the registration on `client-ui.md`: `ctx.configForms.whileServed([rowId], () => ctx.slots.inject(...))`. Client strings use `ctx.locale` (`@deepseek-ai/dsh-client-locale`): `register`, `bind`, `resolveText`. There is no `ctx.i18n`.

To opt out of a future auto page when you ship your own page:

```ts
ctx.inject(['settings'], (child) => {
  child.effect(() => child.settings.configure({ auto: false }, ctx.fiber))
})
```

`configure(presentation: { auto?: boolean }, owner: Fiber = this.ctx.fiber): () => void`.

Volatile-only programmatic writes can also use `ctx.get('settings')?.update(ns, patch, expectedRevision?)`, with `ns = ctx.fiber.entry.options.id`. `update` validates volatile paths and the full Config. Signature: `update(ns: string, patch: object, expectedRevision?: number): Promise<void>`.

## Persisting config

Do not read or rewrite the profile's `cordis.patch.yml` from the plugin. That file belongs to the user. Use `configEditor`.

The bundle's own `cordis.patch.yml` names the package. In this repo that name is `@dsh-mod/*`, written as a quoted YAML string (`name: '@dsh-mod/example'`). An unquoted `@` is invalid YAML. A publishable package sets `"publishConfig": { "access": "public" }`. `.github/workflows/publish.yml` authenticates with the `NPM_TOKEN` secret as `NODE_AUTH_TOKEN` and never prints it. See `plugin-manifest.md` and `testing-and-publishing.md`.

Add `import type {} from '@deepseek-ai/dsh-config-editor'` so `ctx.configEditor` exists, and `import type {} from '@deepseek-ai/cordis-plugin-loader'` so `ctx.fiber.entry` exists. Both augment `@deepseek-ai/cordis`. They are not exported from `@deepseek-ai/dsh`. For type-only use, devDependencies are enough. `@deepseek-ai/dsh-config-editor` is a Cordis service (`inject = ['loader', 'profileContext']`), mounted by the `dsh-base` row `config-editor`. It is absent when the profile has no `profileContext` (`sdk-minimal` does not mount it).

```ts
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-config-editor'

const entry = ctx.fiber.entry
const editor = ctx.get('configEditor')
if (entry === undefined || editor === undefined) {
  return { kind: 'error', text: 'Settings cannot be saved in this profile.' }
}
try {
  await editor.edit(entry, (current) => ({ ...current, mode, proxy: url }))
} catch (error) {
  return { kind: 'error', text: String(error) }
}
```

```ts
edit(
  entry: Entry,
  change: (current: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>,
): Promise<void>
```

`change` returns the complete next raw config. Spread `current` so other keys survive. `edit` validates the full Config, writes the profile patch under the file lock and the HMR queue, and preserves YAML comments and `!!js` outside replaced values. It rejects an invalid candidate, a stale entry, or a home/CLI override. Writing only volatile values keeps the instance. Writing an ordinary field remounts.

## Slash commands

`@deepseek-ai/dsh-commands` exposes the `commands` service. `register(definition): () => void`. `name` matches `/^[a-z][a-z0-9_-]*$/`. `description` is required and non-empty. Optional `input: { hint: string; attachments?: boolean }`, `recordInput`, and a branded `definitionId`. A duplicate name in one scope throws.

The handler returns plain UI text, not a model message:

```ts
type CommandResult =
  | { kind: 'success'; text?: string; sourceEventSeq?: SessionSeq }
  | { kind: 'error'; text: string }
```

The registry does not parse arguments. `invocation.rawInput` is everything after the name, including the leading whitespace. Also on the invocation: `commandId`, `agent`, `attachments`, `signal`. Parse in the handler and honor `signal`:

```ts
const [sub, ...rest] = invocation.rawInput.trim().split(/\s+/)
```

Cordis `Inject` is `string[]` or `{ [service]: interceptConfig }`. There is no `inject: { optional: [...] }` on Cordis 4.1.0 or 4.2.0-alpha. Make `commands` optional by injecting it on a child fiber. The child loads only while the service exists, so the plugin still loads in `sdk-minimal` (which mounts neither `commands` nor `settings` nor `config-editor`). `dsh-base` mounts all three. The registration disposes and re-runs with the service. `ctx.get('commands')` does not re-register if the service appears later. Close the handler over the parent `ctx` for the logger and `configEditor`.

```ts
export function apply(ctx: Context, config: Config): void {
  ctx.inject(['commands'], (child) => {
    child.effect(() => child.commands.register({
      name: 'proxy',
      description: 'Show or set the outbound HTTP proxy',
      input: { hint: '[status|off|system|<url>]' },
      recordInput: false,
      handler,
    }))
  })
}
```

Client-safe command types are at `@deepseek-ai/dsh-commands/types`.

Set `recordInput: false` when `rawInput` can contain a credential or other secret, for example `/proxy manual http://user:secret@proxy:8080`. The host writes `args: parsed.rawInput` on the durable `command/run` session record unless `recordInput` is `false`. Redacting the handler's reply does not redact that record. Also redact every echoed token in the reply and in logs, including unknown subcommands, unknown flags, and rejected arguments. A URL parser covers well-formed userinfo; malformed text still needs a scrub for whitespace, commas, semicolons, parentheses, and a schemeless `user:secret@host` authority.

## Secrets

Store tokens and passwords with `ctx.credentials.modifyRecord()`, not in patch config. Declare `credentials` in `inject`, or read `ctx.get('credentials')` when the service is optional. See `@deepseek-ai/dsh-credentials` for record keys.

A value left in `config` is plaintext in the profile patch. `installProxyFromEnvironment` also publishes resolved proxy URLs into `process.env` (see `references/model-and-proxy.md`). A URL that contains `user:password` is then visible to child processes and to anything that prints the environment. Prefer a credential-free proxy endpoint, or a credentials record, when the install API can accept the secret separately. The install API takes a URL string.
