import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { catalog } from "../dist/figma/tools.js";

test("Every planned XD ↔ Figma feature has an executable workflow, a usage hint and a named behavior test", async () => {
  const folder = new URL("./", import.meta.url);
  const list = (await readdir(folder)).filter((p) => /^figma-.*\.test\.mjs$/.test(p));
  const names = [];
  for (const file of list) {
    const text = await readFile(new URL(file, folder), "utf8");
    for (const test of text.matchAll(/test\(\s*"([^"]+)"/g)) names.push(test[1]);
  }
  const covered = new Set(names.flatMap((name) => name.match(/\b[A-J]\d{2}\b/g) || []));
  const index = await readFile(new URL("../docs/figma-features.md", import.meta.url), "utf8");
  assert.equal(catalog.length, 130);
  assert.equal(catalog.filter((r) => r.experimental).length, 15);
  assert.equal(catalog.filter((r) => r.priority).length, 16);
  assert.equal(new Set(catalog.map((r) => r.id)).size, catalog.length);
  for (const row of catalog) {
    assert.ok(row.tool.startsWith("xd_figma_") && row.usage.length > 3, row.id);
    assert.ok(covered.has(row.id), "Missing assertions for " + row.id);
    assert.ok(index.includes("| " + row.id + " | " + row.title + " |"), "Missing index item " + row.id);
  }
});
