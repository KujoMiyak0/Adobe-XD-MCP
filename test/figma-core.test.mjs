import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { fixture, folder, imageBytes, linked, makeXD } from "../scripts/figma-fixture.mjs";
import { fromXD } from "../dist/figma/from-xd.js";
import { snapshot, restSnapshot } from "../dist/figma/from-figma.js";
import { handoff, inspect, select } from "../dist/figma/scope.js";
import { buildPackage } from "../dist/figma/package.js";
import { checkSnapshot, indexDoc } from "../dist/figma/model.js";
import {
  components,
  fonts,
  layouts,
  resolveVariables,
  responsive,
  themes,
  typography,
} from "../dist/figma/design.js";
import { vectorGeometry } from "../dist/figma/geometry.js";
import { prototype, compareFlows } from "../dist/figma/prototype.js";
import { digest, readJSON, saveJSON } from "../dist/figma/files.js";

test("A01 A04 G12 reads real ZIP structures, sync references, path units and original assets without mutating XD", async (t) => {
  const dir = await folder(t),
    p = await makeXD(dir("demo.xd")),
    before = digest(await fs.readFile(p));
  const d = await fromXD(p, true),
    ix = indexDoc(d),
    r = inspect(d);
  assert.equal(ix.boards.length, 1);
  assert.equal(d.expandedRefs, 1);
  assert.equal(r.summary.warningCount, 0);
  assert.equal(ix.by.get("ref-1").text, "X");
  assert.equal(ix.by.get("inst").main, "def");
  assert.equal(ix.by.get("body").fill, "#01000180");
  assert.equal(ix.by.get("mark").x, 4);
  assert.equal(ix.by.get("mark").width, 8);
  assert.equal(ix.by.get("mark").height, 4);
  assert.equal(d.wires[0].action, "BACK");
  assert.deepEqual(d.starts, ["light"]);
  const result = await buildPackage(d);
  const dest = dir("pack.json");
  await saveJSON(dest, result.package);
  assert.equal((await snapshot(dest)).nodes.length, d.nodes.length);
  assert.equal(d.assets.img.digest, digest(imageBytes()));
  assert.equal(before, digest(await fs.readFile(p)));
  await assert.rejects(saveJSON(dest, result.package), /exists/);
  await assert.rejects(saveJSON(dir("../not-allowed.json"), {}), /outside/);
  await assert.rejects(saveJSON(p, {}), /Expected/);
  const broken = structuredClone(d);
  broken.assets.img.digest = "changed";
  await saveJSON(dir("broken.json"), broken);
  await assert.rejects(snapshot(dir("broken.json")), /mismatch/);
  await fs.writeFile(dir("bad.json"), '{"__proto__":{"tainted":true}}');
  await assert.rejects(readJSON(dir("bad.json")), /Unsafe/);
  assert.throws(() => restSnapshot({ fake: true }), /Expected/);
  assert.throws(() => checkSnapshot({ ...d, nodes: [...d.nodes, d.nodes[0]] }), /Duplicate/);
  assert.throws(() => checkSnapshot({ ...d, nodes: [ix.by.get("mark")] }), /parent/);
});
test("A02 A03 A05 A07 A08 scoped dependencies, privacy, trial choices and root-preserving batches", () => {
  const d = fixture(),
    r = inspect(d, 12, 1000000);
  assert.equal(r.summary.boards, 3);
  assert.equal(r.summary.pilot.light, "light");
  assert.equal(r.summary.pilot.dark, "dark");
  assert.equal(r.summary.pilot.overlay, "light");
  assert.equal(r.summary.risks.hidden, 2);
  assert.equal(r.summary.risks["possible-private-text"], 2);
  assert.ok(r.batches.length > 2);
  assert.ok(r.batches.some((b) => b.oversize));
  assert.equal(r.batches.flatMap((b) => b.roots).length, r.entries.length);
  const selected = select(d, { boards: ["Inbox_Light"], follow: 0, excludeHidden: true, excludeAssets: ["logo"] });
  assert.ok(selected.added.includes("def-off"));
  assert.ok(selected.external.length > 0);
  assert.ok(!selected.view.assets.logo);
  const restricted = fixture();
  indexDoc(restricted).by.get("light-list").visible = false;
  assert.throws(() => select(restricted, { ids: ["light-row0"], excludeHidden: true }), /Empty/);
  assert.deepEqual(Object.keys(select(restricted, { excludeAssets: ["logo"] }).view.assets), []);
  assert.ok(!indexDoc(selected.view).by.has("light-private"));
  assert.ok(!indexDoc(selected.view).by.has("sheet"));
  assert.ok(indexDoc(select(d, { ids: ["light"], follow: 1 }).view).by.has("sheet"));
  assert.equal(select(d, { paths: ["Inbox_Light / CTA / Action"] }).view.nodes[0].id, "light-label");
  assert.throws(() => select(d, { ids: ["invalid"] }), /Unknown/);
  assert.throws(() => select(d, { exclude: ["missing"] }), /Unknown/);
});
test("A09 A12 B12 C08 chooses approved local fallbacks, explains routes and deduplicates identical images", async (t) => {
  const dir = await folder(t),
    d = fixture();
  await fs.writeFile(dir("preview.png"), imageBytes(12));
  const packed = await buildPackage(
    d,
    {},
    { settings: { strategy: "visual" }, fallbacks: { gradient: dir("preview.png") } }
  );
  assert.equal(packed.summary.deduplicated, 1);
  assert.equal(indexDoc(packed.package.document).by.get("dark-pic").asset, "logo");
  const alt = indexDoc(packed.package.document).by.get("gradient").fallback;
  assert.ok(alt && packed.package.document.assets[alt].data);
  assert.ok(handoff(d, "reuse").guidance.includes("library"));
  assert.ok(handoff(d).remote.length >= 2 && handoff(d).local.length >= 2);
  await assert.rejects(
    buildPackage(d, { ids: ["light"] }, { fallbacks: { gradient: dir("preview.png") } }),
    /outside/
  );
  assert.equal(indexDoc(d).by.get("dark-pic").asset, "copy");
});
test("B08 supports editable curves including internal extrema and rejects malformed paths", () => {
  const v = vectorGeometry("M 10 10 C 10 110 110 110 110 10 Z");
  assert.equal(v.width, 100);
  assert.equal(v.height, 75);
  assert.ok(v.path.startsWith("M 0 0 C"));
  assert.ok(vectorGeometry("M 1 3 a 6 6 0 1 1 7 0").path.includes("C"));
  assert.throws(() => vectorGeometry("M nope"));
});
test("C02 C06 D01 D04 D05 D08 D12 maps fonts and units and only proposes layouts when supported", () => {
  const d = fixture();
  const ff = fonts(d, ["Inter / Regular"]);
  assert.equal(ff.find((f) => f.name === "Inter / Bold").available, false);
  assert.ok(ff.find((f) => f.name === "Inter / Regular").available);
  const heading = d.nodes.find((n) => n.id === "light-label");
  heading.tracking = 10;
  const type = typography(d).rows.find((n) => n.id === heading.id);
  assert.equal(type.letterSpacingPx, 1.6);
  assert.equal(type.lineHeightPercent, 137.5);
  const a = layouts(d);
  assert.equal(a.suggested["light-list"].gap, 10);
  assert.equal(a.suggested["sheet-header"].distribute, true);
  assert.equal(a.constraints.right[0], "MAX");
  assert.equal(layouts(d, ["light-list"]).suggested["light-list"], undefined);
  const demo = fixture(),
    n = indexDoc(demo).by;
  n.get("light").name = "Inbox_320";
  n.get("dark").name = "Inbox_680";
  n.get("dark").width = 680;
  n.get("dark-nav").width = 680;
  const rules = responsive(demo)[0].rules;
  assert.ok(rules.some((q) => q.source === "light-nav" && q.rule === "fill"));
});
test("E01 E02 E08 E13 E15 G06 G07 finds component candidates, divergent themes and broken aliases", () => {
  const d = fixture(),
    target = linked(d),
    c = components(d, target);
  assert.ok(c.repeat.some((g) => g.ids.includes("dark-button") && g.ids.includes("light-button")));
  assert.ok(c.definitions.some((n) => n.candidates[0]?.score >= 90));
  assert.ok(c.instances.every((i) => !i.missing));
  const initial = themes(d);
  assert.equal(initial.pairs.length, 1);
  assert.equal(initial.pairs[0].review, false);
  assert.ok(initial.exceptions.some((e) => e.color === "#202030"));
  d.nodes.find((n) => n.id === "dark-row0").text = "Other";
  assert.ok(themes(d).pairs[0].review);
  d.variables = [
    { id: "fg", name: "Foreground", values: { Light: { alias: "ink" }, Dark: "#FFFFFF" } },
    { id: "ink", name: "Ink", values: { base: "#000000" } },
  ];
  d.nodes[0].variable = "fg";
  assert.equal(resolveVariables(d, "Light").bindings[0].value, "#000000");
  assert.equal(resolveVariables(d, "Dark").bindings[0].value, "#FFFFFF");
  d.variables[1].values.base = { alias: "fg" };
  assert.equal(resolveVariables(d, "Light").bindings[0].issue, "alias-cycle");
  d.variables.pop();
  assert.equal(resolveVariables(d, "Light").bindings[0].issue, "missing-variable");
});
test("F01 F12 F13 H11 J08 identifies broken destinations and generates manual and static walkthrough steps", () => {
  const d = fixture(),
    a = prototype(d);
  assert.ok(a.reachable.includes("sheet"));
  assert.ok(a.tests.every((q) => !q.steps.length || q.status === "untested"));
  const marked = prototype(d, d.starts, { w0: "passed", w1: "failed" });
  assert.equal(marked.tests[0].evidence, "manual");
  assert.equal(marked.tests[1].status, "failed");
  assert.ok(marked.decisions[1].animation.vectorOrMask.length);
  assert.throws(() => prototype(d, d.starts, { unknown: "passed" }), /unknown wire/);
  assert.ok(a.decisions.find((w) => w.action === "OVERLAY").manual.includes("0.25s"));
  const f = linked(d);
  assert.equal(compareFlows(d, f).missing.length, 0);
  f.wires.shift();
  assert.equal(compareFlows(d, f).missing.length, 1);
  d.wires[0].trigger = "SPEAK";
  assert.match(prototype(d).skipped[0].reason, /trigger/);
  const part = select(fixture(), { ids: ["light"] }).view;
  assert.deepEqual(compareFlows(part, part).changed, []);
});
