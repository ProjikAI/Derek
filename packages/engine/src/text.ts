const STOP = new Set(
  (
    "a an the and or but if of to in on for with at by from as is are was were be been being it its this that these those " +
    "i you we they he she me my your our their us them do does did doing have has had having can could would should will " +
    "shall may might must so just about into over than then there here what which who whom whose when where why how " +
    "not no yes any some all more most very really also too up out off get got going go like think know mean"
  ).split(/\s+/),
);

export function words(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9$%']+/g) ?? [];
}

export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function contentWords(text: string): string[] {
  return words(text)
    .map((w) => w.replace(/'s$/, ""))
    .filter((w) => w.length > 2 && !STOP.has(w))
    .map(stem);
}

/** Crude stemmer: enough to match "integrations" with "integrate". */
function stem(w: string): string {
  return w.replace(/(ations?|ings?|ed|es|s)$/, "").slice(0, 7);
}

/** Overlap coefficient of content words: |A∩B| / min(|A|,|B|). */
export function overlap(a: string, b: string): number {
  const A = new Set(contentWords(a));
  const B = new Set(contentWords(b));
  if (A.size === 0 || B.size === 0) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / Math.min(A.size, B.size);
}

/** Jaccard similarity of content words. */
export function jaccard(a: string, b: string): number {
  const A = new Set(contentWords(a));
  const B = new Set(contentWords(b));
  if (A.size === 0 && B.size === 0) return 1;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / (A.size + B.size - n);
}

export function truncateWords(text: string, max: number): string {
  const w = text.trim().split(/\s+/);
  return w.length <= max ? text.trim() : `${w.slice(0, max).join(" ")}…`;
}

/** The sentence in `text` that contains `needle`, or the start of the text. */
export function sentenceAround(text: string, needle: string, maxChars = 160): string {
  const sentences = text.split(/(?<=[.!?])\s+/);
  const lower = needle.toLowerCase();
  const hit = sentences.find((s) => s.toLowerCase().includes(lower)) ?? sentences[0] ?? text;
  return hit.length > maxChars ? `${hit.slice(0, maxChars - 1)}…` : hit;
}

export function uid(prefix = ""): string {
  const r = Math.random().toString(36).slice(2, 10);
  return `${prefix}${Date.now().toString(36)}${r}`;
}

export function median(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1]! + s[m]!) / 2;
}
