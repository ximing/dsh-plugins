# Plugin manifest

## Plugin, bundle, profile

- **Plugin** — a Cordis module. It exports `apply` or a Service class and registers capabilities on `ctx`.
- **Bundle** — the npm package you author and install. `package.json` `dsh.bundle.patch` points at one patch file, or an ordered list of patch files, relative to the package root. The patch inserts or overrides Loader rows.
- **Profile** — `$DSH_HOME/profiles/<name>`. Its `package.json` lists `dsh.profile.bundles`. The user's overrides live in that directory's `cordis.patch.yml`.

Nothing is both a bundle and a profile. There is no separate plugin manifest file. The manifest is `package.json`. A package without `dsh.bundle` still installs, and `dsh plugin` warns: it activates no layer. If a profile lists that package, host `loadProfileDirectory` does not abort the profile. It catches the missing `dsh.bundle` (and an unreadable package, an unsupported platform, or an `engines.dsh` mismatch the profile does not exempt), records the package in `skippedBundles`, and omits that bundle's layer. Profile load continues with the remaining layers. A broken profile manifest or a broken user `cordis.patch.yml` still throws; those are profile-level failures, not bundle skips.

## package.json

`templates/host-bundle/package.json` is the file to copy. Required and conventional fields:

| Field | Rule |
|---|---|
| `name`, `version` | Required. The patch row's `name` is this package name. The Loader imports it as an ESM specifier. In this workspace the name is `@dsh-mod/<short-name>`. |
| `type` | `"module"`. |
| `main` | `lib/index.js`. |
| `types` | `lib/types/index.d.ts`. |
| `exports["."]` | `{ "types": "./lib/types/index.d.ts", "default": "./lib/index.js" }`. `types` comes first. |
| `exports["./client"]` | Required when `dsh.client` is set. `{ "types": "./lib/types/client/index.d.ts", "default": "./lib/client.js" }`. The Host resolves the served bundle from `default`. A `dsh.client` package without this export fails activation: `client-modules: <pkg> declares dsh.client but exports no "./client" bundle`. The build and slot contract is `client-ui.md`. |
| `exports["./locale/*.json"]` | `./locale/*.json`. `en.json` is the file that locates the locale directory. |
| `exports["./cordis.patch.yml"]` | `./cordis.patch.yml`. |
| `exports["./package.json"]` | `./package.json`. |
| `files` | Whitelist `lib/index.js`, `lib/types/**/*.d.ts`, `lib/types/**/*.d.ts.map`, `cordis.patch.yml`, `locale/*.json`, `src`, plus `icon.svg` when you ship one. A dual-face package also whitelists `lib/client.js` and `lib/client.js.map` (the Host serves the map from `<clientPath>.map`). `files` does not filter a linked local install; it filters `pnpm pack` / publish. |
| `engines.dsh` | `>=0.2.2-rc.5`. See below. |
| `engines.node` | `>=24.9.0` in this workspace. Tighten it when a plugin needs the running DSH's own Node floor. |
| `dsh.manifestVersion` | `1`. |
| `dsh.bundle.patch` | `./cordis.patch.yml`, or an ordered string array applied in sequence. |
| `dsh.bundle.platforms` | Optional. Omission allows every OS. A nonempty list is Node platform names or `wsl`. |
| `dsh.bundle.listedByDefault` | Optional. Omission means `true` (show the bundle in GUI lists before the profile enables it). |
| `icon` | Optional path relative to the package root: SVG, PNG, JPEG, or WebP, at most 256 KiB, inside the package. Absolute paths, URLs, and symlinks that leave the package are rejected. |
| `license` | `MIT` on a package this repo publishes. |
| `publishConfig.access` | `"public"` for every `@dsh-mod/*` package. Scoped packages are restricted unless this is set. |
| `publishConfig.registry` | `https://registry.npmjs.org/`. |
| `private` | Leave it unset on a package `.github/workflows/publish.yml` should ship. The workflow selects `packages/*` whose `package.json` has `private !== true`. The host-bundle template stays `"private": true` until you copy it and mean to publish. |
| `repository`, `homepage`, `bugs` | Point at `ximing/dsh-plugins`. Set `repository.directory` to `packages/<dir>`. |
| `dsh.profile` | Never set this on a plugin. |
| `dsh.client` | Browser half of a dual-face package. `platform` must be `"web"`. `inject` is an informational list of client package names (arrival edges, not Cordis `inject`). Omit `immediately` on a lazy settings page. Omit `external` when the bundle only requires baseline React. One `cordis.patch.yml` row covers both halves; do not add a second row. Field rules and the reason `settings.plugins.tab` is forbidden are in `client-ui.md`. The host-bundle template has no Client half; copy `templates/dual-face/` when you need one. |

