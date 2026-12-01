# Testing and publishing

## Build

Each package extends `../../tsconfig.base.json` with `rootDir: src` and `outDir: lib/types`. The base config is `module` / `moduleResolution` `NodeNext`, `target` ES2024, `verbatimModuleSyntax`, and `isolatedModules`. `NodeNext` follows `@deepseek-ai/*` `exports.types` to `lib/types/index.d.ts`, and a `.ts` specifier inside that declaration resolves to the sibling `.d.ts`.

Scripts:

```json
{
  "build": "tsc -p tsconfig.json --emitDeclarationOnly && tsdown",
  "typecheck": "tsc -p tsconfig.json --noEmit",
  "test": "vitest run --passWithNoTests",
  "clean": "rm -rf lib coverage"
}
```

`tsc --emitDeclarationOnly` writes `.d.ts` to `lib/types`. `tsdown` writes the ESM bundle to `lib/index.js`. Drop `--passWithNoTests` once the package has a spec file, so a deleted suite fails.

`tsdown.config.ts`:

```ts
import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts'],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  dts: false,
  clean: false,
  fixedExtension: false,
  deps: { neverBundle: true },
})
```

`deps.neverBundle: true` is required on tsdown 0.23 (`external` is deprecated and cannot be combined with it). It leaves every npm import — Cordis, Schemastery, `dsh-http-proxy` — as a runtime import. Inlining those packages forks the host singleton. Relative imports in source use a `.js` specifier (`export * from './env.js'`). `NodeNext` requires it, and `tsdown` resolves the specifier to the `.ts` file.

`files` and `exports` are listed in `references/plugin-manifest.md`. After `pnpm pack --dry-run`, the tarball contains `lib/index.js`, the declarations, the patch, and the locale files.

Root `pnpm build`, `pnpm typecheck`, `pnpm test`, and `pnpm clean` run the matching script in every package that defines it.

## Vitest

Put specs in `tests/*.spec.ts`. Stub host services with `ctx.provide` instead of mounting the real registries. `CommandRuntime` pulls session and agent machinery that a unit test does not need.

```ts
const ctx = new Context()
ctx.provide('commands', commandsStub)
ctx.provide('configEditor', { edit: vi.fn(async () => undefined) })
```

