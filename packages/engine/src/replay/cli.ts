#!/usr/bin/env node
/**
 * Replay harness CLI.
 *
 *   jtba-replay run <transcript> [options]   replay a past meeting and list the questions shown
 *   jtba-replay rate <result.json>           rate each question useful / obvious / wrong / late
 *   jtba-replay report [dir]                 totals across rated runs against the exit bar
 *
 * Run `jtba-replay --help` for options.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { getTemplate, BUILT_IN_TEMPLATES, validateTemplate } from "../templates.js";
import type { Template } from "../types.js";
import type { EngineModels } from "../engine.js";
import type { LlmClient } from "../llm.js";
import { preset, PROVIDER_PRESETS } from "../providers.js";
import type { PrepItem, Verdict } from "../types.js";
import { guessMe, parseTranscript } from "./parse.js";
import { runReplay, summarise, type ReplayResult } from "./runner.js";

const HELP = `Replay harness for the Live Meeting Question Prompter

Usage:
  jtba-replay run <transcript> [options]
  jtba-replay rate <result.json>
  jtba-replay report [dir]

Transcripts: .txt ("[mm:ss] Name: text" or "Name: text"), .vtt (Zoom or Teams),
.json (array of {speaker,text,start,end}) or .jsonl (recorded OpenWhispr payloads).

Options for run:
  --me <name>          Your speaker name (default: "Me", or the first speaker)
  --template <id>      ${BUILT_IN_TEMPLATES.map((t) => t.id).join(" | ")} (default: technical)
  --template-file <f>  a template JSON file, or the app's templates.json (with --template <id> to pick one)
  --models <provider>  heuristic (offline, default) | claude | ${PROVIDER_PRESETS.filter((p) => p.kind !== "anthropic").map((p) => p.kind).join(" | ")}
                       claude needs ANTHROPIC_API_KEY or ant auth login; others read their usual key
                       variable (OPENAI_API_KEY, GEMINI_API_KEY, GROQ_API_KEY, ...), or --api-key-env
  --model <id>         Model for every role (other providers need this or the three below)
  --fast-model <id>    Fast loop model (claude default claude-haiku-5-5)
  --slow-model <id>    Slow loop model (claude default claude-sonnet-5-5)
  --brief-model <id>   Brief model (claude default claude-opus-5-5)
  --base-url <url>     Server address for custom (or to override a provider's)
  --api-key-env <var>  Read the API key from this environment variable
  --realtime           Replay on the wall clock (true latency) instead of virtual time
  --speed <n>          With --realtime: playback speed (default 1 = real-time pace)
  --in-person          Treat all speakers as one mic with numbered voices
  --prep <file>        Attach prep material (repeatable)
  --brief              Write the discovery brief and follow-up email after the replay
  --rate               Rate the questions straight after the replay
  --out <dir>          Where results go (default .replay)
  --quiet              Only print the summary
`;

function args(argv: string[]) {
  const pos: string[] = [];
  const flags: Record<string, string | boolean | string[]> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("--")) {
      pos.push(a);
      continue;
    }
    const k = a.slice(2);
    const next = argv[i + 1];
    const takesValue = ["me", "template", "template-file", "models", "speed", "prep", "out", "fast-model", "slow-model", "brief-model", "model", "base-url", "api-key-env"].includes(k);
    if (takesValue && next !== undefined) {
      i++;
      if (k === "prep") flags.prep = [...((flags.prep as string[]) ?? []), next];
      else flags[k] = next;
    } else flags[k] = true;
  }
  return { pos, flags };
}

function fmt(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

async function loadModels(kind: string, f: Record<string, unknown>): Promise<Partial<EngineModels>> {
  if (kind === "heuristic") return {};
  const { AnthropicLlm, OpenAICompatibleLlm, llmModels } = await import("../anthropic.js");
  const pick = (role: "fast" | "slow" | "brief", fallback?: string) => (f[`${role}-model`] as string | undefined) ?? (f.model as string | undefined) ?? fallback;
  let llms: { fast: LlmClient; slow: LlmClient; brief: LlmClient };
  if (kind === "claude" || kind === "anthropic") {
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const keyVar = f["api-key-env"] as string | undefined;
    const client = new Anthropic(keyVar ? { apiKey: process.env[keyVar] } : {});
    const d = preset("anthropic").defaults!;
    llms = {
      fast: new AnthropicLlm({ client, model: pick("fast", d.fast)! }),
      slow: new AnthropicLlm({ client, model: pick("slow", d.slow)! }),
      brief: new AnthropicLlm({ client, model: pick("brief", d.brief)! }),
    };
  } else {
    const p = PROVIDER_PRESETS.find((x) => x.kind === kind);
    if (!p) throw new Error(`Unknown --models "${kind}". Use heuristic, claude, or one of: ${PROVIDER_PRESETS.map((x) => x.kind).join(", ")}`);
    const baseUrl = (f["base-url"] as string | undefined) ?? p.baseUrl;
    if (!baseUrl) throw new Error(`--models ${kind} needs --base-url`);
    const keyVar = (f["api-key-env"] as string | undefined) ?? p.envKey;
    const apiKey = keyVar ? process.env[keyVar] : undefined;
    if (p.needsKey && !apiKey) throw new Error(`Set ${keyVar} (or pass --api-key-env) for --models ${kind}.`);
    const m = (role: "fast" | "slow" | "brief") => {
      const id = pick(role);
      if (!id) throw new Error(`--models ${kind} needs --model <id> (or --fast-model, --slow-model and --brief-model).`);
      return new OpenAICompatibleLlm({ baseUrl, apiKey, model: id, provider: kind });
    };
    llms = { fast: m("fast"), slow: m("slow"), brief: m("brief") };
  }
  const models = llmModels(llms);
  // Preflight with one small call, so a bad key or model fails once and clearly rather than per turn.
  const { DiscoveryMap } = await import("../map.js");
  const template = pickTemplate(f);
  try {
    await models.extractor.extract({
      template,
      map: new DiscoveryMap(template, "preflight", "preflight"),
      turn: { speaker: "them", channel: "system", isMe: false, text: "Hello.", segments: [1], start: 0, end: 1, endedAt: 1 },
      context: [],
      participants: [],
    });
  } catch (err) {
    const hint =
      kind === "claude" || kind === "anthropic"
        ? "Sign in with `ant auth login`, or set ANTHROPIC_API_KEY, then try again."
        : "Check the key, the model id and the server address.";
    throw new Error(`${llms.fast.name} unavailable: ${err instanceof Error ? err.message : String(err)}.\n${hint} Use --models heuristic to run offline.`);
  }
  return models;
}

async function cmdRun(file: string, f: Record<string, string | boolean | string[]>) {
  const src = readFileSync(file, "utf8");
  const transcript = parseTranscript(src, file);
  if (transcript.lines.length === 0) throw new Error(`No transcript lines found in ${file}`);
  const me = (f.me as string) ?? guessMe(transcript.speakers);
  if (!transcript.speakers.some((s) => s.toLowerCase() === me.toLowerCase()) && !transcript.events) {
    console.warn(`Warning: speaker "${me}" not found. Speakers: ${transcript.speakers.join(", ")}`);
  }
  const template = pickTemplate(f);
  const models = await loadModels((f.models as string) ?? "heuristic", f);
  const prep: PrepItem[] = ((f.prep as string[]) ?? []).map((p, i) => ({
    id: `prep_${i}`,
    sessionId: "replay",
    owner: "replay",
    kind: /^https?:/.test(p) ? "url" : "document",
    name: basename(p),
    text: readFileSync(p, "utf8"),
  }));
  const quiet = !!f.quiet;
  const name = basename(file, extname(file));
  if (!quiet) {
    console.log(`Replaying ${file}: ${transcript.lines.length} lines, me = ${me}, template = ${template.id}, models = ${(f.models as string) ?? "heuristic"}`);
  }
  const result = await runReplay({
    name,
    transcript,
    me,
    template,
    models,
    mode: f.realtime ? "realtime" : "instant",
    speed: f.speed ? Number(f.speed) : 1,
    meetingMode: f["in-person"] ? "in_person" : "call",
    prep,
    brief: !!f.brief,
    log: quiet ? undefined : (m, e) => console.error(`  [engine] ${m}${e ? `: ${String(e)}` : ""}`),
    onEvent: quiet || !f.realtime
      ? undefined
      : (e) => {
          if (e.type === "suggestion_state" && (e.data as { state: string }).state === "shown") process.stdout.write("  • question shown\n");
        },
  });
  const out = resolve((f.out as string) ?? ".replay");
  mkdirSync(out, { recursive: true });
  const stamp = result.createdAt.replace(/[:.]/g, "-");
  const path = join(out, `${name}-${stamp}.json`);
  writeFileSync(path, JSON.stringify(result, null, 2));
  if (!quiet) printRun(result);
  if (result.brief) {
    const bp = join(out, `${name}-${stamp}.brief.md`);
    writeFileSync(bp, `${result.brief.markdown}\n---\n\n## Draft follow-up email\n\n\`\`\`\n${result.brief.followUpEmail}\`\`\`\n`);
    console.log(`Brief: ${bp}`);
  }
  console.log(`Result: ${path}`);
  if (f.rate) await cmdRate(path);
}

function printRun(r: ReplayResult) {
  console.log(`\n${r.shown.length} questions shown over ${fmt(r.durationMs)} (${r.turns} turns)`);
  for (const s of r.shown) {
    console.log(`\n  ${fmt(s.shownAtMs)}  ${s.text}`);
    if (s.quote) console.log(`         "${s.quote}"`);
    console.log(`         ${s.type} · ${s.dimensionId}/${s.slotKey} · ${s.state}${s.latencyMs !== undefined ? ` · ${(s.latencyMs / 1000).toFixed(1)}s after turn` : ""}`);
  }
  const rej = Object.entries(r.rejected).map(([k, v]) => `${k} ${v}`).join(", ");
  console.log(`\nStates: ${Object.entries(r.states).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}`);
  if (rej) console.log(`Rejected by the gate: ${rej}`);
  const t = (l: { n: number; medianMs?: number; p90Ms?: number }) =>
    l.n ? `median ${Math.round(l.medianMs!)} ms, p90 ${Math.round(l.p90Ms!)} ms over ${l.n} calls` : "no calls";
  console.log(`Fast loop: ${t(r.loops.fast)}`);
  console.log(`Slow loop: ${t(r.loops.slow)}`);
  console.log(`Coverage: ${r.coverage.map((c) => `${c.name} ${c.status === "answered" ? "●" : c.status === "partial" ? "◐" : "○"}`).join("  ")}`);
}

const KEYS: Record<string, Verdict> = { u: "useful", o: "obvious", w: "wrong", l: "late" };

async function cmdRate(path: string) {
  const r = JSON.parse(readFileSync(path, "utf8")) as ReplayResult;
  const rl = createInterface({ input: stdin, output: stdout });
  console.log(`\nRate ${r.shown.length} questions from ${r.name}: [u]seful [o]bvious [w]rong [l]ate, [s]kip, [q]uit\n`);
  try {
    for (const s of r.shown) {
      if (r.ratings[s.id]) continue;
      console.log("─".repeat(60));
      for (const c of s.context) console.log(`  L${c.seq} ${c.speaker}: ${c.text}`);
      console.log(`\n  → ${s.text}   (${fmt(s.shownAtMs)})`);
      for (;;) {
        const a = (await rl.question("  verdict [u/o/w/l/s/q]: ")).trim().toLowerCase();
        if (a === "q") {
          writeFileSync(path, JSON.stringify(r, null, 2));
          return printSummary([r]);
        }
        if (a === "s") break;
        const v = KEYS[a[0] ?? ""];
        if (v) {
          const note = a.length > 1 ? a.slice(1).trim() : undefined;
          r.ratings[s.id] = { verdict: v, note };
          break;
        }
      }
    }
  } finally {
    rl.close();
  }
  writeFileSync(path, JSON.stringify(r, null, 2));
  printSummary([r]);
}

function printSummary(results: ReplayResult[]) {
  const s = summarise(results);
  const pct = (n?: number) => (n === undefined ? "n/a" : `${n.toFixed(0)}%`);
  console.log(`\nRuns ${s.runs} · shown ${s.shown} · rated ${s.rated}`);
  console.log(`Useful ${s.useful} (${pct(s.usefulPct)}) · obvious ${s.obvious} · wrong ${s.wrong} (${pct(s.wrongPct)}) · late ${s.late}`);
  if (s.medianLatencyMs !== undefined) console.log(`Median turn-end to question: ${(s.medianLatencyMs / 1000).toFixed(1)} s`);
  console.log(s.passesBar ? "Meets the bar for client calls: over 50% useful, 10% or less wrong." : "Below the bar for client calls (needs over 50% useful and 10% or less wrong).");
}

function cmdReport(dir: string) {
  if (!existsSync(dir)) throw new Error(`No results in ${dir}`);
  const results = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as ReplayResult)
    .filter((r) => Object.keys(r.ratings ?? {}).length > 0);
  if (results.length === 0) return console.log(`No rated runs in ${dir}. Rate one with: jtba-replay rate <result.json>`);
  for (const r of results) {
    const s = summarise([r]);
    console.log(`${r.name.padEnd(30)} ${r.models.questioner.padEnd(28)} useful ${s.useful}/${s.rated}  wrong ${s.wrong}`);
  }
  printSummary(results);
}

async function main() {
  const { pos, flags } = args(process.argv.slice(2));
  if (flags.help || pos.length === 0) return console.log(HELP);
  const [cmd, ...rest] = pos;
  if (cmd === "rate") return cmdRate(rest[0] ?? "");
  if (cmd === "report") return cmdReport(rest[0] ?? ".replay");
  if (cmd === "run") return cmdRun(rest[0] ?? "", flags);
  return cmdRun(cmd!, flags);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

/** --template <id>, optionally from --template-file (one template, or the app's templates.json). */
function pickTemplate(f: Record<string, unknown>): Template {
  const file = f["template-file"] as string | undefined;
  if (!file) return getTemplate((f.template as string) ?? "technical");
  const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
  const list = (Array.isArray((raw as { templates?: unknown[] }).templates) ? (raw as { templates: unknown[] }).templates : [raw]).map(validateTemplate);
  if (f.template) return getTemplate(f.template as string, list);
  if (list.length === 1) return list[0]!;
  throw new Error(`${file} has ${list.length} templates; pick one with --template <id>: ${list.map((t) => t.id).join(", ")}`);
}
