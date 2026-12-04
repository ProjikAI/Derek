import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { app } from "electron";
import { BUILT_IN_TEMPLATES, isBuiltInTemplate, mergeTemplates, validateTemplate, type Template } from "@just-the-ba/engine";
import { userFile } from "./settings.js";

/**
 * The user's templates, in userData/templates.json. An entry with a built-in's id is an edit
 * of that built-in ("Reset" removes it); any other id is the user's own template.
 */

export type TemplateSource = "built-in" | "edited" | "custom";
export interface TemplateEntry extends Template {
  source: TemplateSource;
}

function file(): string {
  return userFile("templates.json");
}

function readUser(): Template[] {
  try {
    if (!existsSync(file())) return [];
    const raw = JSON.parse(readFileSync(file(), "utf8")) as { templates?: unknown[] };
    const out: Template[] = [];
    for (const t of raw.templates ?? []) {
      try {
        out.push(validateTemplate(t));
      } catch {
        // skip a damaged entry rather than lose the rest
      }
    }
    return out;
  } catch {
    return [];
  }
}

function writeUser(list: Template[]): void {
  mkdirSync(app.getPath("userData"), { recursive: true });
  const tmp = `${file()}.tmp`;
  writeFileSync(tmp, JSON.stringify({ version: 1, templates: list }, null, 2), { mode: 0o600 });
  renameSync(tmp, file());
}

export function allTemplates(): TemplateEntry[] {
  const user = readUser();
  return mergeTemplates(user).map((t) => ({
    ...t,
    source: isBuiltInTemplate(t.id) ? (user.some((u) => u.id === t.id) ? "edited" : "built-in") : "custom",
  }));
}

export function templateList(): Template[] {
  return mergeTemplates(readUser());
}

/** Save a new or edited template. Returns the saved version. */
export function saveTemplate(input: unknown): TemplateEntry {
  const givenId = (input as { id?: unknown } | null)?.id;
  const t = validateTemplate(input);
  const user = readUser();
  // No id from the editor means a new template (or a duplicate), never an overwrite.
  const isNew = typeof givenId !== "string" || !givenId.trim() || (!user.some((u) => u.id === t.id) && !isBuiltInTemplate(t.id));
  if (isNew) {
    // A new template: make sure its id is not already used.
    const taken = new Set(allTemplates().map((x) => x.id));
    const base = t.id.startsWith("custom_") ? t.id : `custom_${t.id}`;
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
    t.id = id;
  }
  const next = [...user.filter((u) => u.id !== t.id), t];
  writeUser(next);
  return allTemplates().find((x) => x.id === t.id)!;
}

/** Delete one of your templates, or reset an edited built-in to its default. */
export function deleteTemplate(id: string): void {
  writeUser(readUser().filter((t) => t.id !== id));
}

export function defaultTemplate(id: string): Template | undefined {
  return BUILT_IN_TEMPLATES.find((t) => t.id === id);
}
