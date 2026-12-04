import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, openSync, readSync, closeSync, renameSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { cpus } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { encodeWav } from "../audio/wav.js";

/** Whisper models offered in settings. English-only models are faster and better for English. */
export const WHISPER_MODELS = {
  "base.en": { file: "ggml-base.en.bin", sizeMb: 148, note: "Fast. Good on clear audio." },
  "small.en": { file: "ggml-small.en.bin", sizeMb: 488, note: "Better accuracy. Needs an Apple Silicon Mac." },
  "medium.en": { file: "ggml-medium.en.bin", sizeMb: 1530, note: "Best accuracy, slowest." },
  small: { file: "ggml-small.bin", sizeMb: 488, note: "Multilingual." },
} as const;
export type WhisperModelId = keyof typeof WHISPER_MODELS;

const MODEL_BASE_URL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/";

/**
 * Where to find whisper-server: a path the user chose, then the copy bundled with the app
 * (the Windows build ships one), then Homebrew on a Mac, then PATH.
 */
export function findWhisperServer(
  custom?: string,
  opts: { bundled?: string[]; platform?: NodeJS.Platform; pathEnv?: string } = {},
): string | undefined {
  const platform = opts.platform ?? process.platform;
  const win = platform === "win32";
  const names = win ? ["whisper-server.exe"] : ["whisper-server", "whisper-cpp-server"];
  const dirs = [
    ...(opts.bundled ?? []),
    ...(platform === "darwin" ? ["/opt/homebrew/bin", "/usr/local/bin"] : []),
    ...(opts.pathEnv ?? process.env.PATH ?? "").split(path.delimiter).filter(Boolean),
  ];
  const candidates = [...(custom ? [custom] : []), ...dirs.flatMap((d) => names.map((n) => path.join(d, n)))];
  return candidates.find((p) => {
    try {
      return statSync(p).isFile();
    } catch {
      return false;
    }
  });
}

/** Windows reports a missing DLL (here, the Visual C++ runtime) as this exit status. */
const STATUS_DLL_NOT_FOUND = 0xc0000135;

export const VC_RUNTIME_URL = "https://aka.ms/vs/17/release/vc_redist.x64.exe";

export function exitMessage(code: number | null, sig: NodeJS.Signals | null): string {
  if (code !== null && code >>> 0 === STATUS_DLL_NOT_FOUND) {
    return `Speech to text could not start because the Microsoft Visual C++ runtime is missing. Install it from ${VC_RUNTIME_URL}, then try again.`;
  }
  return `whisper-server exited (${sig ?? code})`;
}

/** True if the file looks like a whisper.cpp ggml model (magic "ggml", little-endian). */
export function isGgmlModel(file: string): boolean {
  try {
    if (statSync(file).size < 1_000_000) return false;
    const fd = openSync(file, "r");
    const b = Buffer.alloc(4);
    readSync(fd, b, 0, 4, 0);
    closeSync(fd);
    return b.readUInt32LE(0) === 0x67676d6c;
  } catch {
    return false;
  }
}

export function modelPath(dir: string, id: WhisperModelId): string {
  return path.join(dir, WHISPER_MODELS[id].file);
}