Locale files are display copy for Plugin Manager, not config-field labels. Shape:

```json
{ "meta": { "title": "Example", "description": "What the plugin does." } }
```

Ship `locale/en.json` and `locale/zh.json`. Title falls back to the package name, description to `""`. Write English titles in sentence case.

Entry point. Export one form:

```ts
export const name = 'example'          // optional
export const inject = ['commands']     // optional; services to wait for
export const Config = /* Schemastery schema */
export function apply(ctx: Context, config: Config): void | Promise<void | (() => Promise<void>)> {}
```

or `export default class ExampleService extends Service {}`. Async `apply` may return a disposer. The Loader awaits it on unload. Fiber states are `PENDING → LOADING → ACTIVE → UNLOADING → DISPOSED`, or `FAILED`.

## engines.dsh

Field: `package.json` → `"engines": { "dsh": "<semver range>" }`.

The host's `evaluatePluginCompatibility` accepts a range only when it is a non-empty string and `semver.satisfies(runtimeVersion, range, { includePrerelease: true })` is true. The runtime version is the running app-boot package version, prerelease suffix included.

Because `includePrerelease` is true:

| Runtime | `>=0.2.2-rc.5` |
|---|---|
| `0.2.2-rc.5` | compatible |
| `0.2.3-alpha.3` | compatible |
| `0.3.0` | compatible (the range has no upper bound) |
| empty, invalid, or `workspace:` | incompatible |

`^0.2.2` rejects `0.2.2-rc.5`. `^0.2.2-rc.5` accepts `0.2.2-rc.5` and `0.2.3-alpha.3` and rejects `0.3.0-alpha.1`. This workspace's mandate is the open range `>=0.2.2-rc.5`. Use `^0.2.2-rc.5` or `>=0.2.2-rc.5 <0.3.0-0` only when a plugin must refuse 0.3.

When `engines.dsh` exists, peer ranges on `@deepseek-ai/dsh` and `@deepseek-ai/dsh-*` do not affect the host check. Without `engines.dsh`, every such peer must match. `workspace:^` / `workspace:~` / `workspace:*` mean "the current runtime" only for peers inside the host repo. An out-of-tree plugin writes a real semver range. A manifest with neither `engines.dsh` nor those peers imposes no version constraint.

## Dependencies

Singleton identity matters. At install, a peer that the running DSH already resolved uses the installation's copy. A second copy in `dependencies`, or a package inlined by `tsdown`, is a different `Context`, dispatcher, or launch-environment snapshot.

| Package | Where | Pin |
|---|---|---|
| `@deepseek-ai/cordis` | `peerDependencies` and `devDependencies` | peer `>=4.1.0 <5 \|\| >=4.2.0-0 <5`; dev `4.1.0` |
| `@deepseek-ai/dsh-http-proxy` | peer + dev, only if the plugin calls it | peer below; dev `0.2.2-rc.5` |
| `@deepseek-ai/dsh-launch-environment` | peer + dev, only if the plugin calls it | peer below; dev `0.2.2-rc.5` |
| `@deepseek-ai/schemastery` | `dependencies` | `~3.19.0` |
| `@deepseek-ai/cordis-plugin-loader` | `devDependencies` when code uses `ctx.fiber.entry` | `1.1.0` |
| `@deepseek-ai/dsh-commands`, `@deepseek-ai/dsh-config-editor`, `@deepseek-ai/dsh-settings` | `devDependencies` for type-only imports. Move to a real dependency only if published `.d.ts` refers to their types | `0.2.2-rc.5` |

