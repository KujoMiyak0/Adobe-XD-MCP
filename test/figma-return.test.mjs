import test from "node:test";
import assert from "node:assert/strict";
import { fixture, linked, imageBytes } from "../scripts/figma-fixture.mjs";
import { returnHost } from "../scripts/xd-figma-sandbox.mjs";
import { sandbox } from "../scripts/figma-sandbox.mjs";
import { buildPackage } from "../dist/figma/package.js";
import { buildReturn, verifyTransfer } from "../dist/figma/return.js";
import { media } from "../dist/figma/files.js";
import { checkSnapshot } from "../dist/figma/model.js";
const get = (doc, id) => doc.nodes.find((n) => (n.source ?? n.id) === id);

test("H01 H02 H06 H09 H11 H13 returns just selected artboards, expands auto layout, lists losses, makes masks and preserves vectors", () => {
  const d = fixture(),
    f = linked(d),
    host = returnHost();
  get(f, "light-list").layout = { axis: "VERTICAL", pad: [4, 4, 4, 4], gap: 10 };
  const r = buildReturn(f, {
    mode: "boards",
    scope: { ids: [get(f, "light").id, get(f, "sheet").id] },
    x: 160,
    y: 300,
    manualFallbacks: { [get(f, "gradient").id]: "logo" },
  });
  assert.equal(r.summary.requiresApply, true);
  assert.equal(r.transfer.nodes.filter((n) => !n.parent).length, 2);
  assert.ok(r.losses.some((l) => l.reason.includes("Auto layout")));
  assert.ok(r.losses.some((l) => l.reason.includes("Mask")));
  assert.ok(
    r.manual.some(
      (w) => w.source === get(f, "light-button").id && w.action === "OVERLAY" && w.manual.includes("0.25s")
    )
  );
  assert.equal(r.transfer.nodes.find((n) => n.id === get(f, "gradient").id).asset, "logo");
  assert.equal(
    r.transfer.nodes.some((n) => n.id === get(f, "light-private").id),
    false
  );
  const t = verifyTransfer(JSON.parse(JSON.stringify(r.transfer)));
  assert.equal(t.batch, r.summary.batch);
  assert.equal(host.sg.root.children.length, 0);
  assert.ok(host.api.describe(t).includes("新画板 2"));
  const receipt = host.apply(t),
    n = (id) => host.byId.get(receipt.created[get(f, id).id]);
  assert.equal(n("light").width, 400);
  assert.equal(n("light").height, 710);
  assert.equal(n("light").x, 160);
  assert.equal(n("light").y, 300);
  assert.equal(n("sheet").x, 660);
  assert.ok(n("light") instanceof host.sg.Artboard);
  assert.ok(n("light-icon") instanceof host.sg.Path);
  assert.equal(n("light-icon").rotation, 90);
  assert.equal(n("light-row0").text, "Row 0");
  assert.equal(n("light-label").styleRanges[0].fontStyle, "Bold");
  assert.ok(n("gradient").fill instanceof host.sg.ImageFill);
  assert.ok(n("light-nav").fixedWhenScrolling);
  assert.ok(host.calls.includes("createMaskGroup"));
  assert.equal(n("mask").parent, n("mask-pic").parent);
  const bad = structuredClone(t);
  bad.nodes[0].width++;
  assert.throws(() => verifyTransfer(bad), /changed/);
});
test("H01 H03 H04 respects local edits, verifies each target before writing, and applies only approved text or geometry", () => {
  const d = fixture(),
    f = linked(d),
    old = structuredClone(d),
    host = returnHost();
  const a = host.install("light-row0", new host.sg.Text()),
    b = host.install("light-row1", new host.sg.Text());
  a.text = "Row 0";
  b.text = "Row 1";
  get(f, "light-row0").text = "Approved";
  get(f, "light-row1").text = "Do not change";
  get(d, "light-row1").text = "Edited locally";
  const text = buildReturn(f, { mode: "text" }, d, old);
  assert.equal(text.summary.updates, 1);
  assert.equal(text.transfer.changes[0].target, "light-row0");
  assert.ok(text.errors.some((e) => e.reason.includes("also modified")));
  assert.equal(text.errors[0].current, "Edited locally");
  assert.equal(text.errors[0].incoming, "Do not change");
  assert.throws(() => host.apply(text.transfer, "other"), /编号/);
  assert.equal(a.text, "Row 0");
  const real = host.apply(text.transfer);
  assert.equal(real.operationCount, 1);
  assert.equal(a.text, "Approved");
  assert.equal(b.text, "Row 1");
  assert.ok(host.calls.includes("updateText"));
  assert.equal(host.apply(text.transfer).skipped, 1);
  a.text = "Row 0";
  b.text = "Conflict";
  const both = buildReturn(f, { mode: "text" }, old);
  assert.throws(() => host.apply(both.transfer), /已变化/);
  assert.equal(a.text, "Row 0");
  const bg = get(d, "light-bg"),
    next = get(f, bg.id),
    rect = host.install(bg.id, new host.sg.Rectangle());
  Object.assign(rect, {
    width: bg.width,
    height: bg.height,
    fill: new host.sg.Color(bg.fill),
    stroke: new host.sg.Color(bg.stroke),
    strokeWidth: 1.5,
    cornerRadii: { topLeft: 9, topRight: 10, bottomRight: 11, bottomLeft: 12 },
  });
  Object.assign(next, { width: 240, x: 13, fill: "#A1B2C3", stroke: "#004411", radii: [4, 4, 4, 4] });
  const p = buildReturn(f, { mode: "properties", scope: { ids: [next.id] } }, d);
  assert.equal(p.transfer.changes.length, 5);
  host.apply(p.transfer);
  assert.equal(rect.x, 13);
  assert.equal(rect.width, 240);
  assert.equal(rect.fill.toHex(), "#A1B2C3");
  assert.equal(rect.stroke.toHex(), "#004411");
  assert.equal(rect.cornerRadii.bottomLeft, 4);
  assert.throws(() => buildReturn(f, { mode: "text" }, { ...d, id: "new" }), /identity/);
});
test("H05 H10 resolves a requested theme on boards and layers, keeps images local and reports a changed source aspect ratio", () => {
  const d = fixture(),
    f = linked(d),
    host = returnHost(),
    n = get(f, "light"),
    node = host.install("light", new host.sg.Artboard());
  node.fill = new host.sg.Color("#FFFFFF");
  n.variable = "v";
  f.variables = [{ id: "v", name: "Surface", values: { Light: "#FFFFFF", Dark: "#030303" } }];
  const dark = buildReturn(
    f,
    { mode: "theme", theme: "Dark", scope: { ids: [n.id] }, mapping: { [n.id]: "light" } },
    d
  );
  assert.equal(dark.transfer.changes.length, 1);
  host.apply(dark.transfer);
  assert.equal(node.fill.toHex(), "#030303");
  const sample = buildReturn(f, { mode: "boards", theme: "Dark", scope: { ids: [n.id] } });
  assert.equal(sample.transfer.nodes.find((q) => q.id === n.id).fill, "#030303");
  const pic = get(f, "light-pic");
  pic.asset = "wide";
  f.assets.wide = media(imageBytes(24, 4));
  const original = host.install("light-pic", new host.sg.Rectangle());
  const update = buildReturn(f, { mode: "images", scope: { ids: [pic.id] } }, d);
  assert.equal(update.transfer.changes.length, 1);
  assert.ok(update.losses.some((v) => v.reason.includes("aspect ratio")));
  const result = host.apply(update.transfer);
  assert.ok(result.warnings.length);
  assert.ok(original.fill.data.startsWith("data:image/png;base64,"));
  assert.deepEqual(Object.keys(update.transfer.assets), ["wide"]);
  delete f.assets.wide;
  const missing = buildReturn(f, { mode: "images", scope: { ids: [pic.id] } }, d);
  assert.ok(missing.errors.length > 0);
  assert.equal(missing.transfer.changes.length, 0);
});
test("H07 H08 approved XD instance copies receive overrides, missing instances expand, states become separate samples", () => {
  const d = fixture(),
    f = linked(d),
    host = returnHost(),
    inst = get(f, "light-toggle"),
    child = get(f, "light-child");
  const master = host.install("dark-toggle", new host.sg.SymbolInstance()),
    label = host.install("dark-child", new host.sg.Text(), master);
  label.text = "Master";
  label.name = child.name;
  child.text = "Override";
  const data = buildReturn(
    f,
    { mode: "boards", scope: { ids: [get(f, "light").id] }, instances: { [inst.id]: master.guid } },
    d
  );
  const receipt = host.apply(data.transfer);
  assert.ok(host.calls.includes("duplicate"));
  const copy = host.byId.get(receipt.created[inst.id]);
  assert.notEqual(copy, master);
  assert.equal(copy.children[0].text, "Override");
  assert.equal(label.text, "Master");
  const fallback = buildReturn(
    f,
    { mode: "boards", scope: { ids: [get(f, "light").id] }, instances: { [inst.id]: "does-not-exist" } },
    d
  );
  assert.ok(fallback.losses.some((v) => v.id === inst.id));
  assert.ok(fallback.transfer.nodes.some((q) => q.id === child.id));
  assert.equal(fallback.transfer.instances[inst.id], undefined);
  const variants = buildReturn(f, { mode: "variants" });
  assert.equal(variants.transfer.nodes.filter((n) => !n.parent).length, 2);
  const states = variants.transfer.nodes.filter((n) => !n.parent).map((n) => n.name);
  assert.ok(states[0].includes("off") && states[1].includes("on"));
  const other = returnHost();
  other.apply(variants.transfer);
  assert.equal(other.sg.root.children.length, 2);
});
test("H12 review markers only decorate confirmed targets, skip resolved or unmapped comments and remain removable", () => {
  const d = fixture(),
    f = linked(d),
    host = returnHost();
  host.install("light-row0", new host.sg.Text());
  f.comments = [
    { id: "1", node: get(f, "light-row0").id, message: "检查标题" },
    { id: "2", message: "cannot locate" },
    { id: "3", resolved: true, node: get(f, "light-row0").id, message: "done" },
  ];
  const notes = buildReturn(f, { mode: "notes" }, d);
  assert.equal(notes.summary.updates, 1);
  assert.equal(notes.errors.length, 1);
  const receipt = host.apply(notes.transfer);
  const note = host.byId.get(receipt.created["1"]);
  assert.equal(note.name, "Figma review 1");
  assert.equal(note.text, "● 检查标题");
  note.removeFromParent();
  assert.equal(host.sg.root.children.length, 1);
  const t = structuredClone(notes.transfer);
  t.changes[0].field = "text";
  assert.throws(() => host.apply(t), /不符/);
  assert.throws(() => host.api.parse('{"__proto__":true}'), /无效/);
});
test("H01 H03 J09 built Figma plugin → portable snapshot → approved XD update → read-back comparison", async () => {
  const d = fixture(),
    app = sandbox(),
    host = returnHost(),
    pkg = (await buildPackage(d)).package;
  const r = await app.run(pkg, "DemoKey");
  const text = app.byId.get(r.mapping["light-row0"]);
  text.characters = "Verified round trip";
  const captured = (await app.send({ type: "capture", scope: "file", images: true })).result;
  const back = buildReturn(checkSnapshot(captured), { mode: "text" }, d, structuredClone(d));
  assert.equal(back.summary.updates, 1);
  assert.equal(back.transfer.changes[0].target, "light-row0");
  const element = host.install("light-row0", new host.sg.Text());
  element.text = "Row 0";
  host.apply(back.transfer);
  assert.equal(element.text, text.characters);
  get(d, "light-row0").text = element.text;
  assert.equal(buildReturn(captured, { mode: "text" }, d).transfer.changes.length, 0);
});
