import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { connectMCP } from "../scripts/mcp-test-client.mjs";
import { createXDLiveBridge } from "../dist/live.js";

const pluginDir = process.env.XD_TEST_PLUGIN_DIR || fileURLToPath(new URL("../plugin", import.meta.url));
const source = name => fs.readFileSync(path.join(pluginDir, name + ".js"), "utf8");

async function fixture(t) {
  const token = "local-test";
  const host = createXDLiveBridge({ port: 0, token });
  await host.start();
  t.after(() => host.close());
  const elements = new Map();
  function element() {
    return {
      querySelector(id) {
        if (!elements.has(id)) elements.set(id, element());
        return elements.get(id);
      },
      children: [],
      appendChild(child) { this.children.push(child); },
      set innerHTML(html) { this.children = []; },
      addEventListener(name, fn) { this[name] = fn; }
    };
  }
  const board = { constructor: { name: "Artboard" }, name: "Home", guid: "home", children: [], viewportHeight: 812 };
  const box = { constructor: { name: "Rectangle" }, guid: "item", name: "Button", parent: board, opacity: 1,
    visible: true, locked: false, markedForExport: false, fixedWhenScrolling: false, boundsInParent: { x: 35, y: 45 } };
  board.children.push(box);
  const root = { guid: "root", children: [board] };
  const selection = { items: [box], focusedArtboard: board, insertionParent: board, editContext: root };
  const activeDocument = { name: "Test", guid: "doc" };
  let edits = 0;
  const modules = {
    application: { activeDocument, editDocument(options, run) { edits++; return run(selection, root); } },
    scenegraph: { root, selection, getNodeByGUID: id => [root, board, box].find(n => n.guid === id) },
    commands: {},
    interactions: { allInteractions: [{ triggerNode: box, interactions: [{ trigger: { type: "tap" }, action: { type: "goBack" } }] }], flows: [] },
    assets: { colors: { get: () => [{ name: "Ink", color: { toHex: () => "#123456FF" } }] }, characterStyles: { get: () => [] } }
  };
  for (const name of ["live-read", "official-api"]) {
    const module = { exports: {} };
    vm.runInNewContext(source(name), { module });
    modules["./" + name] = module.exports;
  }
  const module = { exports: {} };
  let poll;
  vm.runInNewContext(source("main"), {
    module, document: { createElement: element }, window: {}, require: key => modules[key],
    setInterval(fn) { poll = fn; },
    fetch(url, opts) {
      const parsed = new URL(url);
      assert.equal(parsed.hostname, "127.0.0.1");
      opts.headers.Authorization = "Bearer " + token;
      return fetch("http://127.0.0.1:" + host.port + parsed.pathname + parsed.search, opts);
    }
  });
  const panel = module.exports.panels.xdMcpBridge;
  panel.show({ node: element() });
  const pump = setInterval(poll, 15);
  t.after(() => { clearInterval(pump); panel.hide(); });
  const client = await connectMCP(t, host.port, token);
  async function call(name, args) {
    const result = await client.call(name, args);
    assert.ok(!result.isError, name + ": " + result.content[0].text.slice(0, 180));
    return result.structuredContent;
  }
  async function button(id) {
    const input = elements.get(id);
    for (let i = 0; i < 100 && input.disabled; i++) await delay(15);
    assert.equal(input.disabled, false, id);
    await input.click();
  }
  return { host, client, call, panel, button, activeDocument, elements, box, edits: () => edits };
}

test("stdio MCP → live bridge → panel mock supports all live reads and a confirmed edit", async t => {
  const { call, box, edits, button } = await fixture(t);
  const status = await call("xd_live_status");
  assert.equal(status.supportsLiveQueries, true);
  assert.equal(status.document.guid, "doc");
  const read = await call("xd_live_get_document", { expectedDocumentGuid: "doc", rootGuid: "home", query: "button" });
  assert.equal(read.layers[0].guid, "item");
  assert.equal((await call("xd_live_get_selection")).editContextGuid, "root");
  assert.equal((await call("xd_live_list_artboards")).artboards[0].viewportHeight, 812);
  assert.equal((await call("xd_live_list_assets", { kind: "colors" })).assets[0].color, "#123456FF");
  assert.equal((await call("xd_live_list_interactions")).interactions[0].action, "goBack");
  assert.equal(edits(), 0);
  const queued = await call("xd_live_queue_edit", { expectedDocumentGuid: "doc",
    operation: { type: "set_layer_properties", targetGuid: "item", opacity: 0.25, markedForExport: true } });
  assert.equal(box.opacity, 1);
  await button("#apply-next");
  assert.equal((await call("xd_live_edit_status", { id: queued.id })).status, "completed");
  assert.equal(edits(), 1);
  const result = await call("xd_live_get_selection");
  assert.equal(result.items[0].opacity, 0.25);
  assert.equal(result.items[0].markedForExport, true);
});

test("a mismatched document guard and a dismissed batch leave the fixture untouched", async t => {
  const { call, client, button, edits, elements } = await fixture(t);
  const operation = { type: "set_layer_properties", targetGuid: "item", visible: false };
  const wrong = await client.call("xd_live_queue_edit", { expectedDocumentGuid: "old", operation });
  assert.equal(wrong.isError, true);
  const queued = await call("xd_live_queue_batch", { operations: Array(25).fill(operation) });
  await button("#dismiss-next");
  assert.equal((await call("xd_live_edit_status", { id: queued.id })).status, "dismissed");
  assert.equal(edits(), 0);
  assert.match(elements.get("#feedback").textContent, /忽略/);
});

test("wrong bridge token leaves stdio and reference tools usable with an actionable live error", async t => {
  const host = createXDLiveBridge({ port: 0, token: "correct" });
  await host.start();
  t.after(() => host.close());
  const { call } = await connectMCP(t, host.port, "different");
  const status = await call("xd_live_status");
  assert.equal(status.isError, true);
  assert.match(status.content[0].text, /401.*token/i);
  const docs = await call("xd_official_api_reference", { query: "SceneNode.opacity" });
  assert.ok(docs.structuredContent.pages.some(p => p.title === "SceneNode"));
  const method = await call("xd_official_api_reference", { query: "xd_api_color_to_hex" });
  assert.equal(method.structuredContent.nativeTool.name, "xd_api_color_to_hex");
});
