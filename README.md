# Codex Firefox Bridge

Codex Firefox Bridge is a Firefox extension plus a local native-messaging bridge that lets Codex inspect browser context, control pages, and run guided browser workflows on your machine.

[Install the Firefox add-on on AMO](https://addons.mozilla.org/en-US/firefox/addon/codex-browser-bridge/)

## What is included

- A Firefox WebExtension with popup controls, active-tab snapshotting, permission gating, and global Hands-off mode.
- A local native bridge that connects the extension to Codex on the same machine.
- macOS and Windows installer flows for registering the native host with Firefox-compatible browsers.
- Packaging scripts for AMO upload, local bridge distribution, and source export.

This public repository intentionally includes the product source and packaging flow only. Internal QA evidence, backlog notes, temporary artifacts, and private development leftovers are not part of the repo.

## How it works

The extension runs inside Firefox and exposes browser-side capabilities such as:

- active-tab reading
- tab and window observation
- page interaction primitives
- downloads, bookmarks, history, and top sites context
- global Hands-off browser control mode

When a feature requires privileged local coordination, the extension talks to a native host over Firefox `nativeMessaging`. On macOS, that host exposes Waterfox through Codex's private local browser socket. Auth and file handoff continue through the Codex app server on the same machine.

At a high level:

1. The Firefox extension is installed from Mozilla Add-ons.
2. The local native bridge is installed on the same machine.
3. Codex connects through the native bridge.
4. Browser actions are gated by extension-side permission and risk checks before execution.

## Install

### Recommended install

1. Install the Firefox add-on from AMO:
   [https://addons.mozilla.org/en-US/firefox/addon/codex-browser-bridge/](https://addons.mozilla.org/en-US/firefox/addon/codex-browser-bridge/)
2. Clone this repository.
3. Install dependencies:

```shell
npm install
```

4. Build the local bridge and installer:

```shell
npm run build
```

5. Register the Firefox native host:

```shell
node dist/installer/cli.js --gecko-id=codex-firefox@example.local
```

On macOS, this writes the executable bridge under the current user's Application Support directory and the manifest under Mozilla's standard per-user native-messaging directory. Firefox-derived browsers such as Waterfox use that directory. Quit and reopen the browser after the first install.

The current signed Waterfox add-on supports Codex discovery, session naming, tab inventory, tab creation/finalization, and permission-gated user tab/history context. The bridge deliberately does not advertise raw-debug-dependent page navigation, screenshots, or Playwright control; those require a future signed add-on release with a Waterfox remote-debug adapter.

On Windows, the installer writes the native-messaging registration under the current user by default.

## Development build

To build the extension locally:

```powershell
npm install
npm.cmd run build:extension
```

To run it in a temporary Firefox profile with `web-ext`:

```powershell
$env:CFI_FIREFOX_BIN='C:\Program Files\Mozilla Firefox\firefox.exe'
npm.cmd run run:firefox
```

To generate packaging artifacts:

```powershell
npm.cmd run package:firefox
```

Artifacts are written to `output/firefox-release/`.

## Repository layout

- `src/extension` and `src/firefox-extension`: extension manifest, popup, background, and runtime browser logic
- `src/browser-actions`, `src/browser-control`, `src/context-surfaces`: command routing and context collection
- `src/permission-gate`: permission and confirmation policy
- `src/session-grouping`: grouped browser-session behavior
- `src/native-host`, `src/bridge`, `src/browser-backend`, `src/app-server-bridge`: local bridge runtime
- `src/installer`: Firefox native-host installation for macOS and Windows
- `scripts`: packaging and local run helpers

## Security model

- The extension uses explicit permission and confirmation gates for sensitive actions.
- Private, internal, legal, financial, government, and similar sensitive surfaces require additional checks.
- Browser credentials remain under Firefox control; the bridge does not bundle remote hosted code.
- Diagnostic output is designed to redact obvious secrets before emitting logs.

## License

Released under the [MIT License](LICENSE).
