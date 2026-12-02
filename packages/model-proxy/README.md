# @dsh-mod/model-proxy

为 DeepSeek Harness（`dsh >= 0.2.2-rc.5`）安装可热更新的出站 HTTP 代理。三种模式：`none`（直连）、`manual`（只使用配置里的 URL）、`system`（先用启动环境变量，没有再读操作系统代理）。

Installs a hot-reloadable outbound HTTP proxy for DeepSeek Harness (`dsh >= 0.2.2-rc.5`). Three modes: `none` (direct), `manual` (configured URLs only), and `system` (launch environment first, then the operating-system proxy).

## 安装 / Install

本包在 `dsh-plugins` 单体仓库里。仓库根没有 `dsh.bundle`，子目录的 `prepare` 又依赖仓库根的 `tsconfig.base.json` 和只装在根上的工具，所以 `github:<owner>/dsh-plugins` 以及带 `path: packages/model-proxy` 的 git 源都不能直接安装。可用下面四种方式：

This package lives in the `dsh-plugins` monorepo. The repository root has no `dsh.bundle`, and this package's `prepare` depends on the root `tsconfig.base.json` and tools installed only at the workspace root. `github:<owner>/dsh-plugins` and a git source with `path: packages/model-proxy` do not install it. Use one of these:

```sh
dsh plugin --profile <name> add @dsh-mod/model-proxy
dsh plugin --profile <name> add /absolute/path/to/dsh-mod-model-proxy-0.3.0.tgz
dsh plugin --profile <name> add /absolute/path/to/dsh-plugins/packages/model-proxy
```

1. 已发布的 npm 包：`@dsh-mod/model-proxy`。
2. `pnpm pack` 或 GitHub Releases 产出的预构建 `.tgz`。tarball 里已经有 `lib/`，不需要 `allowBuilds`。
3. 已经执行过构建的本地目录。链接安装不会按 `files` 过滤。
4. 自定义 Plugin Market Index（format 1，`@deepseek-ai/dsh-plugin-market-index`），在 DSH Discover 里一键安装。版本源用 npm（`@dsh-mod/model-proxy@<version>`）。不要把本仓库写成 git 源；tarball URL 也不能当作 git 源。

1. The published npm package `@dsh-mod/model-proxy`.
2. A prebuilt `.tgz` from `pnpm pack` or a GitHub Release. The tarball already contains `lib/` and needs no `allowBuilds` entry.
3. A local directory that has already been built. A linked install is not filtered by `files`.
4. A custom format-1 Plugin Market Index (`@deepseek-ai/dsh-plugin-market-index`) for one-click install in Discover. The version source is npm (`@dsh-mod/model-proxy@<version>`). Do not list this monorepo as a git source. A tarball URL is rejected as a git source.

只有把本包做成独立仓库，并且 `prepare` 不读取仓库外的文件时，才可以用 `github:<owner>/<repo>#<sha>`，同时在 profile 的 `pnpm-workspace.yaml` 里为该包打开 `allowBuilds`。包必须声明 `dsh.bundle.patch`，否则 `dsh plugin` 不会挂上配置层。

A Git URL works only for a standalone repository whose `prepare` script does not read files outside that repository. Pin the commit and set `allowBuilds` for the package. The package must declare `dsh.bundle.patch`; without that field, `dsh plugin` installs a dependency and activates no layer.

默认补丁插入一行，模式为 `system`：

The bundle patch inserts one row, defaulting to `system`:

```yaml
- insert:
    - id: model-proxy
      name: '@dsh-mod/model-proxy'
      config:
        mode: system
```

补丁会整段替换该行的 `config`，不会深度合并。要改默认值时，把仍需要的键都写上。

A later patch replaces that row's whole `config`. It does not deep-merge. Restate every key you still want.

## 配置 / Configuration

所有字段都是 `.volatile()`，改完不必重挂插件。非法的手动地址在启动时会让插件进入 `FAILED`；运行中的错误编辑会保留上一份可用策略，并记在 `/proxy status` 的 `lastError`。

Every field is `.volatile()`, so an edit does not remount the plugin. An invalid manual config fails startup (`FAILED`). A bad live edit keeps the previous working policy and records `lastError` for `/proxy status`.

### none（直连 / direct）

```yaml
- id: model-proxy
  config:
    mode: none
```

忽略 shell、启动环境和操作系统代理，安装直连 dispatcher。已填写的手动地址可以留着，切回 `none` 或 `system` 时不会因为它们校验失败。

