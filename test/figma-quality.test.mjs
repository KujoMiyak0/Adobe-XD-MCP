import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import JSZip from "jszip";
import { PNG } from "pngjs";
import { fixture, linked, folder, imageBytes } from "../scripts/figma-fixture.mjs";
import { compare, roundTrip } from "../dist/figma/quality.js";
import { digest } from "../dist/figma/files.js";
import { deliver, pixelDiff, visual } from "../dist/figma/report.js";
import { compareFlows } from "../dist/figma/prototype.js";
const layer = (d, id) => d.nodes.find((n) => (n.source ?? n.id) === id);
test("J01 J05 compares alpha-composited pixels, isolates small channel changes and rejects mismatched renders safely", async (t) => {
  const path = await folder(t),
    l = imageBytes(),
    r = imageBytes(6, 4, 87);
  const raw = pixelDiff(l, r);
  assert.equal(raw.changed, 1);
  assert.equal(raw.max, 87);
  assert.deepEqual(raw.bounds, { x: 2, y: 1, width: 1, height: 1 });
  assert.equal(raw.ratio, 1 / 24);
  assert.equal(pixelDiff(l, imageBytes(6, 4, 7)).slight, 1);
  assert.equal(pixelDiff(l, imageBytes(10)).comparable, false);
  const alpha = PNG.sync.read(l);
  alpha.data[0] = 0;
  alpha.data[3] = 0;
  assert.equal(pixelDiff(l, PNG.sync.write(alpha)).changed, 0);
  assert.equal(pixelDiff(l, PNG.sync.write(alpha), 12, [0, 0, 0]).changed, 1);
  const huge = Buffer.from(l);
  huge.writeUInt32BE(99999999, 16);
  assert.throws(() => pixelDiff(l, huge), /megapixels/);
  await fs.writeFile(path("a.png"), l);
  await fs.writeFile(path("b.png"), r);
  await visual(path("a.png"), path("b.png"), 12, path("diff.html"));
  const html = await fs.readFile(path("diff.html"), "utf8");
  assert.ok(html.includes('id="slider"') && html.includes('id="heat"'));
  await visual(path("a.png"), path("b.png"), 12, path("heat.png"));
  assert.equal(digest(raw.heat), digest(await fs.readFile(path("heat.png"))));
});
test("C12 J02 J03 J04 J05 J06 J07 J14 distinguishes dropped links, editable layers, character changes, baseline, gap and colour errors", () => {
  const d = fixture(),
    f = linked(d);
  const src = layer(d, "light-row0"),
    dst = layer(f, "light-row0");
  src.text = "😀 A\nB";
  dst.text = "😀 B\nB";
  dst.y += 4;
  dst.family = "Missing face";
  src.baseline = 10;
  dst.baseline = 12;
  layer(f, "light-icon").export = [];
  layer(f, "dark-icon").name = "Repeated";
  layer(f, "dark-oval").name = "Repeated";
  layer(f, "dark-oval").export = layer(f, "dark-icon").export;
  f.nodes = f.nodes.filter((n) => n.source !== "light-private");
  layer(f, "dark-pic").fallback = "bitmap";
  layer(f, "dark").fill = "#AE145A";
  f.wires.shift();
  const audit = compare(d, f, {}, 0.5);
  assert.equal(audit.summary.missing, 1);
  assert.equal(audit.summary.sourceWires - audit.summary.targetWires, 1);
  assert.equal(audit.summary.editable.TEXT.unknown, 1);
  assert.equal(audit.summary.editable.RECTANGLE.raster, 1);
  assert.equal(audit.summary.editable.VECTOR.native, 2);
  assert.equal(audit.summary.editable.INSTANCE.native, 2);
  const issue = (f) => audit.issues.find((i) => i.field === f);
  assert.equal(issue("character 2").actual.code, 66);
  assert.equal(issue("character 2").expected.lines, 2);
  assert.equal(issue("baseline").actual, 12);
  assert.ok(issue("family").test.includes("glyph"));
  assert.ok(issue("gap-y"));
  assert.ok(issue("y"));
  assert.ok(!compare(d, f, {}, 6).issues.some((i) => i.field === "gap-y"));
  assert.equal(issue("settings").source, "light-icon");
  assert.equal(audit.exportCollisions.length, 1);
  assert.ok(audit.bindingProblems.some((q) => q.source === "dark" && q.actual === "#AE145A"));
  assert.equal(audit.summary.verifiedInPlayer, false);
  assert.ok(audit.issues.every((i) => i.path && i.cause && i.test));
  assert.equal(compare(d, d).issues.length, 0);
});
test("J04 J05 F07 F09 F13 records defaults and unavailable metrics separately and still flags real animation drift", () => {
  const d = fixture(),
    f = linked(d);
  layer(d, "light-row0").baseline = 12;
  layer(f, "light-bg").alignStroke = "CENTER";
  layer(f, "sheet").radii = [0, 0, 0, 0];
  const x = d.wires[1],
    y = f.wires[1];
  x.transition = "none";
  x.duration = 0.3;
  y.transition = undefined;
  y.duration = undefined;
  const a = compare(d, f);
  assert.deepEqual(a.issues, []);
  assert.ok(a.unmeasured.some((n) => n.field === "baseline"));
  assert.deepEqual(a.flow.timing, []);
  y.transition = "SMART_ANIMATE";
  y.duration = 0.3;
  const b = compareFlows(d, f);
  assert.equal(b.behavior.length, 1);
  assert.equal(b.timing.length, 1);
});
test("J09 three-stage checks separate a new return error from persistent, resolved and newly changed outbound differences", () => {
  const base = fixture(),
    via = linked(base),
    back = structuredClone(base);
  layer(via, "left").text = "lost";
  layer(back, "left").text = "lost";
  layer(via, "right").text = "transient";
  layer(back, "light-row0").text = "new";
  layer(via, "light-list").x += 3;
  layer(back, "light-list").x += 6;
  const result = roundTrip(base, via, back);
  assert.equal(result.summary.byStage["return-only"], 1);
  assert.equal(result.summary.byStage["outbound"], 1);
  assert.equal(result.summary.byStage["changed-again"], 1);
  assert.equal(result.summary.resolvedSinceExport, 1);
  assert.equal(result.issues.find((i) => i.stage === "return-only").source, "light-row0");
});
test("J10 J13 generates a self-contained, escaped QA review with linked previews, mapping, hashes, fonts and untested scope", async (t) => {
  const path = await folder(t),
    d = fixture(),
    f = linked(d);
  const payload = "</pre><script>globalThis.hacked=true</script>";
  layer(d, "left").name = payload;
  layer(f, "left").text = "Change";
  const pair = { label: "Compare <&>", left: path("1.png"), right: path("2.png") };
  await fs.writeFile(pair.left, imageBytes());
  await fs.writeFile(pair.right, imageBytes(6, 4, 19));
  const target = path("report.zip");
  const result = await deliver(d, f, target, undefined, 0.2, [pair]);
  const bytes = await fs.readFile(target);
  assert.equal(result.output.sha256, digest(bytes));
  const z = await JSZip.loadAsync(bytes, { checkCRC32: true });
  const checks = JSON.parse(await z.file("sha256.json").async("string"));
  for (const [name, hash] of Object.entries(checks))
    assert.equal(digest(await z.file(name).async("nodebuffer")), hash);
  const html = await z.file("index.html").async("string");
  assert.ok(!html.includes(payload));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(
    html.includes('id="kind"') &&
      html.includes('class="owner"') &&
      html.includes('id="level"') &&
      html.includes("node-id=")
  );
  assert.ok(html.includes("Compare &lt;&amp;&gt;"));
  assert.ok(html.includes("data:image/png;base64,"));
  for (const n of [
    "fonts.json",
    "exceptions.json",
    "theme-pairs.json",
    "mapping.json",
    "prototype-tests.json",
    "images/0-heat.png",
  ])
    assert.ok(z.file(n), n);
  assert.ok(JSON.parse(await z.file("exceptions.json").async("string")).unverified.includes("Figma canvas"));
  const rows = JSON.parse(await z.file("mapping.json").async("string"));
  assert.equal(rows.length, d.nodes.length);
  await assert.rejects(deliver(d, f, target), /exists/);
});
test("J14 matches rendered difference bounds to nested source layers and returns testable hypotheses without claiming a cause", async () => {
  const { attributeRegion } = await import("../dist/figma/quality.js");
  const d = fixture(),
    f = linked(d);
  layer(f, "light-row0").family = "Unavailable";
  layer(f, "right").text = "Elsewhere";
  const region = attributeRegion(
    d,
    f,
    "light",
    { x: 60, y: 240, width: 22, height: 24 },
    { width: 800, height: 1280 }
  );
  assert.ok(region.tests.some((t) => t.source === "light-row0" && t.field === "family"));
  assert.ok(!region.tests.some((t) => t.source === "right"));
  assert.equal(region.scale, 2);
  assert.equal(region.attributed, false);
  assert.throws(() => attributeRegion(d, f, "light", region.region, { width: 700, height: 190 }), /aspect ratio/);
});
