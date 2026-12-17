// Optional. Create a separate local plugin folder using an ID assigned by Figma.
// Usage: node scripts/prepare-figma.mjs <new-manifest.json-or-id> <new-directory>
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
export async function prepareFigmaPlugin(identity, destination) {
  if (!identity || !destination)
    throw Error("Supply a Figma-assigned plugin ID or manifest, and a new output directory.");
  const id = /^[0-9]+$/.test(identity)
    ? identity
    : JSON.parse((await readFile(resolve(identity), "utf8")).replace(/^\uFEFF/, "")).id;
  if (typeof id !== "string" || !/^[1-9]\d{4,29}$/.test(id))
    throw Error("Expected a numeric plugin ID string assigned by Figma.");
  const input = fileURLToPath(new URL("../figma-plugin/", import.meta.url));
  const manifest = JSON.parse(await readFile(join(input, "manifest.json"), "utf8"));
  const artifacts = new Map([["manifest.json", JSON.stringify({ ...manifest, id }, null, 2) + "\n"]]);
  for (const name of ["code.js", "ui.html"]) artifacts.set(name, await readFile(join(input, name)));
  const dir = resolve(destination);
  await mkdir(dir);
  for (const [name, data] of artifacts) await writeFile(join(dir, name), data, { flag: "wx" });
  return join(dir, "manifest.json");
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(await prepareFigmaPlugin(process.argv[2], process.argv[3]));
}
