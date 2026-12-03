import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const engineSrc = fileURLToPath(new URL("../engine/src/index.ts", import.meta.url));

// Dev server and static build for the browser demo. The engine is used from source.
export default defineConfig({
  root: "demo",
  base: "./",
  plugins: [react()],
  resolve: { alias: { "@just-the-ba/engine": engineSrc } },
  server: { fs: { allow: ["../.."] } },
  build: { outDir: "../dist-demo", emptyOutDir: true },
});
