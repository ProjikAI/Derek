import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Self-contained renderer bundle for the ask-next and brief windows, so the fork needs no change
// to OpenWhispr's own Vite config. Output: ./dist/index.html, loaded with BrowserWindow.loadFile.
export default defineConfig({
  root: r("."),
  base: "./",
  plugins: [react()],
  resolve: {
    alias: {
      "@just-the-ba/engine": r("../../../../../packages/engine/src/index.ts"),
      "@just-the-ba/panel/src/panel.css": r("../../../../../packages/panel/src/panel.css"),
      "@just-the-ba/panel": r("../../../../../packages/panel/src/index.ts"),
    },
  },
  build: { outDir: r("dist"), emptyOutDir: true },
});
