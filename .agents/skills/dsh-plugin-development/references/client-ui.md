# Client UI

One npm package can be both the Host plugin and the browser page. Checked against dsh `0.2.2-rc.5` and `0.2.3-alpha.3`. Manifest field rules also live in `plugin-manifest.md`. Host config writes live in `configuration-and-commands.md`. Copy `templates/dual-face/` when starting a page.

## Dual-face package

Ship one package, one `cordis.patch.yml` row, and two build outputs.

| Piece | Role |
|---|---|
| `dsh.bundle.patch` | Host Loader row. The same row is what client-modules scans. |
| `lib/index.js` | Host `apply`. ESM. |
| `dsh.client` | `{ "platform": "web", "inject": ["@deepseek-ai/dsh-client-locale", ...] }`. `platform` must be `"web"`. |
| `exports["./client"]` | `{ "types": "./lib/types/client/index.d.ts", "default": "./lib/client.js" }`. Required. Without `default`, activation throws `client-modules: <pkg> declares dsh.client but exports no "./client" bundle`. |
| `files` | Include `lib/client.js` and `lib/client.js.map`. The Host serves the map from `<clientPath>.map`. |

`dsh.client.inject` lists client package names so their factories arrive before this row materializes. It is not Cordis service injection and does not order `apply`. Unknown names are ignored. Omit `immediately` on a lazy settings page (only stage-one infrastructure sets it). Omit `external` when the only runtime imports are baseline React; baseline specifiers must not be repeated there.

Do not add a second patch row, a `./client` row, or a `client: true` flag. A companion package is for a page whose namespace is owned by a different Host player (the official agent-loop card). If this package owns the namespace, keep both halves here.

`cordis.patch.yml` stays one quoted row:

```yaml
- insert:
    - id: example
      name: '@dsh-mod/example'
```

The browser id is the package name. The settings namespace is the row `id`.

Desktop does not bundle third-party client plugins. It forwards `/plugins/...` to the Host and rewrites that cache to `no-store`. Web and Desktop both need `lib/client.js` built, the row enabled, and a Host restart after a manifest change.

## Lazy-CJS artifact

`lib/client.js` is not ESM. The served script calls:

```js
window.__ModuleLoader__.load({
  id: '@dsh-mod/example',
  factory: (require) => {
    // return { inject, apply }
  },
})
```

`factory(require)` runs at materialization, not when the script is first evaluated. It returns `{ inject, apply }`.

rc.5 baseline module table (`PLATFORM_MODULES`): `react`, `react/jsx-runtime`, `react-dom`, `react-dom/client`, `@deepseek-ai/cordis`, `zod`, `@tanstack/react-virtual`, `@deepseek-ai/dsh-client-store`, `@deepseek-ai/dsh-client-ui-slots`, `@deepseek-ai/dsh-client-ui-primitives`, `@deepseek-ai/dsh-client-ui-dockkit`.

Out-of-tree rule is stricter than that table. **Copy, don't require.** `lib/client.js` may call `require` only for `react` and `react/jsx-runtime`. Do not runtime-import `@deepseek-ai/dsh-client-*`, `@deepseek-ai/cordis`, `@deepseek-ai/schemastery`, `dsh-settings`, `dsh-http-proxy`, or any other Host package. Those packages change without notice (HEAD moves `ui-slots` types to `./client`, moves `ui-primitives` to `src/client`, and upgrades React 18 to 19). A thrown component blanks that slot entry (`slot entry crashed in '<slot>'`) and leaves the rest of the app up.

Put shared pure helpers in `src/shared/` with no `node:` imports and no Schemastery. The Host bundle and the client bundle each inline that folder. Do not import Host `src/config.ts` from the client.

Declare the shapes you use in `src/client/contract.ts` (snapshot, `mutate` ops, `slots`, `locale`, `configForms`). Cast the Cordis context once inside `apply`. Do not import those types from a Harness client package.