Ignores the shell, the launch environment, and the OS proxy, and installs a direct dispatcher. Stale manual URLs may stay in the file; `none` and `system` do not fail validation because of them.

### manual（手动 / configured URLs）

```yaml
- id: model-proxy
  config:
    mode: manual
    proxyUrl: http://127.0.0.1:7890
    noProxy: localhost,example.com
    allowH2: false
```

也可以按协议分开写。`httpProxy` / `httpsProxy` 优先于 `proxyUrl`。`allProxy` 只在某个协议没有自己的 URL 时作为后备。至少要有一个非空的 `proxyUrl`、`httpProxy`、`httpsProxy` 或 `allProxy`。

Or set each scheme. `httpProxy` / `httpsProxy` override `proxyUrl`. `allProxy` is only the fallback for a scheme with no URL of its own. At least one of `proxyUrl`, `httpProxy`, `httpsProxy`, or `allProxy` must be non-empty.

```yaml
- id: model-proxy
  config:
    mode: manual
    httpProxy: http://proxy.example:8080
    httpsProxy: https://proxy.example:8443
    allProxy: http://proxy.example:8080
    noProxy: .example.com,10.1.2.3
```

只接受 `http:` 和 `https:`，且主机名不能为空。`socks://`、`socks5://`、`pac:` 和无法解析的地址会直接失败，不会静默改走直连。

Only `http:` and `https:` URLs with a hostname are accepted. `socks://`, `socks5://`, `pac:`, and malformed URLs fail loudly. They are not silently treated as direct.

### system（系统 / launch env, then OS）

```yaml
- id: model-proxy
  config:
    mode: system
```

1. 启动环境（`launchEnvironmentOf`：进程环境与 `$DSH_HOME/.env`）里只要有任意非空的 `http_proxy`、`HTTP_PROXY`、`https_proxy`、`HTTPS_PROXY`、`all_proxy`、`ALL_PROXY`，就原样使用这份环境。因此启动环境里的 `ALL_PROXY` 不会被操作系统的 `http_proxy` 抢先。
2. 否则尽力读取操作系统代理（失败、超时都不会抛出）：
   - macOS：`scutil --proxy`（当前主网络服务）
   - Windows：`HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings`（`reg query`，用户 WinINET 设置，不是 `netsh winhttp`）。`ProxyOverride` 里的 `<local>` 表示没有点号的内网主机名，不会被当成 `localhost` / `127.0.0.1` / `::1` 写进 `no_proxy`。`@deepseek-ai/dsh-http-proxy` 不支持这种绕过；回环地址仍然自动直连，状态里会有警告。
   - Linux：GNOME `gsettings`（`org.gnome.system.proxy`）。没有 `gsettings` 时直连。
3. 操作系统给出了 HTTP/HTTPS 代理时，把它的 bypass 列表和启动环境里的 `no_proxy` / `NO_PROXY` 合并。都没有则直连。

1. If the launch environment (`launchEnvironmentOf`: process environment and `$DSH_HOME/.env`) has any non-blank `http_proxy`, `HTTP_PROXY`, `https_proxy`, `HTTPS_PROXY`, `all_proxy`, or `ALL_PROXY`, that snapshot is used as-is. Launch-env `ALL_PROXY` is therefore not replaced by an OS `http_proxy`.
2. Otherwise the plugin tries the OS proxy and does not throw on failure or timeout:
   - macOS: `scutil --proxy` (the primary network service)
   - Windows: `HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings` via `reg query` (per-user WinINET, not `netsh winhttp`). `<local>` in `ProxyOverride` means dotless intranet hostnames. It is not written into `no_proxy` as `localhost`, `127.0.0.1`, or `::1`. `@deepseek-ai/dsh-http-proxy` does not support that bypass. Loopback stays direct automatically, and status shows a warning.
   - Linux: GNOME `gsettings` for `org.gnome.system.proxy`. If `gsettings` is missing, the connection is direct.
3. When the OS provides an HTTP or HTTPS proxy, its bypass list is merged with launch-env `no_proxy` / `NO_PROXY`. Otherwise the connection is direct.

`allowH2: false` 把这条 dispatcher 固定为 HTTP/1.1。留空则沿用 undici 的默认（允许 HTTP/2）。

`allowH2: false` pins this dispatcher to HTTP/1.1. Leave it unset to keep undici's default, which allows HTTP/2.

## 图形化配置 / GUI configuration

Desktop 和 Web 可以在 **设置 → 模型代理** 编辑上面这 7 个 volatile 字段。原来的 **Plugins → `@dsh-mod/model-proxy` → `model-proxy`** 配置入口也保留，两个入口共用同一份实时表单。

