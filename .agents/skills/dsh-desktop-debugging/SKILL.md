---
name: dsh-desktop-debugging
description: >-
  Debug DeepSeek Harness Desktop and third-party client plugins on macOS with
  loopback-only Electron CDP. Use this whenever a Desktop plugin has no Settings
  or Configure entry, client.js seems not to load, an installed plugin version
  is unclear, a slot registration is blank, the UI needs real screenshot review,
  or a local client build needs reversible preview verification. Covers
  read-only profile inspection, __DSH_BOOT__, DOM and computed-style checks,
  accessible UI navigation, reversible client-artifact previews, and complete
  debug-process cleanup. Do not use this for ordinary Host unit tests or remote
  Electron targets; use dsh-plugin-development before editing plugin source.
compatibility: macOS DeepSeek Harness Desktop, Node >=24 with fetch and WebSocket, curl
---

# DSH Desktop client debugging

Start read-only. Establish what Desktop actually installed and rendered before changing source or profile files. A package being present on disk does not prove its client module loaded, and a loaded client does not prove the user opened the component-level Configure control.

Load [../dsh-plugin-development/SKILL.md](../dsh-plugin-development/SKILL.md) as soon as the task includes source edits.

## Safety and privacy

- Bind CDP to `127.0.0.1` only. Never expose Electron debugging on a LAN or public interface.
- Keep expressions and output narrow. Proxy URLs, process environments, account data, and configuration layers may contain credentials.
- Use `ps -ax -o pid,comm` when checking the Desktop executable. Broad `ps`, `pgrep -fl`, or environment dumps can print unrelated tokens.
- Desktop exclusively manages the `desktop` profile. The CLI refuses operations such as `dsh --profile desktop --dump-config`; do not work around that boundary with pnpm in the profile.
- Do not click Save during visual verification unless the user wants that configuration changed. Mode clicks stage drafts; restore the original mode or Discard before leaving.
- A copied client artifact is a local preview, not an npm upgrade. Report that distinction and any files left replaced.

## 1. Establish installed facts

Check the application and package versions independently:

```sh
/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' \
  '/Applications/DeepSeek Harness.app/Contents/Info.plist'
node -p "require(process.env.HOME + '/.dsh/profiles/desktop/node_modules/@dsh-mod/model-proxy/package.json').version"
```

For another package, read these files rather than dumping the whole profile:

- `~/.dsh/profiles/desktop/package.json`: dependency version and enabled bundle list.
- `~/.dsh/profiles/desktop/node_modules/<package>/package.json`: installed `dsh.client`, exports, and engines.
- `~/.dsh/profiles/desktop/.plugin-manager/logs/*/pnpm.log`: install result.
- `~/Library/Application Support/@deepseek-ai/dsh-desktop/plugin-operations/operations.jsonl`: enable, remove, and reinstall operations.

Do not infer a failure from a missing row in the user's `cordis.patch.yml`: a bundle's own patch can supply the row without any user override.

## 2. Start loopback CDP

If Desktop is already running normally, quit and relaunch it; Chromium debugging flags do not retrofit an existing process.

The installed display name is normally **DeepSeek Harness**:

```sh
open -a 'DeepSeek Harness' --args --remote-debugging-address=127.0.0.1 --remote-debugging-port=9222
curl --fail --silent http://127.0.0.1:9222/json/list
```

If LaunchServices startup is transient or exits, run the executable directly as a tracked background task to capture its lifecycle:

```sh
'/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' \
  --remote-debugging-address=127.0.0.1 --remote-debugging-port=9222
```

Do not leave that task to be killed by a tool timeout. Clean it up before finishing.

The bundled helper uses only Node built-ins and cannot target a non-loopback host:

```sh
node .agents/skills/dsh-desktop-debugging/scripts/desktop-cdp.mjs targets
node .agents/skills/dsh-desktop-debugging/scripts/desktop-cdp.mjs eval '<expression>'
node .agents/skills/dsh-desktop-debugging/scripts/desktop-cdp.mjs screenshot /tmp/dsh-desktop.png
```

## 3. Separate scanning from materialization

Check the boot entry for the package:

```js
({
  entries: (window.__DSH_BOOT__?.entries || [])
    .filter((entry) => entry.id === '@dsh-mod/model-proxy'),
  moduleLoader: Boolean(window.__ModuleLoader__),
  ready: document.readyState,
})
```

Interpret the result in layers:

