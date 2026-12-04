// Wording that depends on the computer Derek runs on. Set once from the app status.
let platform = "darwin";

export function setPlatform(p: string): void {
  platform = p;
}

export const isMac = () => platform === "darwin";
export const isWindows = () => platform === "win32";

/** "this Mac" or "this computer". */
export const thisDevice = () => (isMac() ? "this Mac" : "this computer");

/** Where saved API keys are kept. */
export const keyStore = () => (isMac() ? "your Keychain" : isWindows() ? "Windows' encrypted storage for your account" : "your system keyring");