Open **Settings → Model Proxy** on Desktop or Web to edit the seven volatile fields above. The original **Plugins → `@dsh-mod/model-proxy` → `model-proxy`** entry remains, and both surfaces share the same live form.

升级到声明了 `dsh.client` 的版本之后，要重启 Desktop 或 Host，新的 client manifest 才会被加载。只重新构建、不重启已经在跑的 Desktop，面板不会出现。

After upgrading to a build that declares `dsh.client`, restart Desktop or the Host so the new client manifest loads. Rebuilding without restarting a Desktop process that is already running does not show the panel.

面板写入的是同一份 volatile 配置。保存后会立刻重新安装代理，不必重挂插件。手动模式在保存前检查地址：只接受 `http://` 和 `https://`，至少要有一个端点。`none` 和 `system` 不会因为文件里残留的旧地址而无法切换。当前真正生效的来源仍以 `/proxy status` 为准。

The panel writes the same volatile config. A save reinstalls the proxy immediately and does not remount the plugin. Manual mode checks URLs before saving: only `http://` and `https://` are accepted, and at least one endpoint is required. `none` and `system` can still be selected when stale manual URLs remain in the file. `/proxy status` remains the report of which source is actually installed.

## /proxy

`dsh-base` 提供 `commands` 和 `config-editor` 时会注册 `/proxy`。`sdk-minimal` 没有这些服务，插件仍然加载，只是没有这条命令。

`/proxy` is registered when `dsh-base` provides `commands` and `config-editor`. On `sdk-minimal` those services are absent; the plugin still loads, without the command.

```text
/proxy
/proxy status
/proxy none
/proxy off
/proxy direct
/proxy system
/proxy manual http://127.0.0.1:7890
/proxy manual http://127.0.0.1:7890 --no-proxy localhost,example.com
/proxy manual
/proxy help
```

`status` 显示配置模式、当前生效来源、已打码的 HTTP/HTTPS/ALL 地址、`noProxy`、`allowH2`、警告和 `lastError`。用户名和密码会变成 `http://***@host:port`，不会原文出现。

`status` shows the configured mode, the active source, redacted HTTP/HTTPS/ALL URLs, `noProxy`, `allowH2`, warnings, and `lastError`. Credentials are shown as `http://***@host:port`.

不带 URL 的 `/proxy manual` 只有在已经保存了合法地址时才会切到手动模式。

`/proxy manual` without a URL switches to manual mode only when a valid URL is already saved.

## 范围与限制 / Scope & Limitations

这条插件替换的是进程级 undici dispatcher，不是“只代理模型调用”的钩子。宿主没有按请求提供 fetch 或 dispatcher 的扩展点。

This plugin replaces the process-wide undici dispatcher. It is not a model-only hook. The host exposes no per-request fetch or dispatcher extension.

