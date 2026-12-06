---
title: Settings
nav: Settings
order: 8
---
# Settings

Open **Settings** in the main window. Changes save as you make them.

| Setting | What it does | Default |
|---|---|---|
| **Default template** | The template the **New meeting** form starts with. | Technical discovery |
| **Delete meetings after (days)** | Meetings older than this are deleted from your computer when Derek starts. Briefs you saved to your briefs folder are kept. | 90 |
| **End a meeting after this many minutes of silence** | If nobody speaks for this long, Derek ends the meeting and writes the brief. | 5 |
| **Local-only clients** | One client name per line. Meetings with these clients use only AI models on your computer, or Derek's built-in rules. Nothing about them goes to a cloud AI. When a [calendar pop-up](calendar.html#popups) has only guessed the client name, Derek asks you to check it before he starts. | None |
| **Save transcripts for the replay harness** | Keeps a copy of each live transcript so developers can replay a meeting through the engine. Leave it off unless you're [working on Derek](build.html#replay). | Off |

Under the settings, Derek shows where it saves briefs. **Past meetings** has two buttons:

- **Open briefs folder** opens that folder.
- **Open log** opens Derek's log file, which helps when [something goes wrong](troubleshooting.html).

The speech model and AI providers have their own sections. See [Your first meeting](first-meeting.html#speech) and [AI models](ai-models.html).

## Where Derek keeps things {#files}

| | Mac | Windows |
|---|---|---|
| Settings, templates and meetings | `~/Library/Application Support/Derek` | `%APPDATA%\Derek` |
| Briefs | `Documents/Derek` | `Documents\Derek` |
| Log | `…/Derek/logs/main.log` | `…\Derek\logs\main.log` |

## Keyboard shortcuts {#shortcuts}

The shortcuts are listed in [During a meeting](meetings.html#shortcuts). To change them, quit Derek and edit the `hotkeys` section of `settings.json` in the settings folder above. For example:

```json
"hotkeys": {
  "start": "Control+Alt+S",
  "next": "Control+Alt+N",
  "dismiss": "Control+Alt+D",
  "dig_deeper": "Control+Alt+G",
  "pin": "Control+Alt+P",
  "mark_moment": "Control+Alt+M",
  "pause": "Control+Alt+Space"
}
```

Use `Command`, `Control`, `Alt` (Option on a Mac) and `Shift` with a letter, number or `Space`. Pick combinations your call app doesn't already use.
