---
name: dsh-plugin-development
description: >-
  Use when creating, updating, reviewing, installing, or debugging a DeepSeek
  Harness plugin or bundle in dsh-plugins (dsh 0.2.2-rc.5 or newer). Covers the
  package.json manifest, engines.dsh, Cordis apply and Config, volatile
  settings, slash commands, model and outbound-proxy hooks, Client UI
  (browser bundle, slots, config forms), Vitest, and dsh plugin add. Load
  this skill before editing anything under packages/.
---

# DSH plugin development (>= 0.2.2-rc.5)

There is no plugin SDK. A plugin is a Cordis module. A distributable plugin is an npm bundle whose `package.json` declares `dsh.bundle.patch`. API facts below were checked against dsh `0.2.2-rc.5` and `0.2.3-alpha.3` on 2026-12-01. Re-check `npm view <pkg> dist-tags` before changing a pin.

## Hard rules

- Set `"engines": { "dsh": ">=0.2.2-rc.5" }`. The host checks it with `semver.satisfies(runtime, range, { includePrerelease: true })`. When `engines.dsh` is present, it alone decides; DSH peer ranges are ignored for that check.
- ESM only: `"type": "module"`, `exports["."]` with `types` then `default`. One export form: `apply` (optional `name`, `inject`, `Config`) or a default-exported Service class. Do not mix them.
- Host singletons you share with the running process (`@deepseek-ai/cordis`, `@deepseek-ai/dsh-http-proxy`, `@deepseek-ai/dsh-launch-environment`, and the same kind of package) go in `peerDependencies` and in pinned `devDependencies`. `@deepseek-ai/schemastery` goes in `dependencies`. `tsdown` keeps every `@deepseek-ai/*` package external.
- Do not use the npm `latest` tag for `@deepseek-ai/dsh-*`. It is stale. Pin `0.2.2-rc.5` or an explicit compatible version.
- A patch replaces a row's whole `config`. It does not deep-merge. Register every resource in `apply` with `ctx.effect` or `ctx.on`, or return a disposer. There is no per-request fetch or dispatcher hook.
- Publishable packages in this repo are named `@dsh-mod/<short-name>`. Set `"publishConfig": { "access": "public", "registry": "https://registry.npmjs.org/" }`. Leave `"private"` unset so `.github/workflows/publish.yml` includes the package. In `cordis.patch.yml`, quote the name: `name: '@dsh-mod/<short-name>'`. An unquoted `@` is invalid YAML.
- That workflow publishes with `pnpm publish`. Auth is the `NPM_TOKEN` repository secret, passed only as `NODE_AUTH_TOKEN`. Never print the token. Tag text and workflow inputs go through `env:`, not into the shell script. See `references/testing-and-publishing.md`.
- A browser config page lives in the same package as the Host plugin. Declare `dsh.client` (`platform: "web"`) and `exports["./client"]`, and ship `lib/client.js` plus `lib/client.js.map`. One `cordis.patch.yml` row is the Host entry and the client scan source. See `references/client-ui.md`.
- `lib/client.js` may `require` only `react` and `react/jsx-runtime`. Do not runtime-import `@deepseek-ai/dsh-client-*`, `@deepseek-ai/cordis`, `@deepseek-ai/schemastery`, or any other Host package from that file. Copy controls, and style with `--dsw-alias-*`, `--dsw-radius-*`, and `--dsw-focus-ring-*` tokens.
- Register the package row page on `plugins.row.config` with key `` `${packageName}#${rowId}` ``. `ctx.configForms` uses the patch row id as the namespace, not the package name. When the user also wants a full Settings page, add `settings.section` (and optionally a matching `settings.section.icon`) with `id: rowId`; reuse the same `PanelController`, and treat an absent `view` prop as the full page. Do not create two controllers for two surfaces. Do not use `settings.plugins.tab` (removed at `0.2.3-alpha.3`). Keep the panel on React 18 APIs so one build runs on rc.5 (React 18) and `0.2.3-alpha.3` (React 19).

## Quick start

1. Copy `templates/host-bundle/` to `packages/<name>/`. The template `tsconfig.json` extends `../../tsconfig.base.json`, which is correct only at that depth.
2. Rename `name` to `@dsh-mod/<short-name>`, the patch row `id`, and the patch `name` (quoted, the package name the Loader imports). Rename both locale files. Drop the placeholder description. Remove `"private": true` when the package should publish, and keep `publishConfig.access` as `"public"`.
3. Add peers for any host singleton the plugin imports. Keep devDependency pins on `0.2.2-rc.5` / Cordis `4.1.0` / Schemastery `~3.19.0`. Use the peer ranges in `references/plugin-manifest.md` so a `0.2.3-alpha.3` host still resolves one copy.
4. `pnpm install`, then `pnpm --filter <name> run build`, `run typecheck`, and `run test`.
5. Install with `dsh plugin --profile <name> add <path-or-spec>`. For a package in this monorepo, use the built directory, a published npm package, a prebuilt tarball, or a market index whose source is npm. A Git URL of this monorepo does not work. See `references/testing-and-publishing.md`.

## Read next

For a missing Desktop configuration entry, client-materialization question, reversible local preview, or real screenshot review, also load [../dsh-desktop-debugging/SKILL.md](../dsh-desktop-debugging/SKILL.md). It owns loopback CDP and debug-process cleanup; this skill owns the source contract.

Read the one file the task needs. The table is the whole reference set.

| Task | File |
|---|---|
| Plugin vs bundle vs profile, manifest, `engines.dsh`, peers, patch layers | `references/plugin-manifest.md` |
| Schemastery `Config`, volatile fields, settings UI, `configEditor`, slash commands, secrets | `references/configuration-and-commands.md` |
| `ctx.llm.stream`, model hooks, `@deepseek-ai/dsh-http-proxy`, launch environment, proxy caveats | `references/model-and-proxy.md` |
| Client UI plugin: dual-face package, lazy-CJS browser bundle, `plugins.row.config`, config forms, client build | `references/client-ui.md` |
| `tsc` + `tsdown`, Vitest, `dsh plugin add`, Git `prepare` / `allowBuilds`, GitHub Actions publish via `NPM_TOKEN` | `references/testing-and-publishing.md` |
| Files to copy into `packages/<name>/` | `templates/host-bundle/` |
| Files to copy for a Host + Client UI package | `templates/dual-face/` |