React in the panel: `useState` and JSX only. rc.5 ships React 18 (`^18.2.0`, `@types/react` `~18.3.1`). HEAD `0.2.3-alpha.3` ships React 19. One build serves both. Do not use React-19-only APIs. Dev-dependencies only: `react`, `react-dom`, `@types/react`, `@types/react-dom`. Never `dependencies` or `peerDependencies`. The shell provides the runtime React.

## Where the page registers

| Slot | Use |
|---|---|
| `plugins.row.config` | This package's row config. Keyed. **Use this.** |
| `plugins.bundle.config` | Bundle-wide page (`view: 'page'` only), keyed by package name. |
| `plugins.item` | Official settings cards. The contract says a bundle's own configuration does not go here. |
| `settings.section` | A full page in the Settings dialog. At HEAD it also shows on the Plugins page when that row has no `plugins.row.config`. |
| `settings.plugins.tab` | **Do not use.** Present at rc.5, removed at `0.2.3-alpha.3` (`ui-settings-plugins` is gone). |
| `settings.general.item` | One General Settings row. Not a plugin config page. |

`settings.section` is the additional full-page Settings surface. Use `id: rowId`, an `order`, and a localized `label` thunk. A matching `settings.section.icon` registration uses the same `id`. Unlike `plugins.row.config`, the Settings shell does not pass `view: 'page'`; the shared component must treat an absent `view` as the full page. Register both surfaces inside one `whileServed` callback and return a combined disposer so withdrawing the namespace removes every trace.

`plugins.row.config` props:

```ts
interface PluginConfigViewProps {
  readonly view: 'summary' | 'page'
  readonly form?: { state: unknown, mutate: unknown }
}
```

`summary` is the one-liner on the row. `page` is the form. `form` is undefined when the Host is not serving the namespace. Do not rely on it. Read `ctx.configForms.get(rowId)` yourself.

The key is `` `${packageName}#${rowId}` ``, for example `@dsh-mod/model-proxy#model-proxy`. Keyed slots take `key`, not `id`. A wrong key means the configure control never appears, with no error.

The renderer turns an `inject()` result into props (same convention as `AgentLoopCard`):

- `hooks.modelProxy` (a `{ getSnapshot, subscribe }` store) becomes `props.useModelProxy(selector)`. `standardHookPropName` is `use` + the key with its first letter capitalized.
- Other function fields (`edit`, `resetField`, `discard`, `save`) become sibling action props.
- `locale` on the registration binds `props.t(key, params)`. Params replace `{name}` in the dictionary.
- Call `useModelProxy` unconditionally on every render. The component does not subscribe by itself, and it does not call `useSyncExternalStore`.

```ts
export const inject = ['slots', 'locale', 'configForms']

export function apply(raw: object): void {
  const ctx = raw as ApplyContext
  ctx.effect(() => ctx.locale.register(NS, DICTIONARIES), 'example: dictionaries')
  const t = ctx.locale.bind(NS)
  const controller = new PanelController(ctx.configForms.get(NS))
  ctx.effect(() => () => { controller.dispose() }, 'example: form subscription')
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
    ]
    return () => { for (const dispose of disposers.reverse()) dispose() }
  }), 'example: settings surfaces')
}
```

`NS` and `ROW_ID` are the patch row id. `PACKAGE_NAME` is the npm name. Both surfaces call `useModelProxy` unconditionally, even for a summary or when the Settings shell omits `view`. Keeping one controller is what makes a draft, validation error, saving state, and save result agree when Desktop leaves the Plugins page mounted behind Settings.

## configForms, locale, settings opt-out

`ctx.configForms.get(rowId)` returns the live form for that Loader entry id:

