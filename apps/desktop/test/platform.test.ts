import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { exitMessage, findWhisperServer } from "../src/main/whisper.js";

describe("findWhisperServer", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "jtba-find-"));
  const bundled = path.join(dir, "bundled");
  const onPath = path.join(dir, "bin");
  mkdirSync(bundled);
  mkdirSync(onPath);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("uses the copy bundled with the app before PATH, with Windows program names", () => {
    writeFileSync(path.join(bundled, "whisper-server.exe"), "x");
    writeFileSync(path.join(onPath, "whisper-server.exe"), "x");
    const found = findWhisperServer(undefined, { bundled: [bundled], platform: "win32", pathEnv: onPath });
    expect(found).toBe(path.join(bundled, "whisper-server.exe"));
  });

  it("prefers a path the user chose", () => {
    const chosen = path.join(onPath, "whisper-server.exe");
    expect(findWhisperServer(chosen, { bundled: [bundled], platform: "win32", pathEnv: "" })).toBe(chosen);
  });

  it("looks for the plain name on a Mac and ignores .exe files", () => {
    expect(findWhisperServer(undefined, { bundled: [bundled], platform: "darwin", pathEnv: onPath })?.endsWith(".exe") ?? false).toBe(false);
    writeFileSync(path.join(onPath, "whisper-server"), "x");
    expect(findWhisperServer(undefined, { platform: "darwin", pathEnv: onPath })).toBe(path.join(onPath, "whisper-server"));
  });
});

describe("exitMessage", () => {
  it("explains a missing Visual C++ runtime on Windows", () => {
    expect(exitMessage(0xc0000135, null)).toMatch(/Visual C\+\+ runtime/);
    expect(exitMessage(-1073741515, null)).toMatch(/Visual C\+\+ runtime/);
    expect(exitMessage(1, null)).toBe("whisper-server exited (1)");
  });
});
