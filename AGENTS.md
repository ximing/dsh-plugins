# dsh-plugins

Workspace for DeepSeek Harness plugins targeting `dsh >= 0.2.2-rc.5`. Packages live in `packages/*`. The GitHub repository is [ximing/dsh-plugins](https://github.com/ximing/dsh-plugins).

Before creating, updating, or reviewing a plugin, load [`.agents/skills/dsh-plugin-development/SKILL.md`](.agents/skills/dsh-plugin-development/SKILL.md) and the reference it points at. That skill is the source of truth for manifests, config, commands, model and proxy hooks, tests, and publishing.

## Conventions

- ESM only. Every package is `"type": "module"`. Build with `tsc --emitDeclarationOnly` into `lib/types` and `tsdown` into `lib/index.js`. Do not ship CommonJS.
- Extend `tsconfig.base.json` (`NodeNext`, ES2024, strict). Relative imports in source use `.js` specifiers.
- Every plugin sets `"engines": { "dsh": ">=0.2.2-rc.5", "node": ">=24.9.0" }`. `engines.dsh` is the host compatibility gate. When it is present, DSH ignores `peerDependencies` for that check.
- Host singletons (`@deepseek-ai/cordis`, `@deepseek-ai/dsh-http-proxy`, `@deepseek-ai/dsh-launch-environment`, and any other package whose instance the running DSH already owns) are `peerDependencies` plus pinned `devDependencies`. Never put them in `dependencies`, and never let `tsdown` inline them.
- `@deepseek-ai/schemastery` is a runtime validator. It belongs in `dependencies`, still external to the bundle.
- npm dist-tag `latest` for `@deepseek-ai/dsh-*` is stale (often `0.0.1-rc.1` or another pre-0.2 tag). Pin `devDependencies` to `0.2.2-rc.5` (the `next` tag as of 2026-12-01) or another explicit compatible version. Re-check `npm view <pkg> dist-tags` before changing a pin.
- Root scripts delegate with `pnpm -r --if-present`. Shared `typescript`, `tsdown`, `vitest`, and `@types/node` live on the root. Do not give a package its own copy unless it needs a different version.
- Publishable plugins use the npm scope `@dsh-mod/*` (for example `@dsh-mod/model-proxy`). Set `"publishConfig": { "access": "public", "registry": "https://registry.npmjs.org/" }`. A package the publish workflow should ship leaves out `"private": true`.
- In `cordis.patch.yml`, quote a scoped package name: `name: '@dsh-mod/model-proxy'`. An unquoted `@` is invalid YAML.
- The root `packageManager` field is `pnpm@10.30.3`, matching `pnpm -v`, so `pnpm/action-setup` reads one version. CI is `.github/workflows/ci.yml`. Publishing is `.github/workflows/publish.yml`. The workflow reads the `NPM_TOKEN` repository secret only as `NODE_AUTH_TOKEN`. Never print that token.
- Do not modify `/Users/ximing/project/github/deepseek-harness` from this workspace. Import published `@deepseek-ai/*` packages.

## Commands

```sh
pnpm install
pnpm build
pnpm typecheck
pnpm test
pnpm clean
```
