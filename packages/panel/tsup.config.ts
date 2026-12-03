import { defineConfig } from "tsup";

export default defineConfig({
  entry: { index: "src/index.ts" },
  format: ["esm"],
  dts: { compilerOptions: { paths: {} } },
  clean: true,
  sourcemap: true,
  external: ["react", "react-dom", "@just-the-ba/engine"],
});
