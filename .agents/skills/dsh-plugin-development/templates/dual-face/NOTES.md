# dual-face template

Copy this directory to `packages/<name>/`. `tsconfig.json` extends `../../tsconfig.base.json`, which is correct only at that depth. The template is `"private": true` and has no `prepare` script.

Rename `name` to `@dsh-mod/<short-name>`, the patch row `id`, `ROW_ID`, `NS`, `PACKAGE_NAME`, and the `tsdown` banner id. Quote the patch name: `name: '@dsh-mod/<short-name>'`. An unquoted `@` is invalid YAML. Remove `"private": true` when `.github/workflows/publish.yml` should ship the package. Keep `publishConfig.access` as `"public"`.

This package is one Host plugin and one browser page. There is one `cordis.patch.yml` row. `dsh.client` plus `exports["./client"]` point at `lib/client.js`. `lib/client.js` may `require` only `react` and `react/jsx-runtime`. Do not runtime-import `@deepseek-ai/dsh-client-*` or any Host package from the client. Copy controls and style them with `--dsw-alias-*` tokens inside `<style data-plugin="...">`.

Register `plugins.row.config` with key `` `${packageName}#${rowId}` ``. The `configForms` namespace is the row id. Do not use `settings.plugins.tab`. The Host `apply` opts out of a future auto page with `ctx.inject(['settings'], ...)` before its first `await`. React stays on 18-compatible APIs so rc.5 and `0.2.3-alpha.3` can load the same bundle.

`react` and `@types/react` are devDependencies. The shell provides React at runtime. Do not put them in `dependencies` or `peerDependencies`.

After a manifest change, restart Desktop or the Host. A rebuild alone does not update a Desktop process that is already running. The page is **Plugins → package → row**.

Install the built directory, a published npm package, or a prebuilt tarball. A Git URL of the `dsh-plugins` monorepo does not install this template. See `references/client-ui.md` and `references/testing-and-publishing.md`.
