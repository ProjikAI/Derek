# Derek

**Everyone knows a Derek.** They're the one that gets dragged along to every meeting. They take down the notes, assign all the actions and then do the work to make their boss look good.

This Derek is a free, open-source app for Mac and Windows. He listens to your client calls, shows **one** well-timed question to ask next, and writes the brief and a follow-up email when you hang up.

**[Website](https://projikai.github.io/Derek/) · [Docs](https://projikai.github.io/Derek/docs/) · [Download](https://github.com/ProjikAI/Derek/releases/latest)**

<img src="site/assets/shots/panel.webp" alt="Derek's panel during a call, suggesting a question" width="360">

- Works with any call app (Zoom, Teams, Meet, a phone on speaker). Derek doesn't join the call; he listens on your computer.
- Speech is transcribed on your computer with [whisper.cpp](https://github.com/ggml-org/whisper.cpp). Audio is never saved or sent anywhere.
- You bring the AI: Claude, OpenAI, Gemini, OpenRouter and most other providers, or a local model with Ollama or LM Studio.
- Reads your Google, Outlook or Apple calendar to fill in each meeting, and pops up when you join a call.
- There is no account and no telemetry.

## Download

Get the latest version from [Releases](https://github.com/ProjikAI/Derek/releases/latest):

- **Mac with Apple silicon**: `Derek-mac-arm64.zip`. **Intel Mac**: `Derek-mac-x64.zip`. Needs macOS 14.2 or later.
- **Windows 10 or 11 (64-bit)**: `Derek-Windows-Setup.exe`.

Derek isn't code-signed yet, so the first launch needs one extra click. The [install guide](https://projikai.github.io/Derek/docs/install.html) walks through it, and [Your first meeting](https://projikai.github.io/Derek/docs/first-meeting.html) covers setup. Everything about using Derek is in the [docs](https://projikai.github.io/Derek/docs/).

## Run it from source

You need [Node](https://nodejs.org) 20 or later and git.

```bash
git clone https://github.com/ProjikAI/Derek.git
cd Derek
npm install
```

Then get the speech-to-text engine (`whisper-server`) once, for your system:

| System | Command | Needs |
|---|---|---|
| Mac | `brew install whisper-cpp` | [Homebrew](https://brew.sh) |
| Mac, without Homebrew | `npm run build:whisper:mac -w just-the-ba` | cmake and Xcode's command line tools |
| Windows | `npm run fetch:whisper -w just-the-ba` | Nothing else |

And run the app:

```bash
npm run app
```

In the app, download a speech model, add an AI provider under **AI models**, and start a meeting. To try it without a call, click **Try with a recording…** and choose an audio file of a conversation.

Things to know when running from source:

- **Mac permissions go to your terminal.** macOS asks for Microphone and for Screen & System Audio Recording on behalf of the app that launched Derek (Terminal, iTerm, VS Code), so allow them for that app. A packaged build asks as "Derek".
- **Calendar on a Mac.** Reading the Calendar app and noticing calls need a small helper: run `npm run build:helper:mac -w just-the-ba` once (needs Xcode's command line tools). Calendar links work without it.
- **No API key?** Derek still runs on built-in rules, with plainer questions. Or use a local model with [Ollama](https://ollama.com) or [LM Studio](https://lmstudio.ai).
- **Linux** is fine for development and tests, but Derek isn't released for it or tested on real calls there, and he refuses to store meetings without a system keychain.
- **No app needed for engine work.** `npm run demo` plays a sample meeting through the engine in a browser, and the [replay harness](#replay-harness) runs transcripts from the command line.

### Build the installers

```bash
npm run package:mac   # on a Mac: apps/desktop/release/mac-arm64/Derek.app (or release/mac on Intel)
npm run package:win   # on Windows: apps\desktop\release\Derek-Setup-<version>.exe
```

The Mac app includes `whisper-server` if you built it with `build:whisper:mac` first. Builds are ad-hoc signed, not notarized.

## What's in the repository

| Path | What it is |
|---|---|
| `packages/engine` | The question engine: discovery map, fast loop (facts and gap signals), slow loop (questions), the code gate, brief writer, AI providers, storage, and the replay harness. No Electron. |
| `packages/panel` | The React ask-next panel (question, coverage chips, transcript) and the brief view, plus a browser demo. |
| `apps/desktop` | The Electron app: audio capture, whisper.cpp, windows, hotkeys, settings, templates. |
| `fixtures/transcripts` | Fictional meetings for replay and tests. |
| `site` | The website and docs (Markdown in `site/docs`), built by `scripts/build-site.mjs`. |
| `.github/workflows` | CI: Windows and Mac builds, the website, and releases. |

## Contributing

Issues and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) has the details. In short:

```bash
npm test            # engine, panel and app tests
npm run typecheck
npm run site        # if you changed the website or docs
```

## Replay harness

Replay a transcript through the engine, then rate every question shown.

```bash
# Offline rules, no network, instant:
npm run replay -- run fixtures/transcripts/ai-onboarding.txt --template ai-delivery

# Claude models, paced at 4x real time:
npm run replay -- run fixtures/transcripts/fractional-cto.txt --models claude --template fractional-cto --realtime --speed 4

# Any other provider: OPENAI_API_KEY, GEMINI_API_KEY, GROQ_API_KEY and so on, or a local server:
npm run replay -- run fixtures/transcripts/ai-onboarding.txt --models groq --model <model-id>
npm run replay -- run fixtures/transcripts/ai-onboarding.txt --models ollama --fast-model <small> --slow-model <big> --brief-model <big>
npm run replay -- run fixtures/transcripts/ai-onboarding.txt --models custom --base-url http://localhost:8000/v1 --model <id>

# Rate the shown questions (useful / obvious / wrong / late), then report:
npm run replay -- rate .replay/<run>.json
npm run replay -- report .replay/*.json
```

Inputs: plain `Name: text` lines, Zoom or Teams `.vtt`, or JSON/JSONL. Turn on **Save transcripts for the replay harness** in the app's settings to replay your own meetings; the files are in `~/Library/Application Support/Derek/recordings`. Use `--me "<name>"` if the tool guesses the wrong speaker, `--in-person` for one shared mic, `--prep <file>` for a prep pack and `--brief` to write the brief. To replay with your own templates, add `--template-file ~/Library/Application\ Support/Derek/templates.json --template <id>`, or pass a file holding a single template.

The bar for a change to the engine is **more than 50% of questions rated useful and no more than 10% wrong**. `report` says whether the rated runs pass.

### Credentials

```bash
ant auth login    # or set ANTHROPIC_API_KEY
```

Without credentials, `--models claude` stops with a clear message. Use `--models heuristic` to run offline.

Default Claude models: fast loop `claude-haiku-5-5`, questions `claude-sonnet-5-5`, brief `claude-opus-5-5`. Override them with `--fast-model`, `--slow-model` and `--brief-model`, or `--model` for all three. Other providers read their usual key variable (`OPENAI_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `GROQ_API_KEY`, ...) or the one named by `--api-key-env`, and need a model id.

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
- If a model call fails or is too slow, the engine falls back to the offline rules for that call.

## Privacy

- Records are encrypted at rest (AES-256-GCM). In the app, the key is sealed with Electron `safeStorage` (the macOS Keychain, or DPAPI on Windows).
- Each record has an owner field. Sessions are purged after the retention period (default 90 days).
- Audio is transcribed on your computer by whisper.cpp and never saved or sent anywhere. Only the transcript is kept.
- API keys are stored the same way, never in a plain file.
- Clients on the local-only list never go to cloud models; they use a model on your computer if you set one up, otherwise the offline rules.
- The panel window uses content protection, so screen sharing does not show it.

## How transcription works

- A hidden window captures the default microphone (you) and the computer's system audio (them) at 16 kHz, using Chromium's screen-share API with loopback audio. The video track is dropped at once.
- Each channel is cut into utterances on pauses (energy-based voice detection), and each utterance goes to a local `whisper-server` on a random localhost port.
- While someone talks, the engine is told that channel is busy, so no question appears mid-sentence or while Whisper is still working.
- Whisper's usual inventions on silence ("Thank you.", "[BLANK_AUDIO]") are dropped. A mic line that repeats a recent call line is treated as speaker echo and removed.

## Tests

```bash
npm test
```

Engine, panel and audio unit tests. Two more need extra tools:

```bash
# Real whisper-server on synthetic speech (needs espeak-ng):
WHISPER_SERVER_BIN=$(which whisper-server) WHISPER_MODEL="$HOME/Library/Application Support/Derek/models/ggml-base.en.bin" \
  npm test -w just-the-ba

# The whole app on Linux under Xvfb: a fake mic, a spoken call, Whisper, the engine and the brief:
WHISPER_SERVER_BIN=... WHISPER_MODEL=... apps/desktop/test/e2e/run.sh
```

## Releases and the website

- **Release:** push a tag such as `v0.2.0`. The Release workflow builds the Mac apps (Apple silicon and Intel) and the Windows installer, and publishes them under fixed names, so the website's download links always point at the latest version.
- **Website:** a push to the default branch that changes `site/` rebuilds it and publishes it to GitHub Pages.
- Every push also builds the Windows installer, and changes to the Mac build run the Mac workflow. Both check that the bundled `whisper-server` starts, and attach the builds to the run.

## Known gaps

- **Not code-signed or notarized.** macOS and Windows both warn on first launch.
- **Tested mostly by machine.** The automated tests cover the engine, the panel, audio handling and a full meeting on Linux with a fake microphone and offline rules. The Mac and Windows builds are checked in CI only as far as building, and starting the bundled `whisper-server` (on Windows and Apple silicon; the Intel Mac build is not run). Reports from real calls on real hardware are very welcome.
- **AI providers are tested against fakes.** The Claude and OpenAI-compatible paths run against fake servers in the tests, not live APIs.
- **Not built yet:** starting from a calendar event, an in-person mode for one shared microphone in the app (the replay harness has `--in-person`), and a phone view.

## Licence

[MIT](LICENSE). The bundled speech-to-text engine is [whisper.cpp](https://github.com/ggml-org/whisper.cpp), also MIT.
