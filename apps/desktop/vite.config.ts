import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Renderer for every window (control, panel, brief, capture), chosen by URL hash.
export default defineConfig({
  root: r("src/renderer"),
  base: "./",
  plugins: [react()],
  resolve: {
    alias: {
      "@just-the-ba/engine": r("../../packages/engine/src/index.ts"),
      "@just-the-ba/panel/styles.css": r("../../packages/panel/src/panel.css"),
      "@just-the-ba/panel": r("../../packages/panel/src/index.ts"),
    },
    dedupe: ["react", "react-dom"],
  },
  build: { outDir: r("dist/renderer"), emptyOutDir: true, target: "chrome130" },
});
