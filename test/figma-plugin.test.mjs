import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { fixture, folder, imageBytes, linked } from "../scripts/figma-fixture.mjs";
import { sandbox } from "../scripts/figma-sandbox.mjs";
import { buildPackage } from "../dist/figma/package.js";
import { indexDoc } from "../dist/figma/model.js";
import { resolveVariables } from "../dist/figma/design.js";
async function run(pref = {}, d = fixture(), opts = {}, scope = {}, target) {
  const app = sandbox(opts),
    pkg = (await buildPackage(d, scope, pref, target)).package;
  const r = await app.run(pkg, "DemoKey");
  assert.deepEqual(r.failures, []);
  return { app, r, pkg, n: (id) => app.byId.get(r.mapping[id]) };
}
test("A10 A11 B01 B02 B03 B04 B07 records identities, viewport, z-order, sections and canvas offsets in the built plugin", async () => {
  const { r, n, app, pkg } = await run({ settings: { pages: "section", offset: { x: -115, y: 75 } } });
  assert.equal(r.source, "design01");
  assert.equal(r.fileKey, "DemoKey");
  assert.equal(r.completed.length, 3);
  assert.equal(Object.keys(r.mapping).length, fixture().nodes.length);
  assert.equal(n("light").type, "FRAME");
  assert.equal(n("light").width, 400);
  assert.equal(n("light").height, 640);
  assert.equal(n("light").overflowDirection, "VERTICAL");
  assert.ok(n("light").clipsContent);
  assert.equal(n("light").parent.type, "SECTION");
  assert.equal(n("light").parent.name, "Inbox");
  assert.equal(n("dark").parent, n("light").parent);
  assert.equal(n("dark").x - n("light").x, 440);
  assert.equal(n("light").x + n("light").parent.x, -115);
  assert.equal(n("light").y + n("light").parent.y, 75);
  assert.ok(n("light").parent.parent.name.includes(pkg.batch.slice(0, 8)));
  assert.equal(n("sheet").getSharedPluginData("xd_mcp", "document"), r.source);
  assert.equal(n("light-private").visible, false);
  assert.equal(n("light-oval").locked, true);
  assert.equal(n("light-oval").opacity, 0.45);
  assert.equal(n("dark-button").type, "GROUP");
  assert.equal(n("dark-button").children[0], n("dark-bg"));
  const snapshot = (await app.send({ type: "capture", scope: "file" })).result;
  assert.equal(snapshot.sourceDocument, r.source);
  assert.equal(snapshot.nodes.find((q) => q.id === r.mapping.light).x, -115);
  assert.equal(app.commits, 1);
  const alt = await run({ settings: { pages: "prefix" } });
  assert.equal(alt.n("dark").parent.name, "XD · Inbox");
  assert.notEqual(alt.n("sheet").parent, alt.n("dark").parent);
  const flows = await run({ settings: { pages: "flow" } });
  assert.equal(flows.n("sheet").parent, flows.n("light").parent);
});
test("B05 B06 B08 B09 B10 C07 C08 C09 C10 C11 C13 creates native shapes, transforms, mask, crop, effects and export settings", async () => {
  const d = fixture(),
    ix = indexDoc(d);
  ix.by.get("light-oval").matrix = [-1, 0, 0, 1];
  d.nodes.push({
    id: "line",
    parent: "sheet",
    kind: "LINE",
    name: "Rule",
    x: 3,
    y: 7,
    width: 48,
    height: 0,
    path: "M 0 0 L 48 0",
    stroke: "#D00D0D",
    strokeWidth: 2,
    cap: "ROUND",
  });
  const { r, n, app } = await run(
    { settings: { exports: { "dark-icon": [{ format: "PNG", scale: 3, suffix: "@3x" }] } } },
    d
  );
  assert.equal(n("line").type, "LINE");
  assert.equal(n("line").width, 48);
  assert.equal(n("line").height, 0);
  assert.equal(n("line").strokeCap, "ROUND");
  assert.equal(n("light-oval").type, "ELLIPSE");
  assert.equal(n("light-oval").relativeTransform[0][0], -1);
  const bg = n("light-bg");
  assert.equal(bg.type, "RECTANGLE");
  assert.deepEqual(
    [bg.topLeftRadius, bg.topRightRadius, bg.bottomRightRadius, bg.bottomLeftRadius],
    [9, 10, 11, 12]
  );
  assert.equal(bg.strokeWeight, 1.5);
  assert.deepEqual(Array.from(bg.dashPattern), [3, 2]);
  const icon = n("light-icon");
  assert.equal(icon.type, "VECTOR");
  assert.equal(icon.vectorPaths[0].windingRule, "EVENODD");
  assert.equal(icon.relativeTransform[0][1], -1);
  assert.equal(icon.relativeTransform[1][0], 1);
  assert.equal(icon.exportSettings[0].format, "SVG");
  assert.equal(n("dark-icon").exportSettings.find((e) => e.format === "PNG").constraint.value, 3);
  assert.ok(n("dark-icon").exportSettings.some((e) => e.format === "SVG"));
  assert.ok(app.called.has("subtract"));
  assert.equal(n("bool-a").parent.type, "BOOLEAN_OPERATION");
  assert.ok(n("mask").isMask);
  assert.equal(n("mask").parent, n("mask-pic").parent);
  assert.equal(r.images, 1);
  assert.equal(n("dark-pic").fills[0].imageHash, n("light-pic").fills[0].imageHash);
  assert.equal(n("light-pic").fills[0].scaleMode, "CROP");
  assert.equal(n("light-pic").fills[0].imageTransform[0][2], 0.2);
  const grad = n("gradient");
  assert.equal(grad.fills[0].type, "GRADIENT_LINEAR");
  assert.equal(grad.fills[0].gradientStops[1].position, 1);
  assert.equal(grad.effects[0].type, "DROP_SHADOW");
  assert.equal(grad.effects[0].radius, 5);
  assert.equal(grad.blendMode, "MULTIPLY");
});
test("B11 B12 selected-container placement checks selection and only rasterizes explicitly supplied exceptions", async (t) => {
  const dir = await folder(t),
    app = sandbox();
  await fs.writeFile(dir("effect.png"), imageBytes(15));
  const pkg = (
    await buildPackage(
      fixture(),
      { ids: ["sheet"] },
      { settings: { placement: "selection", strategy: "visual" }, fallbacks: { gradient: dir("effect.png") } }
    )
  ).package;
  await assert.rejects(app.run(pkg), /exactly one/);
  const root = app.figma.createFrame(),
    already = app.figma.createRectangle();
  root.appendChild(already);
  app.figma.currentPage.selection = [root];
  const receipt = await app.run(pkg),
    sheet = app.byId.get(receipt.mapping.sheet);
  assert.equal(sheet.parent, root);
  assert.equal(sheet.x, 0);
  assert.equal(root.children[0], already);
  assert.equal(app.byId.get(receipt.mapping.gradient).fills[0].type, "IMAGE");
  assert.equal(app.byId.get(receipt.mapping.left).type, "TEXT");
  assert.ok(app.byId.get(receipt.mapping.gradient).getSharedPluginData("xd_mcp", "fallback"));
  app.figma.currentPage.selection = [sheet];
  const png = await app.send({ type: "render" });
  assert.equal(png.type, "png");
  assert.equal(Buffer.from(png.png, "base64")[0], 137);
  const selected = (await app.send({ type: "capture", scope: "selection", images: true })).result;
  assert.equal(selected.nodes[0].id, sheet.id);
  assert.ok(selected.partial);
  assert.ok(Object.keys(selected.assets).length > 0);
});
test("C01 C02 C03 C04 C05 loads fonts before creating pages, emits substitutions and preserves mixed text ranges", async () => {
  const d = fixture(),
    ix = indexDoc(d),
    app = sandbox({ missing: ["Unavailable"] });
  Object.assign(ix.by.get("left"), { family: "Unavailable", text: "One\nTwo", box: "HEIGHT", align: "CENTER" });
  const initial = await buildPackage(d);
  await assert.rejects(app.run(initial.package), /Font unavailable/);
  assert.equal(app.figma.root.children.length, 1);
  assert.equal(app.commits, 0);
  const {
    r,
    n,
    app: host,
  } = await run({ settings: { chineseFont: "Demo CJK", fallbackFont: "Inter" } }, d, { missing: ["Unavailable"] });
  assert.ok(r.warnings.some((t) => t.includes("Font substitution")));
  assert.equal(n("left").textAutoResize, "HEIGHT");
  assert.equal(n("left").textAlignHorizontal, "CENTER");
  assert.equal(n("left").characters, "One\nTwo");
  const text = n("light-label");
  assert.equal(text.type, "TEXT");
  assert.equal(text.textAutoResize, "NONE");
  const pieces = text.getStyledTextSegments();
  assert.equal(pieces[0].fontName.style, "Bold");
  assert.equal(pieces[0].textDecoration, "UNDERLINE");
  assert.equal(pieces[0].fontSize, 17);
  assert.equal(pieces.at(-1).fontName.family, "Demo CJK");
  assert.equal(pieces.at(-1).start, 5);
  assert.equal(pieces[1].fontName.family, "Inter");
  assert.deepEqual((await host.send({ type: "fonts" })).result.fonts, ["Inter / Regular", "Demo CJK / Regular"]);
});
test("D02 D03 D04 D05 D06 D07 D09 D10 D11 E14 J11 makes layout, component and pressure-test copies separate from source art", async (t) => {
  const dir = await folder(t),
    d = fixture(),
    target = linked(d);
  target.nodes.find((n) => n.source === "light-label").text = "changed";
  await fs.writeFile(dir("preview.png"), imageBytes(15));
  const { r, app, n } = await run(
    {
      layoutIds: ["light-list", "light-button", "sheet-grid", "sheet-header"],
      autoConstraints: true,
      previews: { light: dir("preview.png") },
      settings: {
        review: true,
        overview: true,
        compareLayout: true,
        stressWidths: [280, 480],
        stressText: "A longer headline",
        stressScale: 1.5,
      },
    },
    d,
    {},
    {},
    target
  );
  assert.equal(n("light-list").layoutMode, "VERTICAL");
  assert.equal(n("light-list").itemSpacing, 10);
  assert.equal(n("light-button").paddingLeft, 14);
  assert.equal(n("light-button").primaryAxisSizingMode, "AUTO");
  assert.equal(n("light-label").textAutoResize, "WIDTH_AND_HEIGHT");
  assert.equal(n("light-bg").layoutPositioning, "ABSOLUTE");
  assert.equal(n("light-bg").constraints.horizontal, "STRETCH");
  assert.equal(n("sheet-header").primaryAxisAlignItems, "SPACE_BETWEEN");
  assert.equal(n("right").constraints.horizontal, "MAX");
  assert.equal(n("light").numberOfFixedChildren, 1);
  assert.equal(n("light").children.at(-1), n("light-nav"));
  assert.equal(n("sheet-grid").layoutWrap, "WRAP");
  const qa = app.byId.get(r.samples.page);
  assert.notEqual(qa, n("light").parent);
  assert.equal(r.samples.created, 14);
  assert.ok(qa.children.some((x) => x.name === "Original coordinates"));
  assert.ok(qa.children.some((x) => x.name === "XD reference"));
  assert.ok(qa.children.some((x) => x.characters?.includes("light-label")));
  assert.ok(qa.children.some((x) => x.type === "INSTANCE"));
  const narrow = qa.children.find((x) => x.name === "Inbox_Light / 280");
  assert.equal(narrow.width, 280);
  assert.ok(narrow.findAll((x) => x.characters === "A longer headline" && x.fontSize === 24).length);
  assert.ok(r.samples.issues.some((x) => x.frame === narrow.id));
  assert.equal(n("light-label").characters, "Open 设计");
  const snap = (await app.send({ type: "capture", scope: "file" })).result;
  assert.ok(!snap.pages.some((p) => p.id === qa.id));
  assert.ok(!snap.nodes.some((q) => q.text === "A longer headline"));
});
test("E02 E03 E04 E05 E06 E07 creates masters, nested instances, text overrides, swaps and explicit library links", async () => {
  const d = fixture();
  d.nodes.push(
    { id: "sub", name: "Part", kind: "COMPONENT", role: "definition", width: 24, height: 12, x: 0, y: 0 },
    {
      id: "nested",
      name: "Badge",
      kind: "INSTANCE",
      parent: "def-on",
      main: "sub",
      x: 1,
      y: 1,
      width: 24,
      height: 12,
    }
  );
  const { r, n, app } = await run(
    {
      settings: {
        props: {
          "label-off": { name: "Title", kind: "TEXT" },
          "label-on": { name: "HasLabel", kind: "BOOLEAN" },
          nested: { name: "Badge", kind: "INSTANCE_SWAP" },
        },
      },
    },
    d
  );
  assert.equal(r.reused, 3);
  assert.equal(n("def-off").type, "COMPONENT");
  assert.equal(n("def-off").parent.type, "COMPONENT_SET");
  assert.equal(n("def-on").parent, n("def-off").parent);
  assert.equal(n("def-on").name, "State=on");
  assert.equal(n("light-toggle").type, "INSTANCE");
  assert.equal(n("light-child").characters, "Custom");
  assert.equal(n("light-toggle").componentProperties.Title.value, "Open");
  assert.equal(n("label-off").characters, "off");
  assert.equal(n("label-off").componentPropertyReferences.characters, r.properties["label-off"]);
  assert.equal(n("label-on").componentPropertyReferences.visible, r.properties["label-on"]);
  assert.equal(n("nested").componentPropertyReferences.mainComponent, r.properties.nested);
  assert.equal(await n("nested").getMainComponentAsync(), n("sub"));
  const key = n("def-off").key;
  const use = await app.run(
    (
      await buildPackage(
        fixture(),
        { ids: ["light"] },
        { settings: { strategy: "reuse", library: { "light-toggle": key } } }
      )
    ).package
  );
  assert.equal(await app.byId.get(use.mapping["light-toggle"]).getMainComponentAsync(), n("def-off"));
  const failed = await run({ settings: { library: { "light-toggle": "not-available" } } });
  assert.ok(failed.r.warnings.some((q) => q.includes("expanded")));
  assert.equal(failed.n("light-toggle").type, "FRAME");
});
test("E09 E10 E11 E12 E15 G07 applies two modes with semantic aliases, style reuse and spacing variables, tolerates plan restrictions", async () => {
  const pref = { autoThemes: true, autoLayout: true, settings: { styles: true, numericVariables: true } };
  const { app, r, n } = await run(pref);
  const themes = app.collections.find((c) => c.name.includes("Themes"));
  assert.equal(themes.modes[1].name, "Dark");
  assert.equal(n("dark").modes[themes.id], themes.modes[1].modeId);
  assert.ok(app.variables.some((v) => v.name.startsWith("base/")));
  assert.ok(
    app.variables.some(
      (v) => v.name.startsWith("semantic/") && Object.values(v.valuesByMode)[0].type === "VARIABLE_ALIAS"
    )
  );
  assert.ok(r.style.colors > 0 && r.style.numeric > 0 && r.style.styled > 0);
  assert.ok(n("light-list").boundVariables.itemSpacing);
  assert.equal(n("left").textStyleId, n("right").textStyleId);
  assert.equal(n("gradient").effectStyleId, app.effectStyles[0].id);
  const snap = (await app.send({ type: "capture", scope: "file" })).result,
    ink = (mode) =>
      resolveVariables(snap, mode).bindings.find((v) => v.id === r.mapping.light && v.property === "fills").value;
  const dark = resolveVariables(snap).bindings.find((v) => v.id === r.mapping.dark && v.property === "fills");
  assert.equal(dark.value, "#11111F");
  assert.equal(ink("Light"), "#FFFFFF");
  assert.equal(ink("Dark"), "#11111F");
  const other = await run(pref, fixture(), { singleMode: true });
  assert.equal(other.r.style.colors, 0);
  assert.ok(other.r.warnings.some((t) => t.includes("Theme modes unavailable")));
  assert.equal(other.n("light").fills[0].type, "SOLID");
});
test("F02 F03 F04 F05 F06 F07 F08 F09 F10 preserves destinations, timing, gesture semantics and flow starts in reaction requests", async () => {
  const { app, r, n } = await run();
  const reaction = (id) => n(id).reactions[0],
    act = (id) => reaction(id).actions[0];
  assert.equal(r.links.applied, 14);
  assert.equal(r.links.failed, 0);
  assert.equal(r.links.skipped.length, 0);
  assert.equal(act("light-row0").navigation, "NAVIGATE");
  assert.equal(act("light-row0").destinationId, n("sheet").id);
  assert.equal(act("light-row0").transition.type, "SMART_ANIMATE");
  assert.equal(act("light-button").navigation, "OVERLAY");
  assert.equal(act("light-button").overlayRelativePosition.y, 16);
  assert.ok(r.warnings.some((q) => q.includes("backdrop")));
  assert.equal(act("left").type, "BACK");
  assert.equal(act("right").type, "CLOSE");
  assert.equal(act("light-row1").navigation, "SCROLL_TO");
  assert.equal(act("light-row1").destinationId, n("light-icon").id);
  assert.equal(reaction("light-row2").trigger.timeout, 1);
  assert.equal(act("light-row2").transition.direction, "LEFT");
  assert.equal(act("light-row2").transition.duration, 0.4);
  assert.equal(reaction("sheet-header").trigger.type, "ON_DRAG");
  assert.equal(reaction("sheet").trigger.keyCodes[0], 13);
  assert.equal(reaction("gradient").trigger.type, "ON_HOVER");
  assert.equal(act("def-off").navigation, "CHANGE_TO");
  assert.equal(act("def-off").destinationId, n("def-on").id);
  const snap = (await app.send({ type: "capture", scope: "file" })).result;
  assert.deepEqual(snap.starts, [n("light").id, n("dark").id]);
  assert.equal(snap.wires.length, 14);
  const blocked = await run({}, fixture(), { rejectReactions: true });
  assert.equal(blocked.r.links.applied, 0);
  assert.equal(blocked.r.links.failed, 14);
  const limited = await run({ settings: { stateLinks: false } }, fixture(), {}, { ids: ["light"] });
  assert.ok(limited.r.links.skipped.length);
  assert.ok(limited.r.warnings.some((w) => w.includes("Destination outside selection")));
});
test("F11 conditional branches are isolated on a trial page and leave original navigation intact", async () => {
  const { app, n, r } = await run({
    settings: {
      conditional: true,
      branch: [{ source: "light-row0", variable: "selected", yes: "dark", no: "sheet" }],
    },
  });
  assert.equal(n("light-row0").reactions[0].actions[0].type, "NODE");
  const v = app.variables.find((v) => v.name === "selected");
  assert.equal(v.resolvedType, "BOOLEAN");
  const demo = app.byId.get(r.links.experiment.page);
  assert.notEqual(demo, n("light").parent);
  assert.equal(r.links.experiment.applied, 1);
  const trial = demo.findAll((c) => c.getSharedPluginData("xd_mcp", "source") === "light-row0")[0].reactions[0]
    .actions[0];
  assert.equal(trial.type, "CONDITIONAL");
  assert.equal(trial.conditionalBlocks[0].condition.value.id, v.id);
  for (const block of trial.conditionalBlocks)
    assert.equal(app.byId.get(block.actions[0].destinationId).parent, demo);
  assert.equal((await app.send({ type: "capture", scope: "file" })).result.wires.length, 14);
});
test("A04 I09 I11 validates preview, handles failure receipts, rejects invalid input and blocks stale batch retries", async () => {
  const app = sandbox(),
    d = fixture();
  let pkg = (await buildPackage(d)).package;
  assert.equal((await app.send({ type: "apply", batch: pkg.batch })).type, "error");
  await app.send({ type: "preview", json: JSON.stringify(pkg) });
  await app.send({ type: "cancel" });
  assert.equal((await app.send({ type: "apply", batch: pkg.batch })).type, "error");
  assert.equal((await app.send({ type: "preview", json: '{"__proto__":{}}' })).type, "error");
  const r = await app.run(pkg);
  const count = app.byId.size;
  assert.equal((await app.run(pkg)).status, "already-imported");
  assert.equal(app.byId.size, count);
  app.byId.get(r.mapping.light).remove();
  await assert.rejects(app.run(pkg), /prior root/);
  const broken = fixture();
  indexDoc(broken).by.get("light-icon").path = undefined;
  pkg = (await buildPackage(broken)).package;
  const fresh = sandbox(),
    partial = await fresh.run(pkg);
  assert.equal(partial.status, "partial");
  assert.deepEqual(partial.remaining, ["light"]);
  assert.deepEqual(partial.completed, ["dark", "sheet"]);
  assert.equal(partial.failures[0].id, "light");
  assert.ok(!partial.mapping["light-label"]);
  await assert.rejects(fresh.run(pkg), /incomplete import/);
});
test("I11 recovery validates prior roots, reuses existing masters and never re-creates successful boards", async () => {
  const d = fixture(),
    broken = fixture();
  delete indexDoc(broken).by.get("light-icon").path;
  const app = sandbox(),
    initial = await buildPackage(broken),
    partial = await app.run(initial.package, "DemoKey");
  assert.equal(partial.status, "partial");
  assert.deepEqual(partial.remaining, ["light"]);
  const pack = await buildPackage(d, {}, {}, undefined, partial);
  assert.equal(pack.summary.boards, 1);
  assert.equal(pack.summary.definitions, 0);
  await assert.rejects(app.run(pack.package, "OtherFile"), /original Figma/);
  const again = await app.run(pack.package, "DemoKey");
  assert.deepEqual(again.completed, ["light"]);
  assert.equal(again.failures.length, 0);
  assert.equal(again.mapping.dark, undefined);
  assert.equal(again.mapping["def-off"], undefined);
  const toggle = app.byId.get(again.mapping["light-toggle"]);
  assert.equal((await toggle.getMainComponentAsync()).id, partial.mapping["def-off"]);
  assert.equal(
    app.byId.get(again.mapping["light-row0"]).reactions[0].actions[0].destinationId,
    partial.mapping.sheet
  );
  const b = sandbox(),
    stale = await b.run(initial.package, "DemoKey");
  b.byId.get(stale.mapping.dark).remove();
  await assert.rejects(
    b.run((await buildPackage(d, {}, {}, undefined, stale)).package, "DemoKey"),
    /Completed root/
  );
  await assert.rejects(buildPackage(d, { ids: ["dark"] }, {}, undefined, partial), /entire retry scope/);
  await assert.rejects(buildPackage(d, {}, {}, undefined, { ...partial, source: "wrong" }), /partial receipt/);
});
test("B03 large canvas offsets are recorded and relative spacing survives normalization", async () => {
  const d = fixture();
  for (const n of d.nodes)
    if (!n.parent && n.role !== "definition") {
      n.x += 500000;
      n.y -= 250000;
    }
  const { pkg, n } = await run({}, d);
  assert.equal(pkg.settings.offset.x, -500000);
  assert.equal(n("light").x, 0);
  assert.equal(n("dark").x, 440);
  assert.equal(n("sheet").y, 0);
});
test("A12 bundles the local offline manifest with a user-supplied development ID, never overwrites an existing plugin", async (t) => {
  const { prepareFigmaPlugin } = await import("../scripts/prepare-figma.mjs"),
    dir = await folder(t);
  const original = dir("generated.json");
  await fs.writeFile(original, JSON.stringify({ id: "123456789", networkAccess: { allowedDomains: ["*"] } }));
  const dest = await prepareFigmaPlugin(original, dir("prepared"));
  const m = JSON.parse(await fs.readFile(dest, "utf8"));
  assert.equal(m.id, "123456789");
  assert.deepEqual(m.networkAccess.allowedDomains, ["none"]);
  assert.equal(m.documentAccess, "dynamic-page");
  assert.equal(m.main, "code.js");
  assert.equal(m.ui, "ui.html");
  for (const name of [m.ui, m.main])
    assert.deepEqual(
      await fs.readFile(dir("prepared/" + name)),
      await fs.readFile(new URL("../figma-plugin/" + name, import.meta.url))
    );
  await assert.rejects(prepareFigmaPlugin("123456789", dir("prepared")), /EEXIST/);
  await assert.rejects(prepareFigmaPlugin("000", dir("no")), /numeric plugin ID/);
});
test("C04 split surrogate pairs and combining marks retain valid text and are sent for manual style review", async () => {
  const d = fixture();
  Object.assign(indexDoc(d).by.get("left"), {
    text: "😀e\u0301",
    runs: [
      { start: 0, end: 1, size: 50 },
      { start: 2, end: 3, size: 60 },
    ],
  });
  const { r, n } = await run({}, d);
  assert.equal(r.warnings.filter((v) => v.includes("grapheme boundary")).length, 2);
  assert.equal(n("left").characters, "😀e\u0301");
  assert.equal(n("left").ranges.length, 0);
});
