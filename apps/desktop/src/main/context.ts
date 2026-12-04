// Text from documents attached before a meeting: a client's brief, an RFP, an email thread.
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

export interface ContextDoc {
  name: string;
  text: string;
}

export const CONTEXT_EXTENSIONS = ["pdf", "docx", "txt", "md", "markdown", "csv", "json", "html", "htm", "eml", "vtt", "rtf"];
const MAX_BYTES = 25 * 1024 * 1024;
/** Characters kept per document. The models see less; this bounds what is stored. */
const MAX_CHARS = 200_000;

export async function readContextFile(file: string): Promise<ContextDoc> {
  const name = path.basename(file);
  const ext = path.extname(file).slice(1).toLowerCase();
  if ((await stat(file)).size > MAX_BYTES) throw new Error(`${name} is over 25 MB.`);
  const buf = await readFile(file);
  let text: string;
  if (ext === "pdf") {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    text = (await extractText(pdf, { mergePages: true })).text;
  } else if (ext === "docx") {
    const mammoth = await import("mammoth");
    text = (await mammoth.extractRawText({ buffer: buf })).value;
  } else if (ext === "html" || ext === "htm") {
    text = htmlToText(buf.toString("utf8"));
  } else if (ext === "rtf") {
    text = rtfToText(buf.toString("utf8"));
  } else {
    text = buf.toString("utf8");
  }
  text = tidy(text);
  if (!text) throw new Error(`${name} has no text Derek can read${ext === "pdf" ? " (a scanned PDF is only images)" : ""}.`);
  return { name, text: text.slice(0, MAX_CHARS) };
}

export function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function rtfToText(rtf: string): string {
  return rtf
    .replace(/\\par[d]?/g, "\n")
    .replace(/\{\\\*[^{}]*\}/g, "")
    .replace(/\\'[0-9a-f]{2}/gi, "")
    .replace(/\\[a-z]+-?\d* ?/gi, "")
    .replace(/[{}]/g, "");
}
