# Model calls and outbound proxy

## Call path

```text
agent loop / auxiliary producer
  → ctx.llm.prepareCall(...) / ctx.llm.stream(options)
    → LlmRuntime.stream → waterfall 'llm/stream'
      → adapter.stream(options)
        → fetch or the pi-ai stack on globalThis.fetch
```

The DeepSeek adapter calls `fetch` with no `dispatcher`, so the request uses undici's global dispatcher. pi-ai reaches `globalThis.fetch` the same way. Streaming SSE is parsed from `response.body` after the tunnel is up.

## Hooks a plugin can use

| Hook | What it can change |
|---|---|
| `llm/stream` waterfall `(options, next) => AsyncIterable<StreamChunk>` | Observe or wrap chunks, short-circuit, or route one mutable one-shot request. Loop-built requests are deep-frozen. No fetch or dispatcher argument. |
| `ctx.llm.registerAdapter(providers, adapter)` | Replace or add a provider. That adapter owns its own transport. It does not proxy other providers. `LlmAdapter` requires `stream(options): AsyncIterable<StreamChunk>`. |
| `llm-pi-ai/request-headers` synchronous waterfall `(request, headers, next) => Headers` | Headers for pi-ai inference only. |
| `ctx.deepseekLlmApiExtensions.registerHeader(name, provider)` | One `x-deepseek-harness-*` header on official DeepSeek requests. |
| `ctx.deepseekLlmApiExtensions.register(field, provider)` | One validated top-level JSON field on official DeepSeek requests. |

There is no per-request `fetch`, undici `Dispatcher`, `Agent`, or proxy hook. The supported process-wide control is the global dispatcher installed by `@deepseek-ai/dsh-http-proxy`.

The CLI installs that policy in `runProfile` before any plugin mounts, from the launch environment (`http_proxy`, `https_proxy`, `all_proxy`, `no_proxy`, plus `$DSH_HOME/.env`). A plugin that calls `installProxyFromEnvironment` again layers a new policy on top. Its disposer restores the previous dispatcher, policy, and environment. Register that disposer with `ctx.effect`, or return it from async `apply`. `close()` lets in-flight requests finish. The last installer wins. Disposal restores the immediately previous layer, which may be another plugin.

## `@deepseek-ai/dsh-http-proxy`

Declare `EnvLookup` structurally. The package root does not export it. It exports `installProxyFromEnvironment`, `createRouteDispatcher`, `proxyRouteFor`, `proxyEnvironmentForChild`, `clearedProxyEnv`, `DispatcherOptions`, and `ProxyRoute`.

```ts
interface EnvLookup {
  get(name: string): { readonly value: string } | undefined
}

interface DispatcherOptions {
  /** Unset keeps undici's default. `false` pins HTTP/1.1. */
  readonly allowH2?: boolean
}

type ProxyRoute =
  | { readonly proxied: true; readonly proxy: string; readonly dispatcher: Dispatcher }
  | { readonly proxied: false }

function installProxyFromEnvironment(
  env: EnvLookup,
  report: (message: string) => void,
  options?: DispatcherOptions,
): Promise<() => Promise<void>>

function createRouteDispatcher(env: EnvLookup, options?: DispatcherOptions): Promise<Dispatcher>
function proxyRouteFor(url: URL): ProxyRoute
function proxyEnvironmentForChild(): Readonly<Record<string, string | undefined>>
function clearedProxyEnv(): Record<string, undefined>
```

`installProxyFromEnvironment` resolves one policy, calls `undici.setGlobalDispatcher`, publishes the resolved policy into `process.env`, and returns a disposer that restores both and closes the agent. An `EnvLookup` that returns nothing installs a direct agent when a previous policy exists. `allowH2: false` avoids undici's idle h2 `UND_ERR_INFO` event for callers that cannot tolerate it.

Resolution, inside the package (not something a plugin reimplements):

