# OpenWhispr integration

Wires the question engine and panel into an OpenWhispr checkout. The patch was checked against upstream commit in [`UPSTREAM_COMMIT`](UPSTREAM_COMMIT).

## What it adds

- `src/questionPrompter/tap.js`: a small event bus. The patch emits OpenWhispr's live meeting segments and speaker names onto it.
- `src/questionPrompter/main.js`: starts the engine, the encrypted store, the floating panel window, global hotkeys and IPC.
- `src/questionPrompter/preload.js` and `renderer/`: the panel and brief windows.
- `src/components/settings/QuestionPrompterSettings.tsx`: a section in OpenWhispr's settings page.
- `openwhispr-touchpoints.patch`: small changes to `ipcHandlers.js`, `main.js`, `preload.js` and `SettingsPage.tsx`.

## Build the fork

OpenWhispr needs **Node 24 or later** (it ships an `.nvmrc`). Check with `node -v`. To switch:

```bash
nvm install 24 && nvm use 24          # with nvm; `nvm use` inside the checkout reads .nvmrc
# or: brew install node@24 && brew link --overwrite --force node@24
```

Build Just-the-BA with the same Node version, so both use the same `node_modules` ABI.

```bash
git clone https://github.com/OpenWhispr/openwhispr.git
cd openwhispr
git checkout $(cat ../Just-the-BA/integration/openwhispr/UPSTREAM_COMMIT)   # or a newer commit, then fix any patch conflicts

QP=../Just-the-BA/integration/openwhispr
# OpenWhispr's own install first. Its postinstall applies its patches and rebuilds native
# modules (better-sqlite3 and others) for Electron. Newer npm blocks dependency install
# scripts until approved, so approve them, then run a bare install:
npm install-scripts approve better-sqlite3 onnxruntime-node ffmpeg-static esbuild fsevents electron-winstaller
npm install
npx electron-builder install-app-deps   # rebuild native modules for Electron (fixes NODE_MODULE_VERSION errors)

git apply "$QP/openwhispr-touchpoints.patch"
cp -R "$QP/src/questionPrompter" src/
cp "$QP/src/components/settings/QuestionPrompterSettings.tsx" src/components/settings/

# Engine (build it in Just-the-BA first with `npm run build`) and the Anthropic SDK:
npm install ../Just-the-BA/packages/engine @anthropic-ai/sdk

# Panel renderer:
(cd ../Just-the-BA && npm run build -w @just-the-ba/panel)
npx vite build --config src/questionPrompter/renderer/vite.config.ts   # finds Just-the-BA via the installed engine link; else set JTBA_DIR=/path/to/Just-the-BA

npm run dev
```

Then in the app: **Settings → Question prompter**. Save an Anthropic API key (stored in the Keychain). Without a key, the prompter uses its offline rules.

## Using it

A session starts on the first finished meeting segment, or with **⌃⌥S**. ⌃⌥S again ends it and writes the brief to `~/Documents/Question Prompter`.

| Hotkey | Action |
|---|---|
| ⌃⌥N | Next question |
| ⌃⌥D | Dismiss |
| ⌃⌥G | Dig deeper on the current topic |
| ⌃⌥P | Pin (ask before you leave) |
| ⌃⌥M | Mark this moment |
| ⌃⌥Space | Pause or resume |

Turn on **Record live transcript events** in settings to save sessions as JSONL that the replay harness can read.

## Test

```bash
npm run build                                   # in Just-the-BA
node integration/openwhispr/test/smoke.cjs     # mocked Electron
```

The smoke test does not run real Electron, audio capture or macOS. Those need a Mac.