| Observation | What it proves | Next step |
|---|---|---|
| No boot entry | The client scan did not expose this package, or it is disabled/incompatible | Recheck the installed manifest, bundle state, and Host restart. |
| Boot entry exists | The Host scanned `dsh.client` and supplied a client URL | Open the actual UI surface and inspect the rendered slot. |
| No matching performance resource | Very little; module loading is lazy and resource timing may stay empty even when the panel works | Do not declare a loading failure from this alone. |
| Panel DOM exists | The client materialized and rendered | Verify computed styles, interaction, and screenshots. |
| Configure control is missing | The surface/key/namespace may be wrong, or the user is on package details rather than its component row | Inspect registrations and the component-level control. |

The Plugins page has two different clicks: **View package** opens details and README; **Configure component** is on the row under **Included components**. A package can be healthy while the user simply has not opened the second control.

## 4. Navigate through semantics, not coordinates

Inspect accessible names first:

```js
Array.from(document.querySelectorAll('button,[role="button"],a'))
  .map((el) => ({
    text: el.innerText,
    aria: el.getAttribute('aria-label'),
    title: el.getAttribute('title'),
  }))
  .filter((item) => JSON.stringify(item).includes('模型代理'))
```

Use exact labels where possible. The following evaluates a short, asynchronous UI sequence without shell sleeps:

```js
(async () => {
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  document.querySelector('button[aria-label="插件"]')?.click()
  await pause(400)
  document.querySelector('button[aria-label="查看 模型代理"]')?.click()
  await pause(400)
  document.querySelector('button[aria-label="配置 模型代理"]')?.click()
  await pause(400)
  return document.querySelector('.mp-panel')?.innerText
})()
```

Settings may leave the Plugins page mounted behind the dialog. Scope selectors to the topmost dialog, or choose the visible navigation match rather than blindly clicking the first package title:

```js
const root = document.querySelector('[role="dialog"]') || document
const button = Array.from(root.querySelectorAll('button'))
  .filter((el) => el.innerText === '模型代理' && el.getClientRects().length > 0)
  .at(-1)
button?.click()
```

## 5. Review the actual pixels and styles

Take a screenshot and read it. DOM text alone misses invisible buttons, overflow, clipping, contrast, and awkward spacing.

Useful checks:

```js
(() => {
  const panel = document.querySelector('.mp-panel')
  const save = document.querySelector('[data-action="save"]')
  const style = save ? getComputedStyle(save) : null
  return {
    panelText: panel?.innerText,
    horizontalOverflow: panel ? panel.scrollWidth > panel.clientWidth : undefined,
    saveRect: save?.getBoundingClientRect().toJSON(),
    saveColor: style?.color,
    saveBackground: style?.backgroundColor,
    saveOpacity: style?.opacity,
  }
})()
```

Read custom properties on the **actual element**, not only `:root`; the host may define button tokens closer to the control. A host `button:disabled` rule can outrank a plugin's single-class color declaration even when the plugin stylesheet looks correct.

For manual mode, verify the primary URL, per-scheme disclosure, bypass list, effective redacted endpoints, validation, and footer. Return to the original mode without saving. Check both Settings and the retained Plugins entry when they share a controller.

## 6. Make a reversible client-only preview

Use this only after the normal package checks and a successful workspace build. Prefer an actual packed-package install for release acceptance.

```sh
pnpm --filter @dsh-mod/model-proxy run build
backup_dir="$(mktemp -d)"
cp "$HOME/.dsh/profiles/desktop/node_modules/@dsh-mod/model-proxy/lib/client.js" "$backup_dir/client.js"
cp "$HOME/.dsh/profiles/desktop/node_modules/@dsh-mod/model-proxy/lib/client.js.map" "$backup_dir/client.js.map"
```

Read the target first, then copy only the built `client.js` and map into the matching installed package. Reload the renderer or restart Desktop so the module factory runs again. Desktop serves `/plugins/` as `no-store`, but an already-materialized module does not replace itself.

This preview deliberately leaves the installed package manifest and declared dependency version unchanged. Restore the backups on failure, and state clearly when a preview remains installed.

## 7. Clean up

Gracefully quit the diagnostic instance, let any direct-launch background task finish, then reopen Desktop normally:

```sh
osascript -e 'tell application "DeepSeek Harness" to quit'
open -a 'DeepSeek Harness'
ps -ax -o pid,comm | grep '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness'
```

Verify the debugging endpoint is gone:

```sh
curl --connect-timeout 1 --fail --silent http://127.0.0.1:9222/json/list
```

A refused connection is the expected result after a normal restart. Finish with a factual report: installed version, boot/render findings, source changes, preview files left in place, test results, whether Desktop is running normally, and anything not yet published.
