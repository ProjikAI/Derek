# Just the BA — Live Meeting Question Prompter

During a discovery call, shows **one** well-timed question to ask next. After the call, writes a discovery brief and a follow-up email.

It is built as a fork of [OpenWhispr](https://github.com/OpenWhispr/openwhispr) (MIT). This repo holds the parts that are ours:

| Path | What it is |
|---|---|
| `packages/engine` | The question engine: discovery map, fast loop (extract facts and gap signals), slow loop (draft questions), code gate, brief writer, storage, and the replay harness. No Electron. |
| `packages/panel` | The React ask-next panel (question, coverage chips, transcript) and the brief view, plus a browser demo. |
| `integration/openwhispr` | The files and patch that wire the engine and panel into an OpenWhispr checkout. |
| `fixtures/transcripts` | Fictional meetings for replay and the demo. |

## Quick start

Needs Node 20 or later.

```bash
npm install
npm test          # engine and panel tests
npm run typecheck
npm run build
npm run demo      # plays a fixture through the engine in the browser panel
```

## Replay harness (phase 0)

Replay a transcript through the engine, then rate every question shown.

```bash
# Offline rules, no network, instant:
npm run replay -- run fixtures/transcripts/ai-onboarding.txt --template ai-delivery

# Claude models, paced at 4x real time:
npm run replay -- run fixtures/transcripts/fractional-cto.txt --models claude --template fractional-cto --realtime --speed 4

# Rate the shown questions (useful / obvious / wrong / late), then report:
npm run replay -- rate .replay/<run>.json
npm run replay -- report .replay/*.json
```

Inputs: plain `Name: text` lines, Zoom or Teams `.vtt`, or JSON/JSONL (including segment recordings from the app). Use `--me "<name>"` if the tool guesses the wrong speaker, `--in-person` for one shared mic, `--prep <file>` for a prep pack and `--brief` to write the brief.

The exit bar from the spec is **more than 50% useful and no more than 10% wrong**. `report` says whether the rated runs pass.

### Credentials for `--models claude`

```bash
ant auth login    # or set ANTHROPIC_API_KEY
```

Without credentials, `--models claude` stops with a clear message. Use `--models heuristic` to run offline.

Default models: fast loop `claude-haiku-5-5`, questions `claude-sonnet-5-5`, brief `claude-opus-5-5`. Override them with `--fast-model`, `--slow-model` and `--brief-model`.

## How the engine decides

- **Fast loop**, on every turn they finish: updates the discovery map (10 dimensions, each with slots) and flags gap signals (vague, contradiction, unquantified, assumption, hedge, new entity).
- **Slow loop**, on a gap signal or every 30 s: drafts up to three questions with a quote and a target slot.
- **Code gate**, which the models cannot bypass:
  - shows a question only after their turn ends and nobody is speaking;
  - at most one every 45 s;
  - 15 words or fewer, one question, no "and" joining two questions, no leading questions;
  - drops questions for answered slots, repeats and dismissed questions;
  - expires late questions after two of their turns or 2 minutes.
- **Before you leave**: in the last 10 minutes, lists pinned questions, carried-over questions, then the biggest gaps.
- If a Claude call fails or is too slow, the engine falls back to the offline rules for that call.

## The app (phase 1 and 2)

See [`integration/openwhispr/README.md`](integration/openwhispr/README.md) for building the Mac app from an OpenWhispr checkout.

## Privacy

- Records are encrypted at rest (AES-256-GCM). In the app, the key is sealed with Electron `safeStorage` (macOS Keychain).
- Each record has an owner field. Sessions are purged after the retention period (default 90 days).
- Audio is discarded by default; only the transcript is kept.
- The API key is stored in the Keychain.
- Clients on the local-only list never go to cloud models; they use the offline rules.
- The panel window uses content protection, so screen sharing does not show it.

## Status

| Phase | Status |
|---|---|
| 0 — engine and replay | Done. Tested with offline rules and a fake Claude client. |
| 1 — fork thin slice | Done as a patch and files. Tested with mocked Electron; not yet run on a Mac. |
| 2 — client-ready features | Mostly done: brief, follow-up email, hotkeys, templates, settings, retention, encryption. |
| 3 — prep, memory, in-person | Partly done: prep pack input, carried-over questions, in-person speaker tagging in the engine. No calendar start or prep UI yet. |
| 4 — local and phone | Not started. |

### Not yet verified

- **No live Claude call has been made.** The Claude path is tested against a fake client that checks request shape only. Run a replay with `--models claude` and rate it before using it with a client.
- The app has not run on a Mac. macOS audio capture, real segment timestamps (the adapter guesses the time base), and the floating panel all need a real test.
- Pause stops the engine taking events; it does not stop OpenWhispr's capture.
- A per-session "keep audio" option is in settings but not wired into OpenWhispr's recorder.
