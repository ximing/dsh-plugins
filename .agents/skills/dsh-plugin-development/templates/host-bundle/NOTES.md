# host-bundle template

Copy this directory to `packages/<name>/`. It is `"private": true`, it has no `prepare` script, and `tsconfig.json` extends `../../tsconfig.base.json`. That extend is correct only at `packages/<name>/`. Rename the package to `@dsh-mod/<short-name>`, keep `"publishConfig": { "access": "public" }`, and remove `"private": true` when `.github/workflows/publish.yml` should ship it. Quote the patch name as `name: '@dsh-mod/<short-name>'`. An unquoted `@` is invalid YAML. Publishing uses the `NPM_TOKEN` secret as `NODE_AUTH_TOKEN`.

Install the built directory, a published npm package, or a prebuilt tarball. A Git URL of the `dsh-plugins` monorepo does not install this template: the repository root has no `dsh.bundle`, and `prepare` would need the workspace-root `tsconfig.base.json` and tools. The same limit is in `references/testing-and-publishing.md`.