- `status`: `'loading' | 'ready' | 'unavailable'`
- `value`: schema-resolved volatile section
- `base`: composition layer, used as the reset preview
- `user`: raw user layer; `Object.hasOwn(user, field)` means an override
- `revision`: fence for the next write
- `writable`
- `subscribe(listener)`
- `mutate(ops, expectedRevision?)`: one atomic batch of `{ op: 'set', path, value }` or `{ op: 'unset', path }`. Returns `false` on Host refusal (then reloads the mirror). Transport failures reject. Do not `console.log` drafts or ops; they can hold proxy credentials.

`whileServed([rowId], register)` runs `register` once the describe mirror contains that namespace and withdraws when it does not. A deployment without Settings shows no panel.

`ctx.locale.register(ns, { en, zh })` then the registration's `locale: ns`. Flat string dictionaries. There is no `ctx.i18n`.

On the Host, opt out of a future auto-generated page before the first `await` in `apply`, so a late Settings service still picks it up. The plugin still loads when Settings is absent. The policy does not disable reads, writes, or slash commands.

```ts
ctx.inject(['settings'], (child) => {
  child.effect(() => child.settings.configure({ auto: false }, ctx.fiber))
})
```

Keep that call out of the public `.d.ts` surface. `lib/types/index.d.ts` must not import `@deepseek-ai/dsh-settings` or `@deepseek-ai/dsh-commands`. An empty `import type {}` is only safe when declaration emit erases it; if it leaks, narrow the call with a local structural cast instead of a value import.

Do not mark editable URL fields `.role('secret')`. Secret fields are removed from `value` / `base` / `user`, so the page cannot show or edit the current URL. Redact derived preview text instead. A "Hide credentials" control can flip the input to `type="password"` (`autoComplete="off"`) while the controller keeps the raw draft. Default the input to `type="text"`.

Volatile saves go through `configEditor` inside `mutate` and emit `loader/volatile-update`. The Host reinstall path already listens for that. The page does not need a status RPC. `/proxy status` remains the installed-source report.

## Build

