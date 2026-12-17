import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { createXDLiveBridge } from "../dist/live.js";
import { createXDLiveClient } from "../dist/live-client.js";
import { liveOperationSchema } from "../dist/live-schema.js";

const script = name => fs.readFileSync(new URL("../plugin/" + name + ".js", import.meta.url), "utf8");
function load(name) {
  const module = { exports: {} };
  vm.runInNewContext(script(name), { module });
  return module.exports;
}
const { readLive } = load("live-read");

function setup() {
  class RootNode {
    guid = "root";
    children = [];
    addChild(node, index = this.children.length) { node.parent = this; this.children.splice(index, 0, node); }
  }
  class Artboard extends RootNode {
    guid = "board";
    name = "Home";
    height = 900;
    width = 400;
    moveInParentCoordinates(x, y) { this.boundsInParent = { x, y, width: this.width, height: this.height }; }
    removeFromParent() { this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  }
  class Line {
    guid = "line";
    setStartEnd(...coords) { this.coords = coords; }
  }
  class Rectangle {
    guid = "box"; name = "Continue";
    opacity = 1; visible = true; locked = false; fixedWhenScrolling = false; markedForExport = false;
    boundsInParent = { x: 20, y: 40, width: 100, height: 50 };
    moveInParentCoordinates(dx, dy) { this.boundsInParent.x += dx; this.boundsInParent.y += dy; }
  }
  const root = new RootNode();
  const home = new Artboard(); home.guid = "home"; root.addChild(home);
  const box = new Rectangle(); home.addChild(box);
  const selection = { items: [box], editContext: root, insertionParent: home, focusedArtboard: home };
  const scenegraph = { selection, root, Artboard, Rectangle, Line, Color: class Color { constructor(value) { this.value = value; } },
    getNodeByGUID(id) { return [root, home, ...root.children, ...home.children].find(n => n.guid === id); } };
  const interactions = { flows: [{ name: "Start", homeArtboard: home, url: "private" }],
    allInteractions: [{ triggerNode: box, interactions: [{ trigger: { type: "tap" }, action: { type: "overlay", destination: home } }] }] };
  const application = { activeDocument: { name: "Demo", guid: "doc" }, edits: 0,
    editDocument(options, run) { this.edits++; return run(selection, root); } };
  const modules = { application, scenegraph, interactions, commands: {}, "./live-read": { readLive }, "./official-api": load("official-api") };
  const completions = [];
  const ctx = { module: { exports: {} }, document: {}, window: {}, setInterval() {}, require: key => modules[key],
    fetch: async (url, options) => {
      if (url.endsWith("/complete")) completions.push(JSON.parse(options.body));
      return { ok: true };
    } };
  vm.runInNewContext(script("main") +
    '\nmodule.exports.probe = { applyNext, dismissNext, poll, reportReceipt, validateOperation, executeOperation,' +
    ' show(){visible=true}, queue(op){pending.push({id:"job",documentGuid:"doc",operation:op})}, pending, getReceipt(){return receipt} };', ctx);
  return { api: ctx.module.exports.probe, ctx, scenegraph, application, interactions, root, home, box, completions };
}

test("live pages include nodes past 500, selection context, flows and scoped searches without editing", () => {
  const { scenegraph, home, interactions, application } = setup();
  for (let i = 0; i < 505; i++) home.addChild({ guid: "node" + i, name: "item" + i });
  const last = readLive({ type: "layers", offset: 500, limit: 10 }, scenegraph);
  assert.equal(last.total, 507);
  assert.equal(last.layers.length, 7);
  assert.equal(last.layers.at(-1).guid, "node504");
  assert.equal(last.layers[0].artboardGuid, "home");
  const scoped = readLive({ type: "layers", rootGuid: "home", query: "ITEM504" }, scenegraph);
  assert.equal(scoped.total, 1);
  assert.equal(readLive({ type: "layers", maxDepth: 0 }, scenegraph).depthLimited, true);
  const selection = readLive({ type: "selection" }, scenegraph);
  assert.equal(selection.editContextGuid, "root");
  assert.equal(selection.items[0].parentGuid, "home");
  assert.equal(readLive({ type: "artboards" }, scenegraph).total, 1);
  const wires = readLive({ type: "interactions", sourceGuid: "box", destinationGuid: "home" }, scenegraph, interactions);
  assert.equal(wires.interactions[0].action, "overlay");
  assert.equal(wires.flows[0].homeArtboardGuid, "home");
  assert.equal(wires.flows[0].url, undefined);
  assert.throws(() => readLive({ type: "official_api" }, scenegraph), /不支持/);
  assert.equal(application.edits, 0);
});

test("new typed edits create artboards and lines, position a layer, change flags and report created GUIDs", async () => {
  const { api, box, root, home, scenegraph, completions, application } = setup();
  const operations = [
    { type: "create_artboard", name: "Next", width: 390, height: 1040, x: 550, y: 0, viewportHeight: 844 },
    { type: "set_viewport_height", targetGuid: "home", viewportHeight: 750 },
    { type: "create_line", parentGuid: "home", startX: 20, startY: 0, endX: 300, endY: 0, stroke: "#123456", strokeWidth: 1 },
    { type: "set_position", targetGuid: "box", x: 0, y: 70 },
    { type: "set_layer_properties", targetGuid: "box", opacity: 0.6, fixedWhenScrolling: true, markedForExport: true },
    { type: "set_selection", targetGuids: [] }
  ];
  operations.forEach(op => assert.ok(liveOperationSchema.safeParse(op).success));
  api.queue({ type: "batch", operations });
  await api.applyNext();
  assert.equal(application.edits, 1);
  assert.deepEqual(completions[0].result.created.map(x => x.guid), ["board", "line"]);
  assert.equal(root.children[0].name, "Next");
  assert.equal(home.viewportHeight, 750);
  assert.equal(box.opacity, 0.6);
  assert.equal(box.markedForExport, true);
  assert.equal(box.fixedWhenScrolling, true);
  assert.equal(box.boundsInParent.x, 0);
  assert.equal(box.boundsInParent.y, 70);
  assert.equal(scenegraph.selection.items.length, 0);
});

test("invalid flags, empty changes and deletion of all boards are rejected before editing", async () => {
  const { api, scenegraph, root, application, completions } = setup();
  const second = new scenegraph.Artboard();
  root.addChild(second);
  assert.equal(liveOperationSchema.safeParse({ type: "set_layer_properties", targetGuid: "box" }).success, false);
  assert.equal(liveOperationSchema.safeParse({ type: "set_layer_properties", targetGuid: "box", opacity: 1.2 }).success, false);
  assert.throws(() => api.validateOperation({ type: "set_layer_properties", targetGuid: "home", locked: true }, scenegraph, {}), /画板/);
  assert.throws(() => api.validateOperation({ type: "set_selection", targetGuids: ["home", "box"] }, scenegraph, {}), /混选/);
  api.queue({ type: "batch", operations: ["home", "board"].map(targetGuid => ({ type: "delete_node", targetGuid })) });
  await api.applyNext();
  assert.match(completions[0].error, /全部画板/);
  assert.equal(application.edits, 0);
});

test("switching documents blocks Apply and a local dismissal never edits the new document", async () => {
  const { api, application, completions } = setup();
  api.queue({ type: "move_node", targetGuid: "box", dx: 3, dy: 1 });
  application.activeDocument.guid = "other";
  await api.applyNext();
  assert.equal(application.edits, 0);
  assert.equal(api.pending.length, 1);
  await api.dismissNext();
  assert.equal(completions[0].dismissed, true);
});

test("native references from another document are refused", async () => {
  const { runAPIProgram } = load("official-api");
  const handle = await runAPIProgram({ steps: [{ action: "get", target: { $global: "root" } }], returnReference: true },
    { root: { value: 1 }, documentGuid: "a" });
  await assert.rejects(runAPIProgram({ steps: [{ action: "get", target: handle }] }, { documentGuid: "b" }), /当前文档/);
});

test("a receipt can retry after a lost response without applying an edit twice", async () => {
  const { api, ctx, application, box } = setup();
  let attempts = 0;
  ctx.fetch = async () => { if (!attempts++) throw new Error("offline"); return { ok: true }; };
  api.queue({ type: "move_node", targetGuid: "box", dx: 3, dy: 1 });
  await api.applyNext();
  await api.applyNext();
  assert.ok(api.getReceipt());
  await api.reportReceipt();
  assert.equal(api.getReceipt(), null);
  assert.equal(application.edits, 1);
  assert.equal(attempts, 2);
  assert.equal(box.boundsInParent.x, 23);
});

test("an asynchronous XD edit failure cannot be reported as completed", async () => {
  const { api, application, completions } = setup();
  application.editDocument = async () => { throw Error("denied by XD"); };
  api.queue({ type: "move_node", targetGuid: "box", dx: 3, dy: 1 });
  await api.applyNext();
  assert.equal(completions[0].error, "denied by XD");
});

test("real HTTP panel poll serves a read while keeping the pending edit behind Apply", async t => {
  const { api, ctx, box } = setup();
  const host = createXDLiveBridge({ port: 0, token: "panel-fixture" });
  await host.start();
  t.after(() => host.close());
  const client = createXDLiveClient({ port: host.port, token: "panel-fixture" });
  ctx.fetch = (url, options) => {
    options.headers.Authorization = "Bearer panel-fixture";
    return fetch(url.replace(":18743/", ":" + host.port + "/"), options);
  };
  api.show();
  await api.poll();
  const job = await client.enqueue({ type: "move_node", targetGuid: "box", dx: 5, dy: 0 }, "doc");
  await api.poll();
  assert.equal(api.pending.length, 1);
  const reading = client.read({ type: "selection" }, "doc");
  for (let i = 0; i < 3; i++) await api.poll();
  assert.equal((await reading).items[0].guid, "box");
  assert.equal(box.boundsInParent.x, 20);
  await api.applyNext();
  assert.equal(box.boundsInParent.x, 25);
  assert.equal((await client.getCommandStatus(job.id)).status, "completed");
});

test("assets expose gradient stops and searchable character styles as plain data", () => {
  const color = { toHex() { return "#1122AAFF"; } };
  const assets = {
    colors: { get: () => [{ name: "Ink", color }, { name: "Sky", gradientType: "linear", colorStops: [{ stop: 0, color }] }] },
    characterStyles: { get: () => [{ name: "Title", style: { fill: color, fontSize: 18, fontFamily: "Test Sans" } }] }
  };
  const page = readLive({ type: "assets", limit: 2 }, {}, null, assets);
  assert.equal(page.total, 3);
  assert.equal(page.assets[1].colorStops[0].color, "#1122AAFF");
  const text = readLive({ type: "assets", kind: "characterStyles", query: "sans" }, {}, null, assets);
  assert.equal(text.assets[0].fill, "#1122AAFF");
  assert.equal(text.assets[0].fontSize, 18);
});
