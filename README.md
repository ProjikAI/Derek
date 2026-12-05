# Derek — Live Meeting Question Prompter

During a discovery call, shows **one** well-timed question to ask next. After the call, writes a discovery brief and a follow-up email.

Derek is a free, open-source app for Mac and Windows (this repo is Just-the-BA). It listens to your microphone and to the call's audio, and transcribes both on your computer with [whisper.cpp](https://github.com/ggml-org/whisper.cpp). An AI model of your choice reads the transcript and suggests questions: Claude, OpenAI, Gemini, or most other providers, or a model running on your computer with Ollama or LM Studio. It works with any call app (Zoom, Teams, Meet, a phone on speaker), and needs no account other than a key for your AI provider.

**[Website](https://projik.github.io/Just-the-BA/) · [Docs](https://projik.github.io/Just-the-BA/docs/) · [Download](https://github.com/projik/Just-the-BA/releases/latest)**

## Download

Get the latest version from [Releases](https://github.com/projik/Just-the-BA/releases/latest):

- **Mac with Apple silicon**: `Derek-mac-arm64.zip`. **Intel Mac**: `Derek-mac-x64.zip`. Needs macOS 14.2 or later.
- **Windows 10 or 11 (64-bit)**: `Derek-Windows-Setup.exe`.

Speech to text (whisper.cpp) is inside both.

Derek isn't code-signed yet, so the first launch needs one extra click. The [install guide](https://projik.github.io/Just-the-BA/docs/install.html) walks through it, and [Your first meeting](https://projik.github.io/Just-the-BA/docs/first-meeting.html) covers setup.

To publish a new version, push a tag such as `v0.2.0`. The **Release** workflow builds both platforms and creates the release.

| Path | What it is |
|---|---|
| `apps/desktop` | The desktop app for Mac and Windows (Electron): audio capture, local Whisper transcription, windows, hotkeys, settings. |
| `packages/engine` | The question engine: discovery map, fast loop (facts and gap signals), slow loop (questions), code gate, brief writer, storage, and the replay harness. No Electron. |
| `packages/panel` | The React ask-next panel (question, coverage chips, transcript) and the brief view, plus a browser demo. |
| `fixtures/transcripts` | Fictional meetings for replay and tests. |

## Build on a Mac

You need macOS 14.2 or later, Node 20 or later, and either Homebrew or cmake with Xcode's command line tools.

```bash
brew install whisper-cpp           # speech to text; or build it into the app with the line marked below
git clone https://github.com/projik/Just-the-BA.git && cd Just-the-BA
npm install
npm run build:whisper:mac -w just-the-ba   # optional: puts whisper-server inside the app
npm run package:mac                # builds "Derek.app"
open apps/desktop/release/mac-arm64  # drag "Derek" into Applications, then open it
```

(On an Intel Mac the folder is `release/mac`.)

Then, in the app:

1. **Speech model**: click **Download** (base.en, 148 MB). Use small.en for better accuracy on Apple Silicon.
2. **AI models**: open **AI models**, paste your Anthropic key and click **Save key**, or add another provider (see below). Keys are stored in your Keychain.
3. **Start meeting**. macOS asks for the **Microphone** and for **Screen & System Audio Recording**. Allow both. If macOS asks you to quit and reopen the app, do that, then start again.

To try it without a meeting, click **Try with a recording…** and choose an audio file of a conversation. It plays as the other side of the call.

To run from source instead of building the app, use `npm run app`. macOS then gives the permissions to your terminal app (Terminal, iTerm, VS Code), not to "Derek".

## Build on Windows

Derek's Windows installer includes the speech-to-text engine (whisper.cpp's `whisper-server`), so there is nothing else to install. It needs Windows 10 or 11, 64-bit, on an Intel or AMD processor.

On a Windows PC with Node 20 or later: `git clone https://github.com/projik/Just-the-BA.git`, `cd Just-the-BA`, `npm install`, `npm run package:win`. The installer is `apps\desktop\release\Derek-Setup-<version>.exe`. (Building on a Mac or Linux also needs Wine.) Every push also builds the installer in GitHub Actions: open **Actions → Windows installer**, then the latest run, and download it under Artifacts.

The installer isn't signed, so Windows SmartScreen says it "protected your PC": click **More info**, then **Run anyway**. If the PC lacks the Microsoft Visual C++ runtime that speech to text needs, the installer adds it.

Then set it up as on a Mac: download the speech model, add an AI provider, and start a meeting. Windows doesn't ask about call audio: Derek hears whatever plays on your default speakers or headset, so make sure your call app uses that device. If Derek can't hear you, open **Settings → Privacy & security → Microphone** and turn on **Let desktop apps access your microphone**. Keys and transcripts are encrypted with Windows' own protection for your account.

If you used the app before it was renamed, Derek moves your settings and downloaded model across on first launch. Re-enter your API key and allow the Microphone and Screen & System Audio Recording permissions again for **Derek** (macOS ties both to the app's name). You can then remove the old "Just the BA" app and its entries in those permission lists.

### During a meeting

The ask-next panel floats at the top right, above other windows, and is hidden from screen shares.

| Hotkey | Action |
|---|---|
| ⌃⌥S | Start or end a meeting |
| ⌃⌥N | Next question |
| ⌃⌥D | Dismiss |
| ⌃⌥G | Dig deeper on the current topic |
| ⌃⌥P | Pin (ask before you leave) |
| ⌃⌥M | Mark this moment |
| ⌃⌥Space | Pause or resume (nothing is transcribed while paused) |

When the meeting ends, the brief and draft email open in a window and are saved to `~/Documents/Derek`.

Use headphones if you can. On speakers, your mic also hears the other side; the app removes those echoes, but headphones are cleaner.

### AI models

Derek uses AI for three jobs, and each can use a different provider and model:

| Job | When | Pick |
|---|---|---|
| **Live notes** | Every turn, as it is said | A fast, cheap model |
| **Questions** | About every 30 seconds; also turns a position description into a checklist | A model with good judgement |
| **Brief** | Once, after the meeting | Your best model |

Providers: **Anthropic** (the default), **OpenAI**, **Google Gemini**, **OpenRouter** (hundreds of models behind one key), **Groq**, **Mistral**, **DeepSeek**, **xAI**, **Together**, **Fireworks**, **Ollama** and **LM Studio** (models on your Mac), and **any other OpenAI-compatible server** by address (vLLM, LiteLLM, a company gateway). Add one under **Add a provider**, save its key, then choose it for a job. The model box lists the provider's models; you can also type any model id. **Test** sends one small request to check the key, the model and structured output.

The model needs to return JSON reliably. Derek asks for strict JSON-schema output, and steps down to plain JSON for servers without it. Small local models may struggle with the questions and brief; if a call fails, Derek uses its offline rules for that call and carries on.

For a client on the local-only list, only providers on your Mac (Ollama, LM Studio, or a server at `localhost`) are used; jobs set to a cloud provider use the offline rules.

### Context before the meeting

The **Before the meeting** part of the New meeting card gives Derek what is already known, so it asks about the gaps instead of what you have already been told.

- **Attach documents** (PDF, Word, text, Markdown, HTML, email) or **Paste text**: a client's brief, an RFP, an email thread, your own notes. Derek reads them as the meeting starts. Facts they settle are marked known on the map and never asked for, and the AI keeps the documents in mind when it picks questions and writes the brief. A scanned PDF has no text to read; paste the text instead.
- **Pick up from earlier meetings**: when you enter a client you have met before, Derek offers to pick up from the last three meetings with them. Facts answered then are marked known from the start, their briefs go to the AI as background, and unanswered questions come back under "From the last meeting". Untick the box to start fresh.

**Job interviews.** Pick the **Job interview** template, put the candidate's name in Client and attach the position description. Derek turns its requirements into a checklist (a "From <document>" area at the top), prompts you for an example against each one, and the interview notes list every requirement as covered, touched on or not covered, with links to the transcript. It never suggests hiring or rejecting. Any template can work this way: in the template editor, set **Documents attached before a meeting are** to **A checklist**.

For a client on the local-only list, nothing goes to a cloud provider: documents are read on your Mac, by a local model if you have one, otherwise with the offline rules.

### Templates

The template you pick for a meeting is Derek's checklist: the areas to cover, how much each one matters (1 to 5), the facts to find out in each, and guidance for the AI, such as vocabulary and what to probe. It decides which gaps Derek asks about first and what the brief lists as still open.

Open **Templates** in the main window to:

- **Edit** any template, including the built-in ones. An edited built-in shows **Edited**, and **Reset** brings back the original.
- **Duplicate** a template to start from it.
- Make a **New template** from scratch, and **Delete** your own templates.

Every brief ends with a **Checklist**: each area's items, marked covered, touched on, known before the meeting, or not covered.

Templates are saved in `~/Library/Application Support/Derek/templates.json`. Keywords on a fact are used only by the offline rules; an AI model reads the descriptions instead.

## Quick start

Needs Node 20 or later.

```bash
npm install
npm test          # engine, panel and app tests
npm run typecheck
npm run build
npm run demo      # plays a fixture through the engine in the browser panel
npm run app       # builds and runs the app from source
```

## Replay harness (phase 0)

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

The exit bar from the spec is **more than 50% useful and no more than 10% wrong**. `report` says whether the rated runs pass.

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

- Records are encrypted at rest (AES-256-GCM). In the app, the key is sealed with Electron `safeStorage` (macOS Keychain).
- Each record has an owner field. Sessions are purged after the retention period (default 90 days).
- Audio is transcribed on your Mac by whisper.cpp and never saved or sent anywhere. Only the transcript is kept.
- The API key is stored in the Keychain.
- Clients on the local-only list never go to cloud models; they use the offline rules.
- The panel window uses content protection, so screen sharing does not show it.

## How transcription works

- A hidden window captures the default microphone (you) and the Mac's system audio (them) at 16 kHz, using Chromium's screen-share API with loopback audio. The video track is dropped at once.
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

## Status

| Phase | Status |
|---|---|
| 0 — engine and replay | Done. Tested with offline rules and a fake Claude client. |
| 1 — thin slice | Done as a standalone Mac app (the OpenWhispr fork was dropped: too tied to its accounts and cloud). Tested end to end on Linux; not yet on a Mac. |
| 2 — client-ready features | Mostly done: brief, follow-up email, hotkeys, templates, settings, retention, encryption, past meetings. |
| 3 — prep, memory, in-person | Partly done: carried-over questions between meetings with the same client. No calendar start, prep-pack screen or in-person mode in the app yet. |
| 4 — local and phone | Transcription is already local. Local question models and the phone view are not started. |

### Verified

- Unit tests for the engine, panel, voice detection, echo removal and Whisper clean-up.
- Live Whisper: synthetic speech through the segmenter and a real whisper-server with base.en.
- End to end on Linux: Electron 43 with Chromium's real audio pipeline (a fake mic file and a recording as the call), whisper-server, the engine with offline rules, the panel and the brief. Over a 3-minute call, every line was transcribed and labelled to the right side, and four questions were shown, each after the client finished speaking.

### Not yet verified

- **On a Mac.** System audio capture, the permission prompts, the packaged app and its signing all need a first run on your Mac.
- **On Windows.** The Windows app and the bundled speech-to-text engine build from Linux, but the installer, system audio capture, the microphone and a full meeting need a first run on a Windows PC. The GitHub Actions build checks that the bundled `whisper-server` starts on Windows.
- **A live call to a real model.** No API key or model server was available here. The Claude path is tested against a fake client, and the OpenAI-compatible path against a fake server, including a full meeting in the app.
- The whisper-server bundled in the Mac app is built and started in GitHub Actions on Apple silicon; the Intel build is checked for the right processor type but not run.
