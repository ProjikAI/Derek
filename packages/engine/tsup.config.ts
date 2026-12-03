import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    anthropic: "src/anthropic.ts",
    "node/index": "src/node/index.ts",
    "replay/cli": "src/replay/cli.ts",
  },
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  sourcemap: true,
  target: "node20",
});
