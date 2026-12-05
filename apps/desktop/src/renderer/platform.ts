// Wording that depends on the computer Derek runs on. Set once from the app status.
let platform = /Mac/.test(navigator.userAgent) ? "darwin" : /Windows/.test(navigator.userAgent) ? "win32" : "linux";

export function setPlatform(p: string): void {
  platform = p;
}

export const isMac = () => platform === "darwin";
export const isWindows = () => platform === "win32";

/** "this Mac" or "this computer". */
export const thisDevice = () => (isMac() ? "this Mac" : "this computer");

/** Where saved API keys are kept. */
export const keyStore = () => (isMac() ? "your Keychain" : isWindows() ? "Windows' encrypted storage for your account" : "your system keyring");

/** A hotkey for display: "⌃⌥S" on a Mac, "Ctrl+Alt+S" elsewhere. */
export function hotkeyLabel(accelerator: string): string {
  if (!accelerator) return "";
  if (!isMac()) return accelerator.replace(/\b(Control|CommandOrControl|CmdOrCtrl)\b/g, "Ctrl");
  const symbols: Record<string, string> = { Control: "⌃", Ctrl: "⌃", Alt: "⌥", Option: "⌥", Shift: "⇧", Command: "⌘", Cmd: "⌘", CommandOrControl: "⌘", CmdOrCtrl: "⌘" };
  return accelerator
    .split("+")
    .map((k) => symbols[k] ?? k)
    .join("");
}
