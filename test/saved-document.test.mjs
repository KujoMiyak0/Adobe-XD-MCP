
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import JSZip from "jszip";
import * as xd from "../dist/xd.js";

async function fixture(t, children, entries = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "xd-mcp-document-"));
  const oldRoots = process.env.XD_MCP_ALLOWED_ROOTS;
  process.env.XD_MCP_ALLOWED_ROOTS = root;
  t.after(async () => {
    if (oldRoots === undefined) delete process.env.XD_MCP_ALLOWED_ROOTS;
    else process.env.XD_MCP_ALLOWED_ROOTS = oldRoots;
    await rm(root, { recursive: true, force: true });
  });
  const zip = new JSZip();
  for (const [key, data] of Object.entries({ manifest: { name: "Demo" }, "artwork.agc": { children }, ...entries })) {
    zip.file(key, JSON.stringify(data));
  }
  const file = path.join(root, "demo.xd");
  await writeFile(file, await zip.generateAsync({ type: "nodebuffer" }));
  return file;
}

const text = { type: "text", id: "txt", text: { rawText: "Continue 下一页" }, name: "Label",
  style: { fill: { color: { mode: "RGB", value: { r: 1, g: 40, b: 100 } } } } };
const nested = { type: "group", id: "group", group: { children: [text] } };
const a = { type: "artboard", id: "a", name: "Phone", children: [nested] };
const b = { type: "artboard", id: "b", name: "Detail", children: [] };

test("XD groups contribute descendants, stable page offsets and each RGB paint exactly once", async t => {
  const file = await fixture(t, [a, b]);
  const doc = await xd.inspectXDFile(file);
  assert.equal(doc.artboards[0].elementCount, 2);
  assert.deepEqual(doc.colors, [{ value: "#012864", occurrences: 1 }]);
  const page = await xd.listXDLayerSummaries(file, undefined, 8, 1, { offset: 1 });
  assert.equal(page.total, 4);
  assert.equal(page.layers[0].id, "group");
  assert.equal(page.layers[0].childCount, 1);
  assert.equal(page.layers[0].artboardId, "a");
  assert.equal(page.layers[0].parentId, "a");
  assert.equal(page.nextOffset, 2);
  assert.equal((await xd.listXDLayerSummaries(file, "Phone", 1)).total, 2);
  const found = await xd.listXDLayerSummaries(file, undefined, 8, 10, { query: "CONTINUE" });
  assert.equal(found.total, 1);
  assert.equal(found.layers[0].depth, 2);
  assert.equal(found.hasMore, false);
  assert.equal(found.nextOffset, null);
});

test("duplicate board names can be disambiguated by id", async t => {
  const file = await fixture(t, [a, { ...b, name: "Phone" }]);
  await assert.rejects(xd.listXDLayerSummaries(file, "Phone"), /artboardId/);
  const page = await xd.listXDLayerSummaries(file, undefined, 8, 1, { artboardId: "b" });
  assert.equal(page.layers[0].id, "b");
  assert.equal(page.total, 1);
  await assert.rejects(xd.extractXDText(file, "Other", { artboardId: "a" }), /not found/);
});

test("text pagination counts matches beyond the old 10,000 node cutoff", async t => {
  const shapes = Array.from({ length: 10001 }, (_, i) => ({ type: "shape", id: String(i) }));
  const file = await fixture(t, [{ ...a, children: [...shapes, nested, { ...text, id: "last" }] }]);
  const first = await xd.extractXDText(file, undefined, { query: "下一页", limit: 1 });
  assert.equal(first.textCount, 2);
  assert.equal(first.nextOffset, 1);
  assert.equal(first.textLayers[0].id, "txt");
  const second = await xd.extractXDText(file, "Phone", { offset: 1, limit: 1 });
  assert.equal(second.textLayers[0].id, "last");
  assert.equal(second.hasMore, false);
});

test("saved interactions distinguish board destinations, back navigation and component state ids", async t => {
  const links = { interactions: {
    txt: [
      { id: "open", action: "overlay-transition", triggerEvent: "tap", properties: { destination: "b" } },
      { id: "back", action: "artboard-transition", properties: { destinationType: "previous-artboard" } },
      { id: "broken", action: "artboard-transition", properties: { destination: "gone" } }
    ],
    hit: [{ id: "toggle", action: "state-transition", properties: { destination: "on" } }],
    missing: [{ id: "orphan", action: "artboard-transition", properties: { destination: "a" } }]
  }};
  const symbol = { id: "switch", name: "Switch", group: { children: [{ id: "hit", name: "Knob" }] },
    meta: { ux: { stateId: "off", states: [{ id: "state", name: "Enabled", meta: { ux: { stateId: "on" } } }] } } };
  const file = await fixture(t, [a, b], {
    "interactions/interactions.json": links,
    "resources/graphics/graphicContent.agc": { resources: { meta: { ux: { symbols: [symbol] } } } }
  });
  const result = await xd.listXDInteractions(file, { limit: 2 });
  assert.equal(result.total, 5);
  assert.equal(result.issueCount, 2);
  assert.equal(result.nextOffset, 2);
  assert.equal(result.interactions[0].destinationName, "Detail");
  assert.equal(result.interactions[0].artboardId, "a");
  assert.deepEqual(result.interactions[1].issues, []);
  const state = await xd.listXDInteractions(file, { action: "state-transition" });
  assert.equal(state.interactions[0].destinationName, "Enabled");
  assert.equal(state.interactions[0].componentName, "Switch");
  assert.equal(state.issueCount, 0);
  const missing = await xd.listXDInteractions(file, { issuesOnly: true });
  assert.deepEqual(missing.interactions.map(x => x.id), ["broken", "orphan"]);
  assert.equal((await xd.listXDInteractions(file, { artboardId: "a", destinationId: "b" })).total, 1);
});

test("no interaction archive is distinct from a malformed interaction archive", async t => {
  const empty = await fixture(t, [a]);
  assert.equal((await xd.listXDInteractions(empty)).hasInteractionData, false);
  const invalid = await fixture(t, [a], { "interactions/interactions.json": { interactions: [] } });
  await assert.rejects(xd.listXDInteractions(invalid), /interactions/);
});

test("components distinguish master placements, other instances and sync references", async t => {
  const definition = { id: "main", name: "Icon", meta: { ux: { symbolId: "sym", stateId: "base",
    states: [{ id: "alt", name: "Active", meta: { ux: { stateId: "on" } } }] } } };
  const placed = isMaster => ({ type: "group", id: isMaster ? "m" : "i", meta: { ux: { symbolId: "sym", isMaster } } });
  const sync = { type: "syncRef", guid: "ref", syncSourceGuid: "original" };
  const file = await fixture(t, [{ ...a, children: [placed(true), sync] }, { ...b, children: [placed(false)] }], {
    "resources/graphics/graphicContent.agc": { resources: { meta: { ux: { symbols: [definition] } } } }
  });
  const result = await xd.listXDComponents(file, { query: "ico" });
  assert.equal(result.components[0].stateCount, 2);
  assert.equal(result.components[0].states[1].id, "on");
  assert.equal(result.components[0].artboardCount, 2);
  assert.equal(result.components[0].masterCount, 1);
  assert.equal(result.components[0].instanceCount, 1);
  const filtered = await xd.listXDComponents(file, { artboardId: "b" });
  assert.equal(filtered.components[0].masterCount, 0);
  const page = await xd.listXDLayerSummaries(file, "Phone");
  assert.equal(page.layers[1].isMaster, true);
  assert.equal(page.layers[2].id, "ref");
  assert.equal(page.layers[2].syncSourceGuid, "original");
});
