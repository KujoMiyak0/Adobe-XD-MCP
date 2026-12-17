import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { connectMCP } from "../scripts/mcp-test-client.mjs";
import { createXDLiveBridge } from "../dist/live.js";
import { auditPrototype, auditStyles } from "../dist/audit.js";
import { compareDocuments } from "../dist/compare.js";

function board(id, children = []) {
  return { type: "artboard", id, name: "Screen " + id, width: 390, height: 844, children };
}
function label(id, text, family = "Inter", size = 16, color = "#111111") {
  return { type: "text", name: "Label", id, text: { rawText: text },
    style: { font: { family, size }, fill: { color } } };
}
function edge(id, destination, action = "artboard-transition") {
  return { id, action, triggerEvent: "tap", properties: { destination } };
}
async function files(t) {
  const previous = process.env.XD_MCP_ALLOWED_ROOTS;
  const root = await mkdtemp(path.join(os.tmpdir(), "xd-audit-"));
  process.env.XD_MCP_ALLOWED_ROOTS = root;
  t.after(async () => {
    if (previous === undefined) delete process.env.XD_MCP_ALLOWED_ROOTS;
    else process.env.XD_MCP_ALLOWED_ROOTS = previous;
    await rm(root, { recursive: true, force: true });
  });
  return async (name, boards, interactions, options = {}) => {
    const zip = new JSZip();
    zip.file("manifest", JSON.stringify({ name }));
    zip.file("artwork.agc", JSON.stringify({ children: boards }));
    if (interactions) zip.file("interactions/interactions.json", JSON.stringify({ interactions, ...options }));
    const file = path.join(root, name + ".xd");
    await writeFile(file, await zip.generateAsync({ type: "nodebuffer" }));
    return file;
  };
}

test("flow audit separates returns, overlays, orphan links, self-loops and unreachable islands", async t => {
  const save = await files(t);
  const boards = [board("a", [label("tap", "Start")]), ...["b", "overlay", "c", "d", "e"].map(id => board(id))];
  const file = await save("flow", boards, {
    tap: [edge("open", "b"), edge("modal", "overlay", "overlay-transition")],
    b: [{ id: "back", action: "artboard-transition", properties: { destinationType: "previous-artboard" } }],
    c: [edge("cycle1", "d")], d: [edge("cycle2", "c")],
    e: [edge("same", "e"), edge("missing", "absent")], gone: [edge("orphan", "b")]
  });
  const scan = await auditPrototype(file, { entryArtboardIds: ["a"], targetArtboardId: "b" });
  assert.equal(scan.summary.unreachable, 3);
  assert.equal(scan.summary.reachable, 3);
  assert.equal(scan.summary.unresolvedLinks, 2);
  assert.equal(scan.summary.noExit, 1);
  assert.equal(scan.summary.overlayOnly, 1);
  assert.equal(scan.summary.backActions, 1);
  assert.equal(scan.summary.selfLoops, 1);
  assert.deepEqual(scan.route.artboardIds, ["a", "b"]);
  assert.deepEqual(scan.route.interactionIds, ["open"]);
  assert.deepEqual(scan.findings.filter(x => x.kind === "no-exit").map(x => x.artboardId), ["e"]);
  const page = await auditPrototype(file, { entryArtboardIds: ["a"], kind: "unreachable", limit: 2 });
  assert.equal(page.total, 3);
  assert.equal(page.nextOffset, 2);
  assert.equal((await auditPrototype(file)).summary.unreachable, null);
  await assert.rejects(auditPrototype(file, { entryArtboardIds: ["missing"] }), /entryArtboardIds/);
  const multi = await auditPrototype(file, { entryArtboardIds: ["a", "c"], targetArtboardId: "e" });
  assert.equal(multi.summary.reachable, 5);
  assert.equal(multi.route, null);
});

test("flow audit has no invented starting page or findings when the archive lacks prototype data", async t => {
  const save = await files(t);
  const file = await save("static", [board("a")]);
  const scan = await auditPrototype(file, { entryArtboardIds: ["a"] });
  assert.equal(scan.hasInteractionData, false);
  assert.equal(scan.summary.unreachable, null);
  assert.equal(scan.summary.noExit, null);
  assert.deepEqual(scan.findings, []);
});