/** Download a model with progress. Writes to a temp file and renames when complete. */
export async function downloadModel(
  dir: string,
  id: WhisperModelId,
  onProgress: (received: number, total: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  mkdirSync(dir, { recursive: true });
  const dest = modelPath(dir, id);
  const tmp = `${dest}.part`;
  const res = await fetch(MODEL_BASE_URL + WHISPER_MODELS[id].file, { signal });
  if (!res.ok || !res.body) throw new Error(`Model download failed: HTTP ${res.status}`);
  const total = Number(res.headers.get("content-length") ?? 0);
  let received = 0;
  let last = 0;
  const body = Readable.fromWeb(res.body as unknown as import("node:stream/web").ReadableStream);
  body.on("data", (chunk: Buffer) => {
    received += chunk.length;
    if (received - last > 2_000_000 || received === total) {
      last = received;
      onProgress(received, total);
    }
  });
  try {
    await pipeline(body, createWriteStream(tmp));
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
  if (!isGgmlModel(tmp)) {
    rmSync(tmp, { force: true });
    throw new Error("Downloaded file is not a Whisper model");
  }
  renameSync(tmp, dest);
  onProgress(received, total || received);
  return dest;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

export interface WhisperServerOptions {
  binary: string;
  model: string;
  /** Spoken language, or "auto". Ignored by English-only models. */
  language?: string;
  threads?: number;
  log?: (line: string) => void;
}

/**
 * A local whisper.cpp server (`whisper-server`) on a random localhost port.
 * Audio goes to it as WAV over HTTP and never leaves the machine.
 */
export class WhisperServer {
  private proc: ChildProcess | undefined;
  private port = 0;
  private ready: Promise<void> | undefined;
  private exitError: string | undefined;
  private tail: string[] = [];

  constructor(private readonly o: WhisperServerOptions) {}

  get running(): boolean {
    return !!this.proc && this.proc.exitCode === null;
  }

  start(): Promise<void> {
    this.ready ??= this.launch().catch((err) => {
      this.ready = undefined;
      throw err;
    });
    return this.ready;
  }

  private async launch(): Promise<void> {
    if (!existsSync(this.o.binary)) throw new Error(`whisper-server not found at ${this.o.binary}`);
    if (!isGgmlModel(this.o.model)) throw new Error(`Whisper model missing or damaged: ${this.o.model}`);
    this.port = await freePort();
    const threads = this.o.threads ?? Math.max(2, Math.min(8, cpus().length - 2));
    const args = [
      "-m", this.o.model,
      "--host", "127.0.0.1",
      "--port", String(this.port),
      "-t", String(threads),
      "-l", this.o.language ?? "en",
      "-nt",
      "-sns", // suppress non-speech tokens: fewer "(music)" style inventions
    ];
    this.exitError = undefined;
    const proc = spawn(this.o.binary, args, { stdio: ["ignore", "pipe", "pipe"] });
    this.proc = proc;
    const onLine = (buf: Buffer) => {
      for (const line of buf.toString().split("\n")) {
        if (!line.trim()) continue;
        this.tail.push(line);
        if (this.tail.length > 40) this.tail.shift();
        this.o.log?.(line);
      }
    };
    proc.stdout?.on("data", onLine);
    proc.stderr?.on("data", onLine);
    proc.on("exit", (code, sig) => {
      this.exitError = exitMessage(code, sig);
      if (this.proc === proc) {
        this.proc = undefined;
        this.ready = undefined;
      }
    });
    proc.on("error", (err) => {
      this.exitError = `whisper-server failed to start: ${err.message}`;
    });

    // Loading a model takes a few seconds; bigger ones longer.
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
      if (this.exitError) throw new Error(`${this.exitError}\n${this.tail.slice(-8).join("\n")}`);
      try {
        const r = await fetch(`http://127.0.0.1:${this.port}/health`);
        if (r.ok) return;
      } catch {
        // not listening yet
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    this.stop();
    throw new Error("whisper-server did not become ready within 2 minutes");
  }

  async transcribe(samples: Float32Array, signal?: AbortSignal): Promise<string> {
    await this.start();
    const form = new FormData();
    form.append("file", new Blob([encodeWav(samples)], { type: "audio/wav" }), "utterance.wav");
    form.append("response_format", "json");
    form.append("temperature", "0.0");
    form.append("no_timestamps", "true");
    const res = await fetch(`http://127.0.0.1:${this.port}/inference`, {
      method: "POST",
      body: form,
      signal: signal ?? AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`whisper-server HTTP ${res.status}`);
    const body = (await res.json()) as { text?: string; error?: string };
    if (body.error) throw new Error(`whisper-server: ${body.error}`);
    return (body.text ?? "").trim();
  }

  stop(): void {
    const p = this.proc;
    this.proc = undefined;
    this.ready = undefined;
    if (p && p.exitCode === null) p.kill();
  }

  /** Recent server output, for the diagnostics panel. */
  recentOutput(): string[] {
    return [...this.tail];
  }
}
