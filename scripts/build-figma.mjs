import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
await build({
  absWorkingDir: root,
  entryPoints: ["figma-plugin/main.ts"],
  outfile: "figma-plugin/code.js",
  target: "es2017",
  format: "iife",
  platform: "neutral",
  charset: "utf8",
  legalComments: "none",
  bundle: true,
  logLevel: "warning",
});