test("flow audit ignores disabled navigation and supports saved flow start IDs", async t => {
  const save = await files(t);
  const a = board("a");
  a.meta = { ux: { interactions: [{ guid: "off", enabled: false }] } };
  const file = await save("disabled", [a, board("b"), board("c")],
    { a: [edge("off", "b"), edge("active", "c")] }, { flows: [{ homeArtboard: "a" }] });
  const scan = await auditPrototype(file);
  assert.equal(scan.entrySource, "document");
  assert.equal(scan.summary.disabledLinks, 1);
  assert.deepEqual(scan.findings.filter(x => x.kind === "unreachable").map(x => x.artboardId), ["b"]);
});

test("style audit counts each font and paint once per role, uses mixed runs, and separates rare values from violations", async t => {
  const save = await files(t);
  const mixed = label("mixed", "mixed");
  mixed.meta = { ux: { rangedStyles: [{ fontFamily: "Inter", fontSize: 16 }, { fontFamily: "Other", fontSize: 13 }] } };
  const hidden = { id: "transparent", type: "shape", style: { fill: { color: { alpha: 0, value: { r: 220, g: 0, b: 0 } } } } };
  const file = await save("styles", [board("a", [mixed, label("x", "x", "Inter", 16, "#111"), hidden]),
    board("b", [label("new", "New", "Inter", 17, "#ABC")])]);
  const result = await auditStyles(file);
  assert.equal(result.summary.violatingValues, 0);
  assert.equal(result.summary.textLayers, 3);
  assert.equal(result.summary.colorCount, 2);
  assert.equal(result.entries.find(x => x.value === "Inter").occurrences, 3);
  assert.equal(result.entries.find(x => x.value === "#111111").occurrences, 2);
  assert.equal(result.entries.find(x => x.value === "Other").rare, true);
  const strict = await auditStyles(file, { allowedFontFamilies: ["inter"], allowedFontSizes: [16, 17],
    allowedColors: ["#111111"], filter: "violations" });
  assert.equal(strict.total, 3);
  assert.deepEqual(new Set(strict.entries.map(x => x.value)), new Set(["Other", 13, "#AABBCC"]));
  assert.equal(strict.entries.find(x => x.value === 13).examples[0].layerId, "mixed");
  const scoped = await auditStyles(file, { artboardId: "b", kind: "color" });
  assert.equal(scoped.total, 1);
  assert.equal(scoped.entries[0].value, "#AABBCC");
  await assert.rejects(auditStyles(file, { artboardId: "nonexistent" }), /artboardId/);
});

test("version comparison catches stable-ID renames, moved nodes, changed text, link retargets and additions", async t => {
  const save = await files(t);
  const old = await save("old", [board("a", [label("x", "Before"), label("gone", "Removed")]), board("b")],
    { x: [edge("link", "b")] });
  const newDoc = await save("new", [{ ...board("a"), name: "Renamed" }, board("b", [label("x", "After")]),
    board("c", [label("z", "Added")])], { x: [edge("link", "c")] });
  const before = await readFile(old);
  const diff = await compareDocuments(old, newDoc);
  assert.equal(diff.summary.artboards.added, 1);
  assert.equal(diff.summary.artboards.modified, 1);
  assert.equal(diff.summary.layers.added, 1);
  assert.equal(diff.summary.layers.removed, 1);
  assert.equal(diff.summary.layers.modified, 1);
  assert.equal(diff.summary.text.modified, 1);
  assert.equal(diff.summary.interactions.modified, 1);
  const changed = diff.changes.find(c => c.id === "x");
  assert.ok(changed.changedFields.includes("artboardId"));
  assert.equal(changed.before.text, "Before");
  assert.equal(changed.after.text, "After");
  assert.ok(diff.changes.find(c => c.id === "link").changedFields.includes("destinationId"));
  const texts = await compareDocuments(old, newDoc, { category: "text", change: "modified" });
  assert.equal(texts.total, 1);
  const page = await compareDocuments(old, newDoc, { limit: 2 });
  assert.equal(page.nextOffset, 2);
  assert.equal((await compareDocuments(old, old)).total, 0);
  assert.deepEqual(await readFile(old), before);
});

