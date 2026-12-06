// Which apps are using the microphone, and which of those are calls.
//
// Windows records microphone use per app in the registry (the same record its privacy settings
// show): an app whose LastUsedTimeStop is 0 is using the microphone now. On a Mac, Derek's
// small helper program asks Core Audio which apps are recording.

/** The call app for a Mac bundle id or a Windows program path or package name. */
export function callAppName(id: string): string | undefined {
  const s = id.toLowerCase().replace(/#/g, "\\");
  const base = s.split(/[\\/]/).pop() ?? s;
  const rules: [RegExp, string][] = [
    [/^us\.zoom\.|\\zoom\.exe$|^zoom\.exe$|zoomvideo/, "Zoom"],
    [/^com\.microsoft\.teams|msteams_|\\ms-teams\.exe$|\\teams\.exe$|^ms-teams\.exe$|^teams\.exe$/, "Teams"],
    [/^com\.cisco\.webex|^cisco-systems\.spark|webex|ciscocollabhost|atmgr\.exe$/, "Webex"],
    [/^com\.tinyspeck\.slackmacgap|\\slack\.exe$|slack/, "Slack"],
    [/^com\.apple\.facetime/, "FaceTime"],
    [/^com\.hnc\.discord|\\discord\.exe$/, "Discord"],
    [/^net\.whatsapp|whatsapp/, "WhatsApp"],
    [/^com\.skype|\\skype\.exe$|microsoft\.skypeapp/, "Skype"],
    [/^com\.ringcentral|ringcentral/, "RingCentral"],
    [/^com\.google\.chrome|\\chrome\.exe$|^chrome\.exe$/, "Chrome"],
    [/^com\.microsoft\.edgemac|\\msedge\.exe$|^msedge\.exe$|msedgewebview/, "Edge"],
    [/^org\.mozilla\.firefox|\\firefox\.exe$/, "Firefox"],
    [/^company\.thebrowser\.|\\arc\.exe$|thebrowsercompany/, "Arc"],
    [/^com\.brave\.browser|\\brave\.exe$/, "Brave"],
    [/^com\.vivaldi|\\vivaldi\.exe$/, "Vivaldi"],
    [/^com\.operasoftware|\\opera\.exe$/, "Opera"],
    [/^com\.apple\.safari|^com\.apple\.webkit\.gpu/, "Safari"],
  ];
  for (const [re, name] of rules) if (re.test(s) || re.test(base)) return name;
  return undefined;
}

export interface MicUse {
  /** A Mac bundle id, or a Windows program path or package name. */
  id: string;
  /** The call app's name, when it's one Derek knows. */
  app?: string;
}

/**
 * Apps using the microphone now, from `reg query <ConsentStore\microphone> /s`.
 * `ownExe` is Derek's own program, which never counts.
 */
export function parseWindowsMicRegistry(output: string, ownExe?: string): MicUse[] {
  const own = ownExe?.toLowerCase().replace(/\\/g, "#");
  const out: MicUse[] = [];
  let key = "";
  let start: bigint | undefined;
  let stop: bigint | undefined;
  const flush = () => {
    // A key's last part is the app: a package name, or a program path with # for \.
    const id = key.split("\\").pop() ?? "";
    if (id && id !== "NonPackaged" && id !== "microphone" && start !== undefined && start > 0n && stop === 0n) {
      if (!own || id.toLowerCase() !== own) out.push({ id: id.replace(/#/g, "\\"), app: callAppName(id) });
    }
    start = stop = undefined;
  };
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (/^HKEY_/i.test(line)) {
      flush();
      key = line;
      continue;
    }
    const m = line.match(/^\s+(LastUsedTimeStart|LastUsedTimeStop)\s+REG_QWORD\s+(0x[0-9a-f]+)/i);
    if (!m?.[1] || !m[2]) continue;
    const v = BigInt(m[2]);
    if (m[1].toLowerCase() === "lastusedtimestart") start = v;
    else stop = v;
  }
  flush();
  return out;
}

/**
 * Turns microphone samples into "a call started" moments: a known call app (or browser) has been
 * using the microphone for two checks in a row after a check where none was. Apps Derek doesn't
 * know, such as dictation, never count.
 */
export class CallStartDetector {
  private seen = 0;
  private active = false;

  /** Feed one sample; returns the app's name when a call has just started. */
  update(uses: MicUse[]): string | undefined {
    const call = uses.find((u) => u.app);
    if (!call) {
      this.seen = 0;
      this.active = false;
      return undefined;
    }
    this.seen++;
    if (!this.active && this.seen >= 2) {
      this.active = true;
      return call.app;
    }
    return undefined;
  }

  /** Whether a call app is using the microphone now. */
  get inCall(): boolean {
    return this.active;
  }
}
