---
title: Build from source
nav: Build from source
order: 11
---
# Build from source and contribute

Derek is open source under the MIT licence. The code is on [GitHub](https://github.com/projik/Just-the-BA). Issues and pull requests are welcome.

## What's in the repository

| Folder | What it holds |
|---|---|
| `packages/engine` | The question engine: transcript handling, the discovery map, the question gate, the brief, AI providers and the replay harness. |
| `packages/panel` | The React panel and brief view, used by the app and the browser demo. |
| `apps/desktop` | The Electron app: audio capture, whisper.cpp, settings, storage and the main window. |
| `site` | This website and its docs. |

## Run it

You need Node 20 or later.

```bash
npm install
npm test          # engine, panel and app tests
npm run typecheck
npm run app       # builds and runs the app from source
```

Get the speech-to-text engine once before running the app:

```bash
npm run fetch:whisper -w just-the-ba        # Windows: downloads it
npm run build:whisper:mac -w just-the-ba    # Mac: builds it (needs Xcode's command line tools and cmake)
```

On a Mac you can skip this if you have `brew install whisper-cpp`: Derek finds that too.

## Package it

```bash
npm run package:mac   # on a Mac: Derek in apps/desktop/release (includes speech to text if you built it)
npm run package:win   # on Windows: the installer in apps/desktop/release
```

Releases are built by GitHub Actions when a version tag is pushed. See `.github/workflows/release.yml`.

## The replay harness {#replay}

The replay harness runs a transcript through the engine, so you can see which questions Derek would have asked and rate them.

```bash
# Built-in rules, offline and instant:
npm run replay -- run fixtures/transcripts/ai-onboarding.txt --template ai-delivery

# Claude models, at four times real speed:
npm run replay -- run fixtures/transcripts/fractional-cto.txt --models claude --template fractional-cto --realtime --speed 4

# Rate the questions shown, then report:
npm run replay -- rate .replay/<run>.json
npm run replay -- report .replay/*.json
```

It reads plain `Name: text` lines, Zoom or Teams `.vtt` files, and JSON. To replay your own meetings, turn on **Save transcripts for the replay harness** in [Settings](settings.html). The files go into the `recordings` folder next to your settings.

The bar for a change to the engine: more than half the questions rated useful, and no more than one in ten wrong.

## Work on the website

The site is plain HTML and CSS in `site/`, and the docs are Markdown in `site/docs/`. To build and preview it:

```bash
npm run site          # writes _site/
npx serve _site       # or any static file server
```

A push to the default branch publishes it to GitHub Pages.
