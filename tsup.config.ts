import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm", "cjs"],
  dts: true,
  sourcemap: true,
  clean: true,
  target: "es2022",
  // ws and the Node built-ins load only when used, so the library also runs in edge runtimes
  external: ["ws", "node:fs/promises", "node:path"],
});
