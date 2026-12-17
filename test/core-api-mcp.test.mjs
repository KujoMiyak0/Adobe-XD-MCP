import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createXDLiveBridge } from "../dist/live.js";
import { connectMCP } from "../scripts/mcp-test-client.mjs";

const catalog = JSON.parse(fs.readFileSync(new URL("../data/core-api-methods.json", import.meta.url), "utf8"));

test("every documented core endpoint is discoverable and queues its own native method through MCP", async t => {
  const token = "routing-test";
  const bridge = createXDLiveBridge({ port: 0, token });
  await bridge.start();
  t.after(() => bridge.close());
  const headers = { authorization: "Bearer " + token, "content-type": "application/json" };
  const base = "http://127.0.0.1:" + bridge.port;
  async function post(path, data) {
    const response = await fetch(base + path, { method: "POST", headers, body: JSON.stringify(data) });
    assert.equal(response.status, 204);
  }
  await post("/v1/state", { document: { name: "Routing fixture", guid: "doc" }, layers: [] });
  const { rpc, call } = await connectMCP(t, bridge.port, token);
  const { tools } = await rpc("tools/list");
  assert.equal(tools.filter(t => !t.name.startsWith("xd_figma_")).length, 177);
  assert.equal(tools.filter(t => t.name.startsWith("xd_figma_")).length, 21);
  assert.equal(new Set(tools.map(t => t.name)).size, 198);
  for (const name of ["xd_live_get_selection", "xd_live_list_artboards", "xd_live_list_interactions",
    "xd_live_list_assets", "xd_list_interactions", "xd_list_components", "xd_audit_prototype", "xd_compare_documents", "xd_audit_styles"]) {
    assert.equal(tools.find(t => t.name === name)?.annotations?.readOnlyHint, true, name);
  }
  for (const entry of catalog.entries) {
    assert.ok(tools.some(t => t.name === entry.tool));
    const args = entry.defaultTarget ? { args: [] } : { target: { $handle: "fixture" }, args: [] };
    const response = await call(entry.tool, args);
    assert.ok(!response.isError, entry.tool);
    const polled = await (await fetch(base + "/v1/poll", { headers })).json();
    const operation = polled.command.operation;
    const last = operation.program.steps.at(-1);
    assert.equal(operation.type, "official_api");
    assert.deepEqual(last.path, entry.kind === "constructor" ? [entry.owner] : entry.member.split("."));
    assert.equal(last.action, entry.kind === "constructor" ? "construct" : "call");
    assert.deepEqual(last.target, entry.defaultTarget ?? { $handle: "fixture" });
    await post("/v1/complete", { id: polled.command.id, result: { routingOnly: true } });
  }
});
