---
title: Your calendar
nav: Your calendar
order: 5.5
---
# Your calendar

Derek can read your calendar. Then he can:

- show your next meetings at the top of **New meeting**, so one click fills in the title, the client and the agenda;
- pop up a minute before a meeting starts;
- pop up when you join a call in Zoom, Teams, Google Meet or another call app.

Set it up under **Calendar** in the main window.

## Add your calendar {#add}

There are two ways. You can use both, and Derek shows a meeting that's in two calendars only once.

### A calendar link (Mac and Windows)

Every calendar app can give you a private link to your calendar, called an iCal or ICS link. Paste it under **Add a calendar link** and click **Add calendar**. Derek checks the link works before he saves it.

| Calendar | Where to find the link |
|---|---|
| Google Calendar | On the web, open Settings, choose your calendar under **Settings for my calendars**, then copy **Secret address in iCal format**. |
| Outlook or Microsoft 365 | In Outlook on the web, open Settings → Calendar → **Shared calendars**. Under **Publish a calendar**, choose your calendar and **Can view all details**, click **Publish**, then copy the **ICS** link. |
| Apple (iCloud) | In the Calendar app, Control-click the calendar, choose **Share Calendar**, tick **Public Calendar**, and copy the link. |

Things to know:

- **Keep the link private.** Anyone who has it can read your calendar. Derek keeps it in your Keychain on a Mac, or in Windows' encrypted storage for your account, never in a plain file. If a link gets out, reset it in your calendar (Google has **Reset**, Outlook has **Reset links**) and add the new one.
- **Derek checks every five minutes**, and when your computer wakes up. Click **Check now** to check straight away.
- **Outlook can lag.** Outlook updates a published calendar every so often, so a meeting booked in the last few minutes may not show yet.
- **Some workplaces turn publishing off** in Microsoft 365. If there's no **Publish a calendar**, ask your IT team, or on a Mac use the Calendar app instead.
- **iCloud's link is public.** It can't be guessed, but anyone who has it can see that calendar. On a Mac, reading the Calendar app is the better choice for iCloud.

### This Mac's Calendar app {#mac}

On a Mac, click **Use this Mac's calendars**. Derek reads every calendar in the Calendar app, including any Google, Outlook (Exchange or Microsoft 365) and iCloud accounts you've added to it under System Settings → Internet Accounts. There's no link to copy, and new meetings show up straight away.

macOS asks whether Derek can access your calendars: click **Allow Full Access**. If you said no, open System Settings → Privacy & Security → **Calendars**, turn on Derek, then click **Check now**.

## Start a meeting from the calendar {#start}

Your next meetings today and tomorrow appear at the top of **New meeting**, under **From your calendar**. Click **Use** next to one and Derek fills in:

- **Title**: the meeting's name.
- **Client**: worked out from the other people's email addresses (see [below](#client)).
- **Calendar invite**: attached under **Before the meeting**, so Derek knows who's coming and what the agenda is. The links, dial-in numbers and passcodes are taken out. Click **×** to remove it.

If the form already had documents attached for a different meeting, Derek takes them off so one client's documents don't go into another's meeting, and tells you. Click **Put back** if you did mean them for this one. They stay there, even after you start a meeting, until you put them back or click **Discard**.

Change anything you like, then click **Start meeting**.

## Pop-ups {#popups}

Derek pops up in the top right corner of your screen, without taking you away from what you're doing:

- **Before a meeting**: one minute before, by default. Change it under **Remind me this many minutes before a meeting**, or set it to 0 to turn this off.
- **When you join a call**: when Zoom, Teams, Webex, Slack, FaceTime or your web browser (for Google Meet and others) starts using your microphone, and there's a meeting in your calendar that's starting or under way.

Click **Start Derek** to start the meeting straight away, already filled in, or **Change details…** to open the **New meeting** form first. Click **×** or press Esc to dismiss it: Derek won't pop up again for that meeting.

If you have [local-only clients](settings.html) and Derek has only guessed the client's name from an email address, the button says **Check and start…** instead. It opens the **New meeting** form so you can check the client before anything starts. That way a private meeting can't go to your AI provider because of a near-miss name. Once you've started a meeting with someone from that company, Derek knows the name and starts straight away next time.

Derek only pops up for meetings with someone else in them or a call link. He skips all-day events, cancelled meetings and meetings you've declined.

### Calls that aren't in your calendar

To be asked about every call, turn on **Also for calls that aren't in my calendar**. It's off at first, because some apps (dictation apps, for example) use the microphone briefly. Derek only counts call apps and web browsers, never dictation apps.

### How Derek notices a call

He checks which apps are using your microphone, about every two seconds. He doesn't record or listen to anything until you start a meeting.

- **Windows** keeps this record for its own microphone privacy settings, and Derek reads it.
- **On a Mac**, a small helper program that comes with Derek asks macOS which apps are using the microphone.

To turn it off, untick **Pop up when I join a call**.

## How Derek names the client {#client}

Derek looks at the email addresses of the other people in the meeting:

1. If you've started a meeting with someone from that company before, he uses the client name you used then. Each time you start a meeting from the calendar, he remembers the client name for those email domains. You can see and forget them under **Clients Derek recognises by email**.
2. Otherwise he turns the domain into a name: `jane@acme-corp.com.au` becomes **Acme Corp**.

People from your own organisation, and personal addresses such as Gmail, don't count. Derek guesses your own address from your calendar. If he gets it wrong, enter yours under **Your email addresses**.

If the name is wrong, change it before you start. Derek then remembers your version, and [earlier meetings with that client](context.html) carry over as usual.

## Privacy {#privacy}

- Your calendar stays on your computer. Derek fetches it straight from your calendar provider and doesn't send it anywhere else.
- Only the invite for a meeting you start goes to your AI provider, as the **Calendar invite** document, the same as a document you attach. For [local-only clients](settings.html), it stays on your computer. When the client's name is only a guess, Derek asks you to check it before he starts (see [Pop-ups](#popups)).