Host `tsconfig.json` excludes the client so it does not compile JSX without DOM:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "rootDir": "src", "outDir": "lib/types" },
  "include": ["src"],
  "exclude": ["src/client"]
}
```

`tsconfig.client.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": "src",
    "outDir": "lib/types",
    "lib": ["ES2024", "DOM", "DOM.Iterable"],
    "jsx": "react-jsx",
    "types": []
  },
  "include": ["src/client", "src/shared"]
}
```

`types: []` blocks automatic `@types/*`. Importing `react` still pulls JSX types. Relative imports use `.js` specifiers.

Scripts:

```json
{
  "build": "tsc -p tsconfig.json --emitDeclarationOnly && tsc -p tsconfig.client.json --emitDeclarationOnly && tsdown",
  "typecheck": "tsc -p tsconfig.json --noEmit && tsc -p tsconfig.client.json --noEmit"
}
```

`tsdown.config.ts` is two configs. Both set `clean: false` so they do not delete each other. Host: ESM, `platform: 'node'`, `deps.neverBundle: true` (every npm import stays external). Client:

```ts
const EXTERNAL = new Set(['react', 'react/jsx-runtime'])

{
  entry: { client: 'src/client/index.tsx' },
  outDir: 'lib',
  format: ['cjs'],
  platform: 'browser',
  // tsdown 0.23 warns that CJS always targets Node and ignores the
  // top-level `platform`. This restores browser resolution.
  inputOptions: { platform: 'browser' },
  target: 'es2024',
  dts: false,
  clean: false,
  fixedExtension: false,
  sourcemap: true,
  tsconfig: 'tsconfig.client.json',
  deps: {
    neverBundle: [...EXTERNAL],
    alwaysBundle: (id: string) => !EXTERNAL.has(id),
  },
  outputOptions: {
    entryFileNames: 'client.js',
    chunkFileNames: 'client.[name].js',
    banner: 'window.__ModuleLoader__.load({ id: "@dsh-mod/example", factory: (require) => {',
    intro: 'var module = { exports: {} }; var exports = module.exports;',
    footer: 'return module.exports; } });',
  },
}
```

`fixedExtension: false` avoids a `.cjs` name. `alwaysBundle` inlines everything except React, including your own `src/shared`. `entryFileNames: 'client.js'` matches `exports["./client"]`.

## Styling

No Tailwind, no component library, no literal colors. Core theme tokens:

- text: `--dsw-alias-label-primary`, `--dsw-alias-label-secondary`, `--dsw-alias-label-tertiary`
- surfaces: `--dsw-alias-bg-layer-1`, `--dsw-alias-bg-layer-2`, `--dsw-alias-bg-layer-3`. The host does not define layer 4.
- borders: `--dsw-alias-border-l2`, `--dsw-alias-border-l4`
- state: `--dsw-alias-state-error-primary`, `--dsw-alias-state-business-primary`
- shape and focus: `--dsw-radius-sm`, `--dsw-radius-md`, `--dsw-focus-ring-width`, and `var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary))`. `--dsw-focus-ring-color` is normally unset, so the primary-state fallback is required.

Native settings surfaces also use `--dsw-alias-settings-card-fill`, `--dsw-alias-settings-card-stroke`, `--dsw-alias-button-primary-fill`, `--dsw-alias-button-primary-hover`, `--dsw-alias-label-primary-foreground`, `--dsw-alias-state-success-primary`, and `--dsw-alias-interactive-bg-hover`. A fallback to the core tokens is reasonable for an out-of-tree plugin. These properties can be defined below `:root`; when diagnosing a mismatch, read `getComputedStyle(actualElement)`, not just the root.

Host button selectors such as `button:disabled` can outrank a plugin's single-class `.primary` rule and produce identical foreground/background colors. Use a deliberate selector such as `.mp-panel .mp-primary:disabled`, then inspect computed colors and a real screenshot. Disabled text still needs to be readable.

Prefer one settings sheet with meaningful sections over nested identical cards. Show manual-only endpoint fields in manual mode, put per-scheme overrides behind a disclosure, and show reset actions only when `resettable[field]` is true. Hidden drafts remain in the controller; do not fork them into component state. Keep Save and Discard in one footer and announce saved, failed, and unsaved states without logging sensitive values.

Render the CSS inside the page view:

```tsx
<style data-plugin="example">{css}</style>
```

React removes it on unmount. Prefix classes with the plugin name. Do not append to `document.body` or read another plugin's DOM.

`view === 'summary'` is a localized one-liner (mode, plus a redacted endpoint in manual mode). `view === 'page'` is the form. Disable save when the draft is clean, invalid, saving, or `writable` is false.

Keep `saving`, `failed`, and `saved` on the controller instance. `form.subscribe()` can fire while `mutate` is in flight; rebuilding state from the snapshot alone would clear `saving` early. On refusal (`accepted === false`) or a thrown mutate, leave the drafts in place and set `failed`. A cleared string, a reset to base, and `allowH2: 'default'` save as `{ op: 'unset', path: [field] }`. `unset` deletes the user layer and restores the inherited `base` value. It does not make the field empty. Staged previews and validation must project a cleared field (empty draft or `clear: true`) against `base`, the same value the Host will use after save. When that inherited value is non-empty, say in the preview or a helper hint that saving restores it. Keep the input text as the user's draft, or as `base` after an explicit Reset. `allowH2` `'true'` / `'false'` save as a boolean `set`. The Default label inherits base: when `base.allowH2` is set, name that inherited boolean.

Validate URL fields when the effective mode is `manual`, or when the user edited that field. Switching `none` ↔ `system` must keep working when the saved config still holds a stale manual URL. Validate `noProxy` the same way: reject `://` and `@`, and do not block an untouched stale value outside manual mode.

## Tests and a manual `dsh web` check

1. Controller unit test (Node). Fake `getSnapshot` / `subscribe` / `mutate`. Cover drafts, mode switches with stale URLs, URL and `noProxy` validation, redacted preview, `allowH2` set/unset, revision fencing, refusal, thrown mutate, `saving` across a snapshot delivered mid-save, discard, reset, and `dispose`.
2. Artifact test. Read `lib/client.js` and run it in `node:vm` with `window.__ModuleLoader__.load`. Assert `id` is the package name, `factory(require)` requires only `react` and `react/jsx-runtime`, and `apply` registers `plugins.row.config` with key `` `${packageName}#${rowId}` `` plus every declared Settings surface and icon. CI runs `pnpm build` before `pnpm test`.
3. Component test. `// @vitest-environment jsdom` and `@testing-library/react`, or `react-dom/server` `renderToStaticMarkup`. Cover both locales, both explicit `view`s, a full Settings render with `view` absent, redacted preview, save disabled when clean / invalid / not writable, and error text that does not echo a credential.
4. Host test that `settings.configure({ auto: false }, fiber)` runs when a fake `settings` service exists, and that `apply` still reaches `ACTIVE` when it does not.
5. Real client review. Open both Settings and Plugins surfaces, capture screenshots, and check computed foreground/background colors, horizontal overflow, disclosure behavior, and dirty-state restoration. Do not save a proxy config merely to test the visuals. Use [../../dsh-desktop-debugging/SKILL.md](../../dsh-desktop-debugging/SKILL.md) for loopback CDP, reversible previews, and cleanup.

Isolated check, separate from the Desktop profile (the CLI refuses to manage that profile):

```sh
pnpm --filter @dsh-mod/<name> run build
export DSH_HOME="$(mktemp -d)"
dsh --profile uitest --from-default-profile web --dump-config >/dev/null
dsh plugin --profile uitest add /absolute/path/to/packages/<name>
dsh uitest --no-open --port 0
```

In the printed web UI: `window.__DSH_BOOT__.entries` includes the package, `GET /plugins/<package>/client.js` is 200, **Plugins → package → row** opens `view: 'page'`, and **Settings → section** renders the same form with `view` absent. Saving a volatile field updates the profile patch and reinstalls without a remount.

| Symptom | Cause |
|---|---|
| `declares dsh.client but exports no "./client" bundle` | `exports["./client"].default` missing. |
| `client bundle not found ... lib/client.js` | Not built, or `files` omitted it, or installed before the build. |
| `slot entry crashed in 'plugins.row.config'` | The component threw. The app stays up; the slot is blank. |
| No configure control | Client half did not load, the key is wrong, or `whileServed` never saw the row id. |
| Panel says unavailable | The row is disabled or Settings is not composed. |

## Gotchas

- The settings namespace is the Loader entry id (the patch row `id`), not the package name. Renaming the row breaks the client unless `NS` changes with it.
- The row key is `` `<package name>#<row id>` ``. A mismatch hides the configure control and does not throw.
- `dsh.client.inject` does not order Cordis activation. Only the service `inject` array (`['slots', 'locale', 'configForms']`) does.
- The only safe runtime imports in `lib/client.js` are `react` and `react/jsx-runtime`.
- A manifest edit is not visible until the entry restarts. A rebuild without a restart does not update a running Desktop. Dev HMR is the exception, and only for code the graph already loaded.
- A component error blanks that slot entry, not the whole app.
- A `settings.section` owner receives no `view: 'page'`; an optional-view wrapper must default to the full form.
- An empty `performance.getEntriesByType('resource')` result does not prove a lazy client failed. Check the boot entry, open the surface, and inspect its DOM.
- `props.form` may be missing. Use `configForms.get` plus `whileServed`.
- `.role('secret')` on a proxy URL makes it write-only. Redact preview text instead.
- Desktop serves `/plugins/` as `no-store`. Web can cache an immutable revision. Both are fine.
