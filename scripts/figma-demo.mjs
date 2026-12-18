// Generate two small, self-contained synthetic inputs for the offline examples.
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fixture, linked } from "./figma-fixture.mjs";
import { buildPackage } from "../dist/figma/package.js";
if (!process.argv[2]) throw Error("Supply a new directory in an allowed folder.");
const dir = resolve(process.argv[2]);
const d = fixture();
// The demo's instance property mirrors its explicit text override.
for (const n of d.nodes) {
  if (n.main === "def-off" && n.overrides) n.overrides.Title = "Custom";
  // Keep the hidden example label on the same dark text token as the visible rows.
  if (n.id === "dark-private") n.fill = d.nodes.find((row) => row.id === "dark-row0").fill;
  if (n.id === "left") n.text = "Back";
  // A centered overlay must not put its hover-to-return hotspot under the pointer that opened it.
  if (n.id === "gradient") n.y = 400;
  if (n.id === "light-label" || n.id === "dark-label") {
    n.fill = "#F9FAFF";
    for (const span of n.runs) span.fill = n.fill;
  }
}
// Give people time to try the overlay before the example advances on its own.
for (const w of d.wires) if (w.trigger === "AFTER_TIMEOUT") w.delay = 10;
const f = linked(d);
const { package: pkg } = await buildPackage(
  d,
  {},
  {
    autoLayout: true,
    autoThemes: true,
    autoConstraints: true,
    settings: {
      styles: true,
      overview: true,
      review: true,
      numericVariables: true,
      compareLayout: true,
      props: { "label-off": { name: "Title", kind: "TEXT" } },
    },
  }
);
await mkdir(dir);
for (const [name, value] of Object.entries({ source: d, target: f, "demo-package": pkg })) {
  await writeFile(join(dir, name + ".json"), JSON.stringify(value) + "\n", { flag: "wx" });
}
console.log("Generated offline examples in", dir);
