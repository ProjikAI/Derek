# Contributing to Derek

Thanks for wanting to help. Bug reports, fixes, new templates, provider presets and docs improvements are all welcome.

## Reporting a problem

[Open an issue](https://github.com/ProjikAI/Derek/issues) and include:

- your system (macOS or Windows version, Apple silicon or Intel) and Derek's version;
- what you did, what you expected and what happened;
- the last lines of the log: in Derek, **Past meetings → Open log**.

The log isn't meant to hold transcript text or keys, but it can include file paths and error details, so read it before you paste it. Please don't post real client transcripts or briefs. If a bug needs a transcript to show it, write a short fictional one.

For a security problem, don't open a public issue. Use **Security → Report a vulnerability** on the repository instead.

## Getting set up

The [README](README.md#run-it-from-source) covers installing and running from source. You don't need an API key to work on most things: the tests and the replay harness run on Derek's built-in rules and on fake AI servers.

## Before you open a pull request

```bash
npm test            # engine, panel and app tests
npm run typecheck
npm run site        # only if you changed site/ ; it fails on broken docs links
```

- Keep a pull request to one change, and say what you tested and on which system.
- Add or update a test when you change behaviour. Tests sit next to the code they cover, in each package's `test` folder.
- If you change what a user sees or does, update the matching page in `site/docs`.
- For a change that affects which questions Derek asks, run a fixture through the [replay harness](README.md#replay-harness) before and after, and include what changed.
- CI builds the Windows installer on every push, and the Mac app when the Mac build changes. A pull request should leave both green.

## Where things live

| To change | Look in |
|---|---|
| When a question may be shown (timing, length, repeats) | `packages/engine/src/gate.ts` |
| What the AI is asked | `packages/engine/src/prompts.ts` |
| The built-in rules used without an AI | `packages/engine/src/heuristic.ts` |
| The brief and follow-up email | `packages/engine/src/brief.ts` |
| Built-in templates | `packages/engine/src/templates.ts` |
| AI provider presets | `packages/engine/src/providers.ts` |
| The panel and brief view | `packages/panel/src` |
| Audio capture, Whisper, settings, windows | `apps/desktop/src/main` |
| Reading calendars, naming the client, noticing calls | `apps/desktop/src/calendar`, `apps/desktop/src/main/calendar.ts` |
| The Mac helper (Calendar app, which apps use the microphone) | `apps/desktop/native/mac`, built by `npm run build:helper:mac -w just-the-ba` |
| The main window (setup, new meeting, templates) | `apps/desktop/src/renderer` |
| The website and docs | `site/`, built by `scripts/build-site.mjs` |

## A few rules the code keeps

- **The gate is code, not a prompt.** A model can suggest questions, but only `gate.ts` decides whether one is shown. Don't move those rules into prompts.
- **Audio stays on the computer and is never saved.** Only text leaves, and only to the provider the user chose.
- **Local-only clients never reach a cloud provider.** Any new feature that calls a model has to respect that list.
- **Secrets go through the system keychain.** Don't write keys or transcripts to plain files, and don't read the keychain at startup: wait until a key is needed.
- **Fail soft.** If a model call fails or is slow, Derek falls back to the built-in rules and the meeting carries on.

## Writing style

The app and the docs use plain words and short sentences, and say "Derek" and "he". Describe what something does for the person using it. Match the labels in the app exactly when you mention them in docs.

## Licence

By contributing, you agree that your contribution is released under the [MIT licence](LICENSE).