Loader composition uses a real `Context` and `Loader`, and replaces `context.loader.internal` with a v2 import map (the shape in the host's webhook loader-composition test):

```ts
const ctx = new Context()
await ctx.plugin(Loader)
ctx.loader.internal = {
  version: 'v2',
  async import(specifier: string) {
    const loaded = modules.get(specifier)
    if (loaded === undefined) throw new Error(`unexpected Loader import: ${specifier}`)
    return loaded
  },
}
```

Then `loader.create` a config whose rows name those specifiers, `await loader.await()`, and assert on services the plugin registered. Dispose `ctx.fiber` in `afterEach`.

Egress tests install the real proxy against a loopback fake proxy and record the request line and `CONNECT` target. Bind `127.0.0.1` port `0`. Loopback targets are always direct, so point the proxied request at a non-loopback name such as `example.invalid`. Restore the dispatcher in `finally`:

```ts
const dispose = await installProxyFromEnvironment(lookup, () => undefined)
try {
  await fetch('http://example.invalid/v1/messages')
} finally {
  await dispose()
}
```

Assert the fake proxy observed an absolute-form request or a `CONNECT`. A disposal test records `getGlobalDispatcher()` from `undici` before install, asserts the install replaced it, awaits the disposer, and asserts the previous dispatcher is current again. Pin `undici` in the test package to the version `@deepseek-ai/dsh-http-proxy@0.2.2-rc.5` depends on.

## Install

A package in this monorepo is not a standalone Git repository. The root has no `dsh.bundle`, and each package's `prepare` runs `tsc` against `../../tsconfig.base.json` with `typescript` and `tsdown` installed only at the workspace root. `dsh plugin add github:<owner>/dsh-plugins` and a market git source with `path: packages/<name>` both fail: the root installs no layer, and a subdirectory `prepare` cannot see the parent config or tools. Publish the package on its own, or ship a prebuilt tarball, before using a Git URL.

`templates/host-bundle/` matches that layout. It is `"private": true`, it has no `prepare` script, and its `tsconfig.json` extends `../../tsconfig.base.json`. Its name is `@dsh-mod/example`, `publishConfig.access` is `"public"`, and `cordis.patch.yml` quotes `name: '@dsh-mod/example'`. Copy it to `packages/<name>/`, rename it under `@dsh-mod/*`, and remove `"private": true` when `.github/workflows/publish.yml` should ship it. Install the built directory. Do not point `dsh plugin add` at the template or at a Git URL of this monorepo.

Supported installs for a package here:

1. Published npm package: `dsh plugin --profile <name> add <package-name>`
2. Prebuilt tarball from `pnpm pack` or a GitHub Release: `dsh plugin --profile <name> add /absolute/path/to/<package-name>-<version>.tgz`
3. Local built directory (linked; `files` does not filter it): `dsh plugin --profile <name> add /absolute/path/to/dsh-plugins/packages/<name>`
4. A format-1 Plugin Market Index (`@deepseek-ai/dsh-plugin-market-index`) so Discover can install it in one click. The version source for a package in this monorepo is npm (`<package-name>@<version>`). A git source must be a standalone repository whose `prepare` does not read files outside that repository. A tarball URL is rejected as a git source. A git `path` into this monorepo still runs the subdirectory `prepare` and fails.

```json
{
  "format": 1,
  "title": "Example market",
  "metadata": { "labels": {}, "categories": {}, "sortKeys": {} },
  "plugins": [{
    "name": "@dsh-mod/model-proxy",
    "metadata": {},
    "versions": [{
      "version": "0.1.0",
      "publishTimestamp": 0,
      "engines": { "dsh": ">=0.2.2-rc.5" },
      "source": { "type": "npm" }
    }]
  }]
}
```

A standalone repository, published separately from this monorepo, can still install from Git. Its `prepare` must build `lib/` without a sibling-workspace assumption:

```json
{ "scripts": { "prepare": "tsc -p tsconfig.json --emitDeclarationOnly && tsdown" } }
```

pnpm 10 does not run that script until the profile's `pnpm-workspace.yaml` allowlists the package key pnpm printed:

```yaml
allowBuilds:
  '@dsh-mod/example': true
```

Quote the key. An unquoted `@` is invalid YAML.

That allowance executes the package on the machine at install time. Pin a commit (`github:<owner>/<repo>#<sha>`). A published npm package or a `pnpm pack` tarball already contains `lib/` and needs no `allowBuilds` entry.

The package must declare `dsh.bundle`. After install, `dsh.profile.bundles` lists it and the patch joins the layer stack. `list_plugins` / `list_bundles` report `failed`, `overridden` (a higher layer won), or `restart-required` (no HMR) separately from "the package is on disk". With HMR, a linked directory reloads at the next recomposition. `install_bundle` of an already-installed spec returns `already-installed` and reloads nothing; recomposition is a separate action. A listed package with no `dsh.bundle` is a skipped bundle, not a failed profile load. See `references/plugin-manifest.md`.

## GitHub Actions

`.github/workflows/ci.yml` runs on a push to `main` and on pull requests. It checks out the repo, installs pnpm from the root `packageManager` field (`pnpm/action-setup`), sets up Node 24 with the pnpm cache, then runs `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm build`, and `pnpm test`.

`.github/workflows/publish.yml` runs on tags `v*` and `@dsh-mod/*@*`, and on `workflow_dispatch` with `package` (default `all`), `dist_tag` (default `latest`), and `dry_run` (default `false`). `permissions` is `contents: read`. The job uses the same install, typecheck, build, and test steps, then chooses packages in Node (tag and input values arrive through `env:`, so they are not interpolated into the shell script):

- A scoped tag such as `@dsh-mod/model-proxy@0.1.0` or `@dsh-mod/model-proxy@v0.1.0` selects that package. The package must exist under `packages/*`, and its `package.json` `version` must equal the tag version.
- A `v*` tag, or `workflow_dispatch` with `package` equal to `all`, selects every non-private package under `packages/*`. A version already on `https://registry.npmjs.org` is skipped.
- `workflow_dispatch` with a package name such as `@dsh-mod/model-proxy` selects that package when it exists and is not private. A specific package or scoped tag that is already published fails the job.

Each selected package is published with `pnpm --filter <name> publish --access public --no-git-checks --tag <dist-tag>`, plus `--dry-run` when `dry_run` is true. Unless `dry_run` is true, the job requires the `NPM_TOKEN` repository secret and passes it only as `NODE_AUTH_TOKEN`. Never print the token. `npm view <name>@<version> version` is the registry check.
