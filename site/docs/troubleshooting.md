---
title: Troubleshooting
nav: Troubleshooting
order: 10
---
# Troubleshooting

Most problems show up as a red dot under **Setup** in the main window, with a line saying what's wrong. If none of these fixes it, click **Open log** under **Past meetings** and [open an issue on GitHub](https://github.com/ProjikAI/Derek/issues) with the last few lines.

## Derek won't open

- **Mac: "Derek can't be opened"** or **"Apple could not verify"**: open **System Settings → Privacy & Security**, scroll down and click **Open Anyway**.
- **Mac: "Derek is damaged"**: see [the fix in the install guide](install.html#mac).
- **Windows: "Windows protected your PC"**: click **More info**, then **Run anyway**.

Derek isn't code-signed yet, so this happens once, on first launch.

## "Speech to text is missing" (Mac)

Speech to text comes inside Derek. If this copy has lost it, [download Derek again](install.html#mac). If you built Derek yourself without it, run `brew install whisper-cpp` in Terminal, then quit and reopen Derek.

## "Speech to text is missing" or "Visual C++ runtime missing" (Windows)

The installer normally sets these up. Run the installer again. If the runtime message stays, install the [Microsoft Visual C++ Redistributable (x64)](https://aka.ms/vs/17/release/vc_redist.x64.exe) and reopen Derek.

## Derek can't hear me

- **Mac**: open **System Settings → Privacy & Security → Microphone** and turn on **Derek**.
- **Windows**: open **Settings → Privacy & security → Microphone** and turn on **Let desktop apps access your microphone**.
- Check your computer's default input is the microphone you're using.

## Derek can't hear the other person

- **Mac**: the panel shows **No call audio**. Turn on **Derek** under **System Settings → Privacy & Security → Screen & System Audio Recording**, then quit and reopen Derek.
- **Windows**: Derek hears whatever plays on your default speakers or headset. Make sure your call app uses the same output device.
- If you use speakers, Derek may hear your own voice twice. Headphones give the cleanest transcript.

## No questions appear

Derek is quiet on purpose. He waits until the other person finishes and nobody is talking, and shows at most one question every 45 seconds. These things also stop questions:

- The AI model's key is missing or wrong. Open **AI models** and click **Test** on each job. If a call fails, Derek falls back to his built-in rules, which ask fewer, simpler questions.
- The transcript is empty. Check the two hearing sections above.
- Everything in the template is covered. Try a template with more areas, or [edit it](templates.html).

## The questions are off topic

- Pick the template that matches the meeting, or [make your own](templates.html).
- Add [documents and context](context.html) before the meeting, so Derek knows what's already known.
- A larger speech model (**small.en** or **medium.en**) mishears fewer words, especially names and jargon.
- A stronger model for **Questions** helps most. See [AI models](ai-models.html).

## The transcript gets names and jargon wrong

Use a larger speech model, and add the vocabulary to the template's **Guidance for the AI**, so the AI can read past small mistakes.

## The meeting ended on its own

After five minutes of silence, Derek ends the meeting and writes the brief. Change that under **End a meeting after this many minutes of silence** in [Settings](settings.html).

## The panel shows on my screen share

It shouldn't. The panel is hidden from screen sharing and recording on both Mac and Windows 10 (version 2004) or later. Some older screen-sharing tools capture the whole display in a way that ignores this; share a single window instead.

## My calendar doesn't show up {#calendar}

Under **Calendar** in the main window, each calendar has a line saying what's wrong:

- **"The calendar refused the link"**: the link was reset or stopped working. Copy a new one from your calendar and [add it again](calendar.html#add), then remove the old one.
- **"That link opens a web page, not a calendar"**: you copied the page's address. Copy the **iCal**, **ICS** or **webcal** link instead.
- **"Derek isn't allowed to read your calendars"** (Mac): open **System Settings → Privacy & Security → Calendars**, turn on **Derek** with full access, then click **Check now**.
- **A new meeting is missing**: Derek checks every five minutes. Click **Check now**. Outlook's published calendars can take longer to update.

## Derek doesn't pop up for a meeting {#popup}

- He only pops up for meetings with someone else in them or a call link. He skips all-day, cancelled and declined meetings.
- He doesn't pop up during a meeting you're already running, or again for a meeting you dismissed.
- For calls, check **Pop up when I join a call** is ticked under **Calendar**. A message under it says if Derek can't notice calls on this computer.
- See [Pop-ups](calendar.html#popups) for how it works.
