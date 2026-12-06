import { describe, expect, it } from "vitest";
import { CallStartDetector, callAppName, parseWindowsMicRegistry } from "../src/calendar/calls.js";

const REG = String.raw`
HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone
    Value    REG_SZ    Allow

HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone\MSTeams_8wekyb3d8bbwe
    Value    REG_SZ    Allow
    LastUsedTimeStart    REG_QWORD    0x1db4f2a1c3e5d00
    LastUsedTimeStop    REG_QWORD    0x0

HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone\Microsoft.WindowsSoundRecorder_8wekyb3d8bbwe
    Value    REG_SZ    Allow
    LastUsedTimeStart    REG_QWORD    0x1db4f2a1c3e5d00
    LastUsedTimeStop    REG_QWORD    0x1db4f2a1c3e6000

HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone\NonPackaged
    Value    REG_SZ    Allow

HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone\NonPackaged\C:#Program Files#Google#Chrome#Application#chrome.exe
    LastUsedTimeStart    REG_QWORD    0x1db4f2a1c3e5d00
    LastUsedTimeStop    REG_QWORD    0x0

HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone\NonPackaged\C:#Users#sam#AppData#Local#Programs#Derek#Derek.exe
    LastUsedTimeStart    REG_QWORD    0x1db4f2a1c3e5d00
    LastUsedTimeStop    REG_QWORD    0x0

HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone\NonPackaged\C:#Users#sam#AppData#Local#WisprFlow#Wispr Flow.exe
    LastUsedTimeStart    REG_QWORD    0x1db4f2a1c3e5d00
    LastUsedTimeStop    REG_QWORD    0x0

HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone\NonPackaged\C:#Users#sam#AppData#Roaming#Zoom#bin#Zoom.exe
    LastUsedTimeStart    REG_QWORD    0x0
    LastUsedTimeStop    REG_QWORD    0x0
`;

describe("Windows microphone use", () => {
  it("lists apps using the microphone now, without Derek itself", () => {
    const uses = parseWindowsMicRegistry(REG, "C:\\Users\\sam\\AppData\\Local\\Programs\\Derek\\Derek.exe");
    expect(uses.map((u) => u.app ?? u.id)).toEqual(["Teams", "Chrome", "C:\\Users\\sam\\AppData\\Local\\WisprFlow\\Wispr Flow.exe"]);
  });

  it("reads Windows line endings", () => {
    expect(parseWindowsMicRegistry(REG.replace(/\n/g, "\r\n")).length).toBe(4);
  });
});

describe("call apps", () => {
  it("knows call apps and browsers on both systems", () => {
    expect(callAppName("us.zoom.xos")).toBe("Zoom");
    expect(callAppName("com.microsoft.teams2")).toBe("Teams");
    expect(callAppName("com.google.Chrome.helper")).toBe("Chrome");
    expect(callAppName("C:#Program Files#Zoom#bin#Zoom.exe")).toBe("Zoom");
    expect(callAppName("com.electron.wispr-flow")).toBeUndefined();
    expect(callAppName("com.apple.VoiceMemos")).toBeUndefined();
  });

  it("reports a call once, after two samples, and again only after it stops", () => {
    const d = new CallStartDetector();
    const zoom = [{ id: "us.zoom.xos", app: "Zoom" }];
    const dictation = [{ id: "com.electron.wispr-flow" }];
    expect(d.update(dictation)).toBeUndefined();
    expect(d.update(zoom)).toBeUndefined();
    expect(d.update(zoom)).toBe("Zoom");
    expect(d.update(zoom)).toBeUndefined();
    expect(d.inCall).toBe(true);
    expect(d.update([])).toBeUndefined();
    expect(d.inCall).toBe(false);
    d.update(zoom);
    expect(d.update(zoom)).toBe("Zoom");
  });
});