| 限制 / Limit | 实际行为 / What happens |
|---|---|
| 作用范围 / Scope | 所有走全局 `fetch` 的流量都会经过它：模型调用、网页搜索、`web_fetch`、HTTP MCP、插件市场读取。不只是模型。Every global `fetch` is covered: model calls, web search, `web_fetch`, MCP over HTTP, and plugin-market reads. Not model calls alone. |
| 回环 / Loopback | `localhost`、`127.0.0.0/8`、`::1` 永远直连，包括 Web UI 和本机测试服务。Loopback is always direct, including the Web UI and local test servers. |
| 协议 / Schemes | 只有 HTTP 和 HTTPS 代理。SOCKS 与 PAC 不支持。手动模式会失败；系统模式会警告并让该方案直连。HTTP and HTTPS proxies only. No SOCKS and no PAC. Manual mode fails; system mode warns and leaves that route direct. |
| Bypass | `no_proxy` 支持主机、子域、前导 `.` / `*.`、可选端口和 `*`。不匹配 CIDR。操作系统列表里的 `10.0.0.0/8` 这类条目会被忽略，并在状态里警告。Windows `<local>`（无点号的内网主机名）也不会写进 `no_proxy`，只给出警告；回环仍然自动直连。Host, subdomain, a leading `.` or `*.`, an optional port, and `*` work. CIDR does not. OS entries such as `10.0.0.0/8` are ignored, with a warning. Windows `<local>` (dotless intranet hostnames) is not copied into `no_proxy`; status warns, and loopback stays direct. |
| macOS 发现 / macOS discovery | `scutil --proxy` 只报告主网络服务，可能漏掉写在另一块网卡上的代理。`scutil --proxy` reports the primary service only and can miss a proxy set on another interface. |
| Linux | 只读 GNOME `gsettings`。KDE、无桌面环境靠环境变量。只实现了 GNOME `gsettings`。KDE and headless hosts rely on the environment. |
| GNOME 账号 / GNOME auth | 不读取 `authentication-user` / `authentication-password`。需要账号时用手动 URL。Those GNOME keys are not read. Put credentials in a manual URL when you need them. |
| TLS 拦截 / TLS intercept | `NODE_EXTRA_CA_CERTS` 必须在进程启动前设置。本插件不会设置它。`NODE_EXTRA_CA_CERTS` must be set before process start. This plugin does not set it. |
| 遥测 / Telemetry | OTLP 使用 `node:http`，不经过这条 dispatcher，保持直连。OTLP uses `node:http`, ignores this dispatcher, and stays direct. |
| Worker | workflow worker 和 Node PTC 运行时有自己的 dispatcher，并且故意拿不到可能带密码的代理 URL。Workflow workers and the Node PTC runtime have their own dispatcher and are not given a proxy URL, because it may contain credentials. |
| 子进程 / Child processes | Node 22.21+ / 24+ 的子进程通过 `NODE_USE_ENV_PROXY` 遵守已解析的策略。`none` 时 `proxyEnvironmentForChild()` 返回空对象，子进程里的 `curl` 和 `git` 仍可能使用从父进程继承的代理变量。Node 22.21+ / 24+ children follow the resolved policy via `NODE_USE_ENV_PROXY`. In `none` mode, `proxyEnvironmentForChild()` returns `{}`; `curl` and `git` can still use a proxy inherited from the parent environment. |
| 手动模式与子进程 / Manual mode and children | 安装时会把解析结果写入 `process.env`。用户本来就导出过代理变量时，子进程拿回的是用户原来的值，不是插件解析后的值。Install publishes the resolved policy into `process.env`. If the user had already exported proxy names, children receive those original values rather than the plugin's resolved ones. |
| 密钥 / Secrets | 带 `user:password` 的 URL 会明文写在 profile 补丁里，并被复制到 `process.env`。日志和 `/proxy status` 会打码，但环境变量和配置文件不会。A URL with `user:password` is stored in the profile patch and copied into `process.env`. Logs and `/proxy status` redact it; the file and the environment do not. |
| Liveshare / WebSocket | Liveshare 用启动环境自己建 dispatcher。手动模式到不了它。WebSocket 库也不走 fetch dispatcher。Liveshare builds its own dispatcher from the launch environment. Manual mode does not reach it. WebSocket libraries do not use the fetch dispatcher. |
| 外部子代理 / External subagents | `claude-code` 和 `codex` 是外部进程，用它们自己的代理设置。`claude-code` and `codex` subagents are external processes with their own proxy settings. |
| 自定义适配器 / Custom adapters | 直接使用 `node:http` 或 `https` 的适配器会绕过全局 dispatcher。An adapter that uses `node:http` or `https` directly bypasses the global dispatcher. |
| 多层安装 / Stacked installs | 每次安装叠在上一层之上，卸载只恢复紧挨着的前一层。本插件在换策略前会先卸掉自己的上一层，避免 agent 泄漏，并在卸载后回到宿主启动时的 dispatcher。Installs stack, and disposal restores only the previous layer. This plugin disposes its own previous layer before installing the next policy, then restores the launcher's dispatcher on unload. |
| 其它平台 / Other platforms | 除 macOS、Windows、GNOME 以外的系统代理发现会警告后直连。OS discovery other than macOS, Windows, and GNOME warns and connects directly. |

## 开发 / Development

```sh
pnpm install
pnpm --filter @dsh-mod/model-proxy run build
pnpm --filter @dsh-mod/model-proxy run typecheck
pnpm --filter @dsh-mod/model-proxy run test
```

`@deepseek-ai/cordis`、`@deepseek-ai/dsh-http-proxy`、`@deepseek-ai/dsh-launch-environment` 是 peer，构建不会把 `@deepseek-ai/*` 打进 `lib/index.js`。`devDependencies` 固定在 `0.2.2-rc.5` / Cordis `4.1.0`，不要使用已经过期的 npm `latest`。

`@deepseek-ai/cordis`, `@deepseek-ai/dsh-http-proxy`, and `@deepseek-ai/dsh-launch-environment` are peers. The build does not inline `@deepseek-ai/*` into `lib/index.js`. `devDependencies` are pinned to `0.2.2-rc.5` / Cordis `4.1.0`. Do not use the stale npm `latest` tag.
