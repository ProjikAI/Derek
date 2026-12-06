---
title: Privacy and your data
nav: Privacy and your data
order: 9
---
# Privacy and your data

Derek sits in on conversations that are often confidential. This page covers what he keeps, what he sends, and where.

## What stays on your computer

- **Audio.** Derek turns speech into text on your own computer, with a local speech model. The audio is never saved and never sent anywhere.
- **Transcripts and meeting notes.** Each meeting is stored encrypted (AES-256-GCM). The key is protected by your Mac's Keychain, or on Windows by Windows' own protection for your account. Meetings are deleted after 90 days; you can [change that](settings.html).
- **API keys.** Stored the same way, never in a plain file.
- **Your calendar.** If you [add one](calendar.html), its private link is stored the same way as your API keys. Derek reads the calendar straight from your calendar provider, or from the Mac's Calendar app.
- **Briefs.** Saved as Markdown files in `Documents/Derek`, so you can read, share or delete them like any other document. These are not encrypted, and Derek doesn't delete them.

## What goes to your AI provider

To suggest questions and write the brief, Derek sends your AI provider:

- the meeting's transcript, as it happens;
- the template you picked, the client's name and your notes;
- any documents you attached, including the calendar invite when you [start from your calendar](calendar.html#start);
- unanswered questions carried over from earlier meetings with the same client, if you turned that on.

It goes only to the provider you chose for each job in [AI models](ai-models.html), using your own key, under that provider's terms. Derek has no server of its own in between.

If that isn't acceptable for a client:

- add them to **Local-only clients** in [Settings](settings.html), and nothing about their meetings goes to a cloud AI; or
- run [every job on a local model](ai-models.html#local), so nothing leaves your computer for any meeting.

## What Derek doesn't do

- He doesn't ask you to sign up, and he doesn't check a licence.
- He doesn't collect analytics or telemetry, and he doesn't send crash reports.
- The only network calls he makes are to download the speech model you pick, to the AI providers you set up, and to read the calendar links you add.

## The panel and screen sharing

The question panel is hidden from screen shares and recordings, on both Mac and Windows. The people on your call see your screen without it.

## Tell people you're transcribing

Derek transcribes both sides of the call. In many places you need the other person's consent to do that, and it's good manners everywhere. Mention it at the start of the meeting.

## Delete everything

- Delete one meeting from **Past meetings** in the main window.
- To remove everything, quit Derek and delete the settings folder and briefs folder listed in [Where Derek keeps things](settings.html#files).
