import { defineConfig } from "tsup";
import { fileURLToPath } from "node:url";

const engine = (p: string) => fileURLToPath(new URL(`../../packages/engine/src/${p}`, import.meta.url));

// Main process and preload, bundled with every dependency except Electron itself, so the
// packaged app needs no node_modules.
export default defineConfig({
  entry: { main: "src/main/index.ts", preload: "src/main/preload.ts" },
  format: ["cjs"],
  outExtension: () => ({ js: ".cjs" }),
  platform: "node",
  target: "node22",
  sourcemap: true,
  clean: false,
  external: ["electron"],
  noExternal: [/^(?!electron$).*/],
  esbuildOptions(o) {
    o.alias = {
      "@just-the-ba/engine/anthropic": engine("anthropic.ts"),
      "@just-the-ba/engine/node": engine("node/index.ts"),
      "@just-the-ba/engine": engine("index.ts"),
    };
  },
});