- Names: `http_proxy` / `HTTP_PROXY`, `https_proxy` / `HTTPS_PROXY`, `all_proxy` / `ALL_PROXY`, `no_proxy` / `NO_PROXY`. Lowercase is preferred. Blank means unset.
- Precedence per scheme: that scheme's variable, then `ALL_PROXY`, then (HTTPS only) the HTTP proxy. A rejected value for a scheme stays direct and does not fall through.
- Accepted proxy URLs are `http:` and `https:` only. SOCKS and malformed URLs are reported and that scheme stays direct.
- Loopback is always direct: `localhost`, `127.0.0.0/8`, `::1`, `0.0.0.0`, and IPv4-mapped spellings.
- `NO_PROXY`: host and subdomains, a leading `.` or `*.`, an optional port, and `*`. CIDR is not matched.

`proxyEnvironmentForChild()` is what `dsh-subprocess` merges into child environments. It sets `NODE_USE_ENV_PROXY=1` unless a value it would pass was refused (a SOCKS URL would make Node exit). `clearedProxyEnv()` removes the eight proxy names. `proxyRouteFor` is the matcher for the current global policy.

`@deepseek-ai/dsh-launch-environment` exports `launchEnvironmentOf(ctx)`. It returns the launcher's immutable snapshot, or `process.env` when no launcher booted the tree. The snapshot includes exported variables and `$DSH_HOME/.env`. A project `.env` cannot set proxy names; the launcher refuses to start rather than let a cloned repo choose the route. Pass that snapshot as the `EnvLookup` when a plugin should reproduce the host policy:

```ts
import { installProxyFromEnvironment } from '@deepseek-ai/dsh-http-proxy'
import { launchEnvironmentOf } from '@deepseek-ai/dsh-launch-environment'

const dispose = await installProxyFromEnvironment(
  launchEnvironmentOf(ctx),
  (message) => { ctx.logger.warn(message) },
)
```

The package does not read OS proxy settings. DSH documents that it does not. A plugin that wants OS settings builds one `EnvLookup` itself (macOS `scutil --proxy` on the primary service only, Windows `HKCU\...\Internet Settings`, GNOME `gsettings`) and passes that lookup in. `scutil --proxy` can miss a proxy configured on another network service. OS bypass lists contain CIDR entries this matcher ignores. SOCKS-only and PAC configurations stay direct, with a diagnostic.

## Caveats

| Limit | What actually happens |
|---|---|
| Scope | The global dispatcher covers every `fetch` and every SDK on `globalThis.fetch`: model calls, web search, `web_fetch`, MCP over HTTP, plugin-market reads. It is not model-only. |
| Loopback | Always direct, including the Web UI and local test servers. |
| Schemes | HTTP and HTTPS proxies only. No SOCKS, no PAC. |
| Bypass | No CIDR matching in `NO_PROXY`. |
| TLS intercept | `NODE_EXTRA_CA_CERTS` must be set before process start. The package does not set it. |
| Telemetry | OTLP uses `node:http` and stays direct. |
| Workers | A worker has its own dispatcher. Workflow workers and the Node PTC runtime receive no proxy URL. |
| Child processes | Node children honor the policy on Node 22.21+ / 24+ via `NODE_USE_ENV_PROXY`. A direct policy makes `proxyEnvironmentForChild()` return `{}`; `curl` and `git` can still use a proxy inherited from the parent environment. |
| Liveshare | Builds its own dispatcher with `createRouteDispatcher` from the launch environment. A plugin's manual lookup does not reach it. WebSocket libraries do not use the fetch dispatcher. |
| Subagent CLIs | `claude-code` and `codex` subagents are external processes with their own proxy settings. |
| Custom adapters | An adapter that uses `node:http` or `https` directly bypasses the global dispatcher. |
| Secrets | A proxy URL with `user:password` is stored in the patch and copied to `process.env`. |
| Multiple plugins | Installs stack. Dispose restores the previous layer only. |

## Package name

The plugin that installs this policy in this repo is `@dsh-mod/model-proxy`. Quote that name in `cordis.patch.yml` (`name: '@dsh-mod/model-proxy'`). `"publishConfig": { "access": "public" }` makes the scoped package public. `.github/workflows/publish.yml` publishes it with the `NPM_TOKEN` secret passed only as `NODE_AUTH_TOKEN`. Never print the token. Manifest and workflow details are in `plugin-manifest.md` and `testing-and-publishing.md`.
