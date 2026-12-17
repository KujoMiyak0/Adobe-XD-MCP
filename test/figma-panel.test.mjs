import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";
import { fixture, linked } from "../scripts/figma-fixture.mjs";
import { returnHost } from "../scripts/xd-figma-sandbox.mjs";
import { buildReturn } from "../dist/figma/return.js";

const panelDir = process.env.XD_MCP_TEST_PANEL_DIR || fileURLToPath(new URL("../plugin/", import.meta.url));
const file = (name) => path.join(panelDir, name);
function setup() {
  const host = returnHost(file("figma-return.js"));
  const { sg, commands, selection, api } = host;
  const widgets = new Map(),
    saved = [],
    sent = [];
  const make = () => ({
    children: [],
    appendChild(n) {
      this.children.push(n);
    },
    querySelector(k) {
      if (!widgets.has(k)) widgets.set(k, make());
      return widgets.get(k);
    },
    addEventListener(name, fn) {
      this[name] = fn;
    },
    set innerHTML(value) {
      this.children = [];
      this.markup = value;
    },
  });
  const app = {
    activeDocument: { guid: "design01", name: "Demo" },
    edits: 0,
    editDocument(opts, fn) {
      this.edits++;
      assert.ok(opts.editLabel.includes("Figma"));
      return fn(selection, sg.root);
    },
  };
  const picker = {
    async getFileForOpening() {
      return { read: async () => picker.payload };
    },
    async getFileForSaving() {
      return { write: async (text) => saved.push(JSON.parse(text)) };
    },
  };
  const modules = {
    application: app,
    commands,
    scenegraph: sg,
    "./figma-return": api,
    uxp: { storage: { localFileSystem: picker } },
  };
  const context = {
    module: { exports: {} },
    setInterval() {},
    window: {},
    document: { createElement: make },
    require: (name) => modules[name],
    fetch: async (url, opts) => {
      sent.push([url, opts.body]);
      return { ok: true };
    },
  };
  vm.runInNewContext(
    fs.readFileSync(file("main.js"), "utf8") +
      "\nmodule.exports.test={render,create,pending,queue(c){pending.push(c);polling=true;render()}}",
    context,
    { timeout: 3000 }
  );
  const panel = context.module.exports.test,
    ui = panel.create();
  panel.render();
  const $ = (k) => ui.querySelector("#" + k),
    click = (k) => $(k).click();
  return { host, app, ui, panel, $, click, picker, saved, sent };
}
test("H01 H02 local XD file picker works with no bridge, requires a click, enforces document identity and saves a receipt", async () => {
  const { host, app, panel, $, click, picker, saved, sent, ui } = setup();
  assert.ok(ui.markup.includes("open-figma") && ui.markup.includes("save-figma"));
  const f = linked(fixture()),
    t = buildReturn(f, { mode: "boards", scope: { boards: ["Sheet"] } }).transfer;
  picker.payload = JSON.stringify(t);
  await click("open-figma");
  assert.equal(app.edits, 0);
  assert.equal(panel.pending.length, 1);
  assert.equal(host.sg.root.children.length, 0);
  assert.ok($("queue-list").children[0].textContent.includes("Sheet"));
  assert.equal($("apply-next").disabled, false);
  app.activeDocument.guid = "other";
  panel.render();
  assert.equal($("apply-next").disabled, true);
  await click("apply-next");
  assert.equal(app.edits, 0);
  await click("dismiss-next");
  assert.equal(panel.pending.length, 0);
  app.activeDocument.guid = "design01";
  await click("open-figma");
  await click("apply-next");
  await click("apply-next");
  assert.equal(app.edits, 1);
  assert.equal(host.sg.root.children.length, 1);
  await click("save-figma");
  assert.equal(saved[0].batch, t.batch);
  assert.ok(saved[0].created[t.nodes[0].id]);
  assert.equal(sent.length, 0);
});
test("H03 asynchronous open, malformed input and cross-document commands cannot bypass the XD Apply action", async () => {
  const { host, app, panel, $, click, picker, sent } = setup();
  picker.payload = '{"fake":true}';
  await click("open-figma");
  assert.equal(panel.pending.length, 0);
  assert.ok($("apply-next").disabled);
  const d = fixture(),
    f = linked(d),
    row = f.nodes.find((n) => n.source === "light-row0");
  row.text = "Result";
  const transfer = JSON.stringify(buildReturn(f, { mode: "text" }, d).transfer);
  const text = host.install("light-row0", new host.sg.Text());
  text.text = "Row 0";
  picker.payload = transfer;
  app.activeDocument.guid = "other";
  await click("open-figma");
  assert.equal(panel.pending.length, 0);
  assert.equal(app.edits, 0);
  panel.queue({ id: "test", documentGuid: "design01", operation: { type: "figma_import", transfer } });
  await click("apply-next");
  assert.equal(app.edits, 0);
  assert.equal(text.text, "Row 0");
  app.activeDocument.guid = "design01";
  panel.render();
  await click("apply-next");
  assert.equal(app.edits, 1);
  assert.equal(text.text, "Result");
  assert.equal(sent.length, 1);
  const r = JSON.parse(sent[0][1]);
  assert.equal(r.id, "test");
  assert.equal(r.result.operationCount, 1);
});