test("repeated sync GUIDs cannot overwrite entries on different boards", async t => {
  const save = await files(t);
  const sync = value => ({ type: "syncRef", guid: "same", syncSourceGuid: value });
  const old = await save("old", [board("a", [sync("initial")]), board("b", [sync("stable")])]);
  const next = await save("new", [board("b", [sync("stable")]), board("a", [sync("changed")])]);
  const diff = await compareDocuments(old, next);
  assert.equal(diff.total, 1);
  assert.equal(diff.changes[0].artboardId, "a");
  assert.ok(diff.changes[0].changedFields.includes("syncSourceGuid"));
  assert.ok(diff.diagnostics.duplicateIdGroups > 0);
});

test("all three analysis tools run over stdio without an open XD panel", async t => {
  const save = await files(t);
  const file = await save("base", [board("a", [label("label", "Hello")]), board("b")], { label: [edge("ab", "b")] });
  const bridge = createXDLiveBridge({ port: 0, token: "audit-test" });
  await bridge.start();
  t.after(() => bridge.close());
  const client = await connectMCP(t, bridge.port, "audit-test");
  const flow = await client.call("xd_audit_prototype", { path: file, entryArtboardIds: ["a"] });
  assert.equal(flow.structuredContent.summary.reachable, 2);
  const compare = await client.call("xd_compare_documents", { beforePath: file, afterPath: file });
  assert.equal(compare.structuredContent.total, 0);
  const styles = await client.call("xd_audit_styles", { path: file, allowedFontSizes: [12], filter: "violations" });
  assert.equal(styles.structuredContent.total, 1);
  assert.equal(bridge.getStatus().pending, 0);
});

test("compare reads are restricted independently for both document paths", async t => {
  const save = await files(t);
  const inside = await save("in", [board("a")]);
  const other = await save("out", [board("b")]);
  const { mkdir, rename } = await import("node:fs/promises");
  const sub = path.join(path.dirname(inside), "allowed");
  await mkdir(sub);
  const allowed = path.join(sub, "in.xd");
  await rename(inside, allowed);
  process.env.XD_MCP_ALLOWED_ROOTS = sub;
  await assert.rejects(compareDocuments(allowed, other), /outside the allowed roots/);
  await assert.rejects(compareDocuments(other, allowed), /outside the allowed roots/);
  await assert.rejects(auditStyles(other), /outside the allowed roots/);
  await assert.rejects(auditPrototype(other), /outside the allowed roots/);
});

test("version filtering compares full long strings and transition timing before preview truncation", async t => {
  const save = await files(t);
  const prefix = "a".repeat(400);
  const old = await save("first", [board("a", [label("x", prefix + "b")]), board("b")],
    { x: [{ ...edge("tap", "b"), properties: { destination: "b", duration: 0.2 } }] });
  const next = await save("second", [board("a", [label("x", prefix + "c")]), board("b")],
    { x: [{ ...edge("tap", "b"), properties: { destination: "b", duration: 0.4 } }] });
  const diff = await compareDocuments(old, next, { artboardId: "a" });
  assert.equal(diff.summary.text.modified, 1);
  assert.equal(diff.summary.interactions.modified, 1);
  assert.ok(diff.changes.find(c => c.id === "x").before.text.length <= 241);
  assert.deepEqual(diff.changes.find(c => c.id === "tap").changedFields, ["duration"]);
  assert.equal((await compareDocuments(old, next, { artboardId: "b" })).total, 0);
  await assert.rejects(compareDocuments(old, next, { artboardId: "gone" }), /artboardId/);
});

test("style filters distinguish disabled and transparent strokes and a low frequency threshold of zero", async t => {
  const save = await files(t);
  const file = await save("color", [board("a", [
    { id: "r", type: "shape", fill: "#FF0000", stroke: "#FF0000" },
    { id: "s", type: "shape", fill: "#11223300", stroke: "#113355", strokeEnabled: false }
  ])]);
  const stats = await auditStyles(file, { allowedColors: ["#f00"], rareMaxOccurrences: 0 });
  assert.equal(stats.summary.violatingValues, 0);
  assert.equal(stats.summary.rareValues, 0);
  assert.equal(stats.total, 1);
  assert.equal(stats.entries[0].occurrences, 2);
});