Peer range for the `0.2.2-rc.5` / `0.2.3-alpha.3` dsh packages:

```json
">=0.2.2-rc.5 <0.3.0-0 || >=0.2.3-0 <0.3.0"
```

npm and pnpm match peers with `includePrerelease: false`. Under that rule, `>=0.2.2-rc.5` accepts `0.2.2-rc.5` and rejects `0.2.3-alpha.3`. `>=4.1.0-0 <5` accepts Cordis `4.1.0` and rejects `4.2.0-alpha.2`. The ranges above match both lines, so a profile on rc.5 and a profile on `0.2.3-alpha.3` each keep a single copy. When a newer prerelease minor appears (for example Cordis `4.3.0-alpha.1`), add a comparator whose `[major, minor, patch]` tuple carries a prerelease tag. `engines.dsh` does not fix a nested install.

Type-only imports of Cordis, the loader, commands, the config editor, and settings are erased from the JS bundle. Schemastery, `dsh-http-proxy`, and `dsh-launch-environment` are runtime imports when the plugin calls them. Keep those runtime imports external.

### Stale `latest` tags

As of 2026-12-01 on `https://registry.npmjs.org`, `latest` is not the 0.2 line:

| Package | `latest` (do not use) | `next` |
|---|---|---|
| `@deepseek-ai/dsh-commands` | `0.0.1-rc.1` | `0.2.2-rc.5` |
| `@deepseek-ai/dsh-http-proxy` | `0.1.3-alpha.2` | `0.2.2-rc.5` |
| `@deepseek-ai/dsh-launch-environment` | `0.0.1-rc.3` | `0.2.2-rc.5` |
| `@deepseek-ai/dsh-settings` | `0.0.1-rc.1` | `0.2.2-rc.5` |
| `@deepseek-ai/dsh-config-editor` | `0.1.7-alpha.1` | `0.2.2-rc.5` |
| `@deepseek-ai/cordis` | `4.1.0` | `4.2.0-alpha.2` |
| `@deepseek-ai/schemastery` | `3.19.0` | `3.20.0-alpha.2` |
| `@deepseek-ai/cordis-plugin-loader` | `1.1.0` | `1.2.0-alpha.2` |

`alpha` on the dsh packages was `0.2.3-alpha.3`. rc.5 aligns with Cordis `4.1.0`, Schemastery `3.19.0`, loader `1.1.0`. The 0.2.3-alpha line aligns with Cordis `4.2.0-alpha.2`, Schemastery `3.20.0-alpha.2`, loader `1.2.0-alpha.2`. Typecheck against the rc.5 pins. The peer ranges above are what let alpha hosts reuse their own copies. pnpm 10 auto-installs peers; an unpinned `dsh-*` devDependency can pull a mixed graph. Pin the whole family you import to `0.2.2-rc.5`.

## cordis.patch.yml

```yaml
- insert:
    - id: example
      name: '@dsh-mod/example'
      config:
        enabled: true
```

`name` is the package name (or a subpath export). Quote it. An unquoted `@` is invalid YAML, so a scoped name is `name: '@dsh-mod/example'`. `id` is unique among rows. `config` is the bundle's default for that row.

Layers compose over an empty root, in order: each bundle patch in `dsh.profile.bundles` order, then the profile `cordis.patch.yml`, then `$DSH_HOME/cordis.patch.yml`, then each `--patch` argument. Later layers win per row. A later `config` replaces the row's whole `config`; restate every key you still want. `!!js` expressions are evaluated at mount against the plugin context. Home and CLI overrides win over a plugin that tries to write the same key back.

`dsh-base` enables HMR with `config.root: []`, watching the profile manifest, both user patch files, and `--patch` overlays. Without HMR, a config or bundle change stays on disk until restart, and `dsh plugin` can report `restart-required`.
