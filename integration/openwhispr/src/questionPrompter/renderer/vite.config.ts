import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

// Find the Just-the-BA checkout. This file runs from two places: inside Just-the-BA itself, and
// copied into an OpenWhispr checkout. Order: JTBA_DIR, the folder the installed engine links to,
// this file's home in Just-the-BA, then a sibling folder named Just-the-BA.
function findJustTheBa(): string {
  const isRepo = (dir: string) => existsSync(path.join(dir, "packages/panel/src/index.ts"));
  const candidates: string[] = [];
  if (process.env.JTBA_DIR) candidates.push(path.resolve(process.env.JTBA_DIR));
  for (const base of [process.cwd(), path.resolve(here, "../../..")]) {
    const linked = path.join(base, "node_modules/@just-the-ba/engine");
    if (existsSync(linked)) candidates.push(path.resolve(realpathSync(linked), "../.."));
  }
  candidates.push(path.resolve(here, "../../../../.."));
  candidates.push(path.resolve(process.cwd(), "../Just-the-BA"));
  const found = candidates.find(isRepo);
  if (!found) {
    throw new Error(
      "Cannot find the Just-the-BA checkout. Set JTBA_DIR to its folder, e.g.\n" +
        "  JTBA_DIR=../Just-the-BA npx vite build --config src/questionPrompter/renderer/vite.config.ts\n" +
        `Looked in:\n  ${candidates.join("\n  ")}`,
    );
  }
  return found;
}

const jtba = findJustTheBa();

// Self-contained renderer bundle for the ask-next and brief windows, so the fork needs no change
// to OpenWhispr's own Vite config. Output: ./dist/index.html, loaded with BrowserWindow.loadFile.
export default defineConfig({
  root: here,
  base: "./",
  plugins: [react()],
  resolve: {
    alias: {
      "@just-the-ba/engine": path.join(jtba, "packages/engine/src/index.ts"),
      "@just-the-ba/panel/src/panel.css": path.join(jtba, "packages/panel/src/panel.css"),
      "@just-the-ba/panel": path.join(jtba, "packages/panel/src/index.ts"),
    },
    // The panel source lives in another checkout; make it use this app's single copy of React.
    dedupe: ["react", "react-dom"],
  },
  server: { fs: { allow: [here, jtba] } },
  build: { outDir: path.join(here, "dist"), emptyOutDir: true },
});
