---
title: Templates
nav: Templates
order: 6
---
# Templates

A template is Derek's checklist for a kind of meeting: the **areas** to cover, how much each one matters, the **things to find out** in each, and **guidance for the AI**, such as the vocabulary to use and what to probe. It decides which gaps Derek asks about first and what the brief lists as still open.

## Built-in templates

| Template | For |
|---|---|
| Technical engagement | A first discovery call for technical work. The default. |
| AI delivery | Scoping an AI build: use case, data, evaluation and risk. |
| Fractional CTO | Scoping an ongoing technology leadership engagement. |
| Code review | Scoping a code or architecture review. |
| Fund administration | Fund administration technology or operations work. |
| Job interview | Interviewing a candidate, with the position description as a checklist. See [job interviews](context.html#job-interviews). |

Choose the default under [Settings](settings.html), and pick another for any meeting in the **New meeting** form.

## Change a template

Open **Templates** in the main window. For each template you can:

- **Edit** it, including the built-in ones. An edited built-in shows **Edited**, and **Reset** brings back the original.
- **Duplicate** it, to make a variation.
- **Delete** templates you made.

Click **+ New template** to start from scratch.

## In the editor

- **Name** and **description**: how it appears in the list.
- **Guidance for the AI**: one note per line, such as the vocabulary to use, what to probe and what to avoid.
- **Documents attached before a meeting are**: **Background** (what they say counts as already known, such as a client's brief) or **A checklist** (each requirement becomes something to cover, such as a position description).
- **Areas to cover**: each area has a name and an importance, from **5 · Essential** to **1 · Only if time**. Derek asks about the most important gaps first. Use the arrows to reorder areas.
  - **What you must come away knowing**: one line that sums up the area.
  - **A good example question**: shows the AI the tone you want.
  - **Things to find out**: the facts in the area. Each has a name, **Answered when** (what a good answer looks like), and **Question that would fill it**. The AI reads these.
  - **Keywords**: words that suggest a fact came up. Only Derek's offline rules use these; an AI model reads the descriptions instead.

Every brief ends with a checklist of the template's areas, so time spent on a template shows up in the brief too.
