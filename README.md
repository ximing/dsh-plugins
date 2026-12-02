# dsh-plugins

DeepSeek Harness（dsh）插件的 pnpm workspace。每个包都是一个可安装的 **bundle**，目标运行时是 **dsh >= 0.2.2-rc.5**。

pnpm workspace for DeepSeek Harness plugins. Each package is an installable **bundle** targeting **dsh >= 0.2.2-rc.5**.

## 目录 / Layout

```text
dsh-plugins/
├── packages/<name>/          # 一个插件一个目录 / one plugin per directory
├── .agents/skills/dsh-plugin-development/
│   ├── SKILL.md              # 编写插件前先读 / read before writing a plugin
│   ├── references/
│   ├── templates/host-bundle/
│   └── templates/dual-face/
├── .github/workflows/        # ci.yml、publish.yml / CI and npm publish
├── package.json
├── pnpm-workspace.yaml
└── tsconfig.base.json
```

## 插件 / Packages

| 目录 / Directory | 包名 / Package | 作用 / What it does |
|---|---|---|
| `packages/model-proxy` | `@dsh-mod/model-proxy` | 为模型调用和其它 fetch 流量安装可热更新的出站代理（`none` / `manual` / `system`），提供 `/proxy`，并在设置页和插件页配置。Installs a hot-reloadable outbound proxy (`none` / `manual` / `system`) for model calls and other fetch traffic, with `/proxy` and Settings-page and Plugins-page config panels. |

可发布的插件使用 npm scope `@dsh-mod/*`，`publishConfig.access` 为 `"public"`。说明、配置片段和限制见 [`packages/model-proxy/README.md`](packages/model-proxy/README.md)。

Publishable plugins use the `@dsh-mod/*` scope, with `publishConfig.access` set to `"public"`. Usage, config snippets, and limitations are in [`packages/model-proxy/README.md`](packages/model-proxy/README.md).

## 命令 / Commands

要求 Node `>=24.9.0`。本机工具链版本以根目录 `packageManager` 为准。

Requires Node `>=24.9.0`. Tooling versions follow the root `packageManager` field.

```sh
pnpm install
pnpm build       # 各包的 build（若存在）/ each package's build, when present
pnpm typecheck
pnpm test
pnpm clean
```

新插件从 [`.agents/skills/dsh-plugin-development/templates/host-bundle/`](.agents/skills/dsh-plugin-development/templates/host-bundle/) 复制到 `packages/<name>/`，再改包名、patch 行和文案。需要浏览器配置页时，改从 [`templates/dual-face/`](.agents/skills/dsh-plugin-development/templates/dual-face/) 复制。编写或审查插件时加载 [`.agents/skills/dsh-plugin-development/SKILL.md`](.agents/skills/dsh-plugin-development/SKILL.md)。

Copy [`.agents/skills/dsh-plugin-development/templates/host-bundle/`](.agents/skills/dsh-plugin-development/templates/host-bundle/) to `packages/<name>/`, then rename the package, the patch row, and the locale copy. For a browser config page, copy [`templates/dual-face/`](.agents/skills/dsh-plugin-development/templates/dual-face/) instead. Load [`.agents/skills/dsh-plugin-development/SKILL.md`](.agents/skills/dsh-plugin-development/SKILL.md) before writing or reviewing a plugin.

## 图形化配置 / GUI configuration

`@dsh-mod/model-proxy` 的主配置入口是 **设置 → 模型代理**。原来的 **Plugins → `@dsh-mod/model-proxy` → `model-proxy`** 仍然可用；两个入口共用同一份实时表单。升级到带 `dsh.client` 的版本后，要重启 Desktop 或 Host，新的 client manifest 才会加载。

`@dsh-mod/model-proxy` configures itself at **Settings → Model Proxy**. The original **Plugins → `@dsh-mod/model-proxy` → `model-proxy`** entry remains, and both surfaces share one live form. After upgrading to a version that declares `dsh.client`, restart Desktop or the Host so the new client manifest loads.

## 安装到 Profile / Install into a profile

这里的包都在单体仓库里。仓库根没有 `dsh.bundle`，子目录的 `prepare` 依赖根上的 `tsconfig.base.json` 和工具，所以不能直接 `dsh plugin add github:<owner>/dsh-plugins`。可用的方式：

Packages here live in one monorepo. The root has no `dsh.bundle`, and a subdirectory `prepare` depends on the root `tsconfig.base.json` and tools, so `dsh plugin add github:<owner>/dsh-plugins` does not install a plugin. Use one of these:

```sh
dsh plugin --profile <name> add <npm-name>
dsh plugin --profile <name> add /absolute/path/to/<package>-<version>.tgz
dsh plugin --profile <name> add /absolute/path/to/dsh-plugins/packages/<plugin>
```

1. 已发布的 npm 包。
2. `pnpm pack` 或 GitHub Releases 的预构建 `.tgz`。
3. 已经构建过的本地包目录。
4. 自定义 format 1 Plugin Market Index（`@deepseek-ai/dsh-plugin-market-index`），版本源用 npm，才能在 Discover 里一键安装。git 源如果指向本仓库的子目录，`prepare` 同样会失败。

1. A published npm package.
2. A prebuilt `.tgz` from `pnpm pack` or a GitHub Release.
3. A local package directory that has already been built.
4. A custom format-1 Plugin Market Index (`@deepseek-ai/dsh-plugin-market-index`) with an npm version source, for one-click install in Discover. A git source that points at a directory in this monorepo fails in `prepare` for the same reason.

独立仓库才适合 `github:<owner>/<repo>#<sha>`，并且 `prepare` 不能依赖仓库外的文件，profile 里还要有 `allowBuilds`。包必须声明 `dsh.bundle.patch`。没有该字段时，`dsh plugin` 只把它当成普通依赖，不会挂上配置层。细节见 skill 的 `references/testing-and-publishing.md`。

A Git URL fits a standalone repository whose `prepare` script does not read files outside that repository, with `allowBuilds` set in the profile. The package must declare `dsh.bundle.patch`. Without it, `dsh plugin` installs a plain dependency and activates no layer. Details are in `references/testing-and-publishing.md` in the skill.
