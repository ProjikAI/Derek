// Live test against a real whisper-server. Runs only when these are set:
//   WHISPER_SERVER_BIN  path to whisper.cpp's whisper-server
//   WHISPER_MODEL       path to a ggml model (e.g. ggml-base.en.bin)
// and espeak-ng is installed (to make test speech).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { TranscriptEvent } from "@just-the-ba/engine";
import { cleanTranscript, LiveTranscriber } from "../src/audio/transcriber.js";
import { decodeWav, resample } from "../src/audio/wav.js";
import { WhisperServer } from "../src/main/whisper.js";

const bin = process.env.WHISPER_SERVER_BIN;
const model = process.env.WHISPER_MODEL;
let espeak = false;
try {
  execFileSync("espeak-ng", ["--version"], { stdio: "ignore" });
  espeak = true;
} catch {
  // not installed
}

function say(text: string): Float32Array {
  const dir = mkdtempSync(path.join(tmpdir(), "jtba-say-"));
  const file = path.join(dir, "say.wav");
  execFileSync("espeak-ng", ["-s", "150", "-w", file, text]);
  const { samples, sampleRate } = decodeWav(readFileSync(file));
  return resample(samples, sampleRate);
}

const quiet = (ms: number) => new Float32Array(Math.round(ms * 16));

describe.skipIf(!bin || !model || !espeak)("whisper-server (live)", () => {
  const server = new WhisperServer({ binary: bin!, model: model!, threads: 4 });
  afterAll(() => server.stop());

  it("transcribes speech cut by the segmenter", async () => {
    const events: TranscriptEvent[] = [];
    const t = new LiveTranscriber({ transcribe: (s) => server.transcribe(s), emit: (e) => events.push(e), sessionNow: () => 0 });
    const audio = [
      quiet(800),
      say("We need the new reporting system live by the end of June."),
      quiet(1200),
      say("Our budget is roughly two hundred thousand dollars."),
      quiet(1200),
    ];
    for (const a of audio) for (let i = 0; i < a.length; i += 1600) t.push("system", a.slice(i, i + 1600));
    await t.flush();
    const finals = events.filter((e) => e.kind === "final" && e.text).map((e) => e.text);
    expect(finals).toHaveLength(2);
    expect(finals[0]!.toLowerCase()).toMatch(/report/);
    expect(finals[0]!.toLowerCase()).toMatch(/june/);
    // espeak is robotic: base.en sometimes mishears "Our budget"; the number is reliable.
    expect(finals[1]!.toLowerCase()).toMatch(/200,000|two hundred thousand/);
    expect(events.at(-1)!.kind).toBe("final");
    console.log("whisper heard:", finals, `last latency ${t.stats.lastLatencyMs} ms`);
  });

  it("returns nothing for silence", async () => {
    const text = await server.transcribe(quiet(2000));
    expect(cleanTranscript(text)).toBeUndefined();
  });
});
