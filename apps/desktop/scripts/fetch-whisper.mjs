// Fetches the speech-to-text engine (whisper.cpp's whisper-server) that the Windows build ships
// with, into vendor/. The download is pinned to one release and checked against its SHA-256.
// Also fetches Microsoft's Visual C++ runtime installer, which the installer runs if the PC
// lacks it. Run by `npm run package:win`; safe to run again (skips what is already there).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, copyFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";

const WHISPER = {
  version: "v1.9.2",
  url: "https://github.com/ggml-org/whisper.cpp/releases/download/v1.9.2/whisper-bin-x64.zip",
  sha256: "49dcc16de826f20bd53d44f947a1ae49dfa81f86cad67a64d80820cb192d674a",
  // The server and the libraries it loads. The zip also holds demos and tests we don't need.
  keep: /^Release\/(whisper-server\.exe|whisper\.dll|ggml[\w-]*\.dll)$/,
};
const VC_RUNTIME_URL = "https://aka.ms/vs/17/release/vc_redist.x64.exe";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = path.join(root, "vendor", "whisper", "win32-x64");
const vcDir = path.join(root, "vendor", "vcredist");

async function download(url) {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** The files in a zip archive (stored or deflated entries), from its central directory. */
export function unzip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("Not a zip file");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("Bad zip directory");
    const method = buf.readUInt16LE(p + 10);
    const compressed = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen).replace(/\\/g, "/");
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/")) continue;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + compressed);
    const data = method === 0 ? raw : method === 8 ? inflateRawSync(raw) : undefined;
    if (!data) throw new Error(`${name}: unsupported compression ${method}`);
    if (data.length !== size) throw new Error(`${name}: wrong size after unpacking`);
    files.push({ name, data });
  }
  return files;
}

async function fetchWhisper() {
  const marker = path.join(outDir, "VERSION");
  if (existsSync(marker) && readFileSync(marker, "utf8").trim() === WHISPER.version) {
    console.log(`whisper.cpp ${WHISPER.version} already in vendor/`);
    return;
  }
  console.log(`Downloading whisper.cpp ${WHISPER.version} for Windows…`);
  const zip = await download(WHISPER.url);
  const sha = createHash("sha256").update(zip).digest("hex");
  if (sha !== WHISPER.sha256) throw new Error(`whisper.cpp download has the wrong checksum (${sha}); refusing to use it.`);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const kept = unzip(zip).filter((f) => WHISPER.keep.test(f.name));
  if (!kept.some((f) => f.name.endsWith("whisper-server.exe"))) throw new Error("whisper-server.exe is not in the download");
  for (const f of kept) writeFileSync(path.join(outDir, path.basename(f.name)), f.data);
  copyFileSync(path.join(root, "build", "whisper-cpp-LICENSE.txt"), path.join(outDir, "LICENSE.txt"));
  writeFileSync(marker, `${WHISPER.version}\n`);
  console.log(`  ${kept.length} files → ${path.relative(root, outDir)}`);
}

async function fetchVcRuntime() {
  const file = path.join(vcDir, "vc_redist.x64.exe");
  if (existsSync(file)) return;
  try {
    console.log("Downloading the Microsoft Visual C++ runtime installer…");
    const exe = await download(VC_RUNTIME_URL);
    if (exe.subarray(0, 2).toString() !== "MZ") throw new Error("not a Windows program");
    mkdirSync(vcDir, { recursive: true });
    writeFileSync(file, exe);
  } catch (err) {
    // Not fatal: most PCs have it, and Derek explains how to install it if it is missing.
    console.warn(`  Skipped (${err.message}). The installer will not include it.`);
  }
}

await fetchWhisper();
await fetchVcRuntime();
