// Generate two small, self-contained synthetic inputs for the offline examples.
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fixture, linked } from "./figma-fixture.mjs";
import { buildPackage } from "../dist/figma/package.js";
if (!process.argv[2]) throw Error("Supply a new directory in an allowed folder.");
const dir = resolve(process.argv[2]);
const d = fixture(),
  f = linked(d);
const { package: pkg } = await buildPackage(
  d,
  {},
  {
    autoLayout: true,
    autoThemes: true,
    autoConstraints: true,
    settings: { styles: true, overview: true, review: true, numericVariables: true, compareLayout: true },
  }
);
await mkdir(dir);
for (const [name, value] of Object.entries({ source: d, target: f, "demo-package": pkg })) {
  await writeFile(join(dir, name + ".json"), JSON.stringify(value) + "\n", { flag: "wx" });
}
console.log("Generated offline examples in", dir);
