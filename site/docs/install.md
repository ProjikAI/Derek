---
title: Install Derek
nav: Install
order: 2
---
# Install Derek

Derek runs on Macs with Apple silicon (macOS 14.2 or later) and on 64-bit Windows 10 and 11 PCs. It's free.

## On a Mac {#mac}

1. **Download** [Derek for Mac](https://github.com/projik/Just-the-BA/releases/latest/download/Derek-mac-arm64.zip) and open the zip file. Drag **Derek** into your **Applications** folder.
2. **Open it the first time.** Derek isn't signed with an Apple developer certificate yet, so macOS stops the first launch. Double-click Derek, click **Done**, then open **System Settings → Privacy & Security**, scroll down and click **Open Anyway** next to Derek. You only do this once.
3. **Install the speech-to-text engine.** Derek uses [whisper.cpp](https://github.com/ggml-org/whisper.cpp) to turn speech into text on your Mac. If you don't have [Homebrew](https://brew.sh), install it first, then in Terminal run:

   ```bash
   brew install whisper-cpp
   ```

   Derek finds it automatically. If it doesn't, choose it under **Setup → Choose whisper-server…** (usually `/opt/homebrew/bin/whisper-server`).

4. Carry on with [your first meeting](first-meeting.html). The first time you start a meeting, macOS asks for the **Microphone** and for **Screen & System Audio Recording**. Allow both. If macOS asks you to quit and reopen Derek, do that.

### Intel Mac {#mac-intel}

There's an [Intel build](https://github.com/projik/Just-the-BA/releases/latest/download/Derek-mac-x64.zip) too, installed the same way. Speech to text is slower on Intel Macs: use the **base.en** speech model.

### If macOS says Derek is damaged

This can happen with apps downloaded from the internet that aren't signed. In Terminal, run this once, then open Derek again:

```bash
xattr -dr com.apple.quarantine /Applications/Derek.app
```

## On Windows {#windows}

1. **Download** [the Derek installer](https://github.com/projik/Just-the-BA/releases/latest/download/Derek-Windows-Setup.exe) and run it.
2. **Get past SmartScreen.** The installer isn't code-signed yet, so Windows says it "protected your PC". Click **More info**, then **Run anyway**.
3. Choose where to install, and finish. The speech-to-text engine comes with Derek. If your PC lacks the Microsoft Visual C++ runtime it needs, the installer adds it.
4. Carry on with [your first meeting](first-meeting.html).

Windows doesn't ask about call audio: Derek hears whatever plays through your default speakers or headset. If Derek can't hear you, open **Settings → Privacy & security → Microphone** and turn on **Let desktop apps access your microphone**.

## Updating

Download the latest version from the same links and install it over the old one. Your settings, templates, meetings and keys stay where they are.

## Uninstalling

- **Mac:** drag Derek from Applications to the Bin. To remove your data too, delete `~/Library/Application Support/Derek` and, if you like, your briefs in `~/Documents/Derek`.
- **Windows:** uninstall Derek from **Settings → Apps**. To remove your data too, delete `%APPDATA%\Derek` and your briefs in `Documents\Derek`.
