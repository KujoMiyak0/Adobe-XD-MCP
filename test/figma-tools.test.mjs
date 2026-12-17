import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createXDLiveBridge } from "../dist/live.js";
import { connectMCP } from "../scripts/mcp-test-client.mjs";
import { fixture, folder, imageBytes, makeXD } from "../scripts/figma-fixture.mjs";
import { ref } from "../scripts/figma-rest-fixture.mjs";
import { sandbox } from "../scripts/figma-sandbox.mjs";

test("All 21 XD ↔ Figma tools execute through a real stdio MCP client with a private ephemeral bridge and a denied-by-default REST mock", async (t) => {
  const file = await folder(t),
    token = "fixture-only";
  const server = createXDLiveBridge({ port: 0, token });
  await server.start();
  t.after(() => server.close());
  const mock = new URL("../scripts/mock-figma-preload.mjs", import.meta.url);
  const client = await connectMCP(t, server.port, token, {
    XD_MCP_ALLOWED_ROOTS: path.dirname(file("base.json")),
    NODE_OPTIONS: "--import=" + mock.href,
    XD_MCP_FIGMA_TEST_ONLY: "1",
    FIGMA_TOKEN: "fake",
    FIGMA_ACCESS_TOKEN: "",
    FIGMA_OAUTH_TOKEN: "",
    FIGMA_WEBHOOK_PASSCODE: "mock",
  });
  const used = new Set();
  const call = async (name, args = {}) => {
    const result = await client.call("xd_figma_" + name, args);
    assert.ok(!result.isError, name + " · " + result.content?.[0]?.text.slice(0, 240));
    assert.deepEqual(result.structuredContent, JSON.parse(result.content[0].text));
    used.add("xd_figma_" + name);
    return result.structuredContent;
  };
  const reject = async (name, args, pattern) => {
    const result = await client.call("xd_figma_" + name, args);
    assert.ok(result.isError);
    assert.match(result.content[0].text, pattern);
  };
  const { tools } = await client.rpc("tools/list"),
    names = tools.filter((x) => x.name.startsWith("xd_figma_")).map((x) => x.name);
  assert.equal(names.length, 21);
  assert.equal(new Set(names).size, 21);
  const features = await call("features", { limit: 250 });
  assert.equal(features.total, 130);
  assert.equal(new Set(features.items.map((r) => r.id)).size, 130);
  assert.ok(features.items.every((f) => names.includes(f.tool)));
  assert.equal((await call("features", { query: "I06" })).items[0].id, "I06");
  const input = await makeXD(file("test.xd"));
  assert.equal((await call("inspect", { path: input })).boards, 1);
  const src = file("source.json"),
    dst = file("target.json"),
    base = file("base.json"),
    write = async (p, v) => fs.writeFile(p, JSON.stringify(v));
  const d = fixture();
  await write(base, d);
  d.nodes.find((n) => n.id === "light-row0").text = "New";
  await write(src, d);
  assert.ok((await call("design", { path: base, section: "layout", limit: 1 })).next);
  assert.equal((await call("prototype", { path: src, section: "wires" })).total, 14);
  const snap = await call("snapshot", { path: base, output: file("save.json") });
  assert.equal(snap.summary.boards, 3);
  assert.equal(JSON.parse(await fs.readFile(file("save.json"))).assets.logo.data, undefined);
  const pkg = await call("package", {
    path: base,
    output: file("pack.json"),
    scope: { boards: ["Sheet"] },
    settings: { review: true },
  });
  assert.equal(pkg.boards, 1);
  await reject("package", { path: base, output: file("pack.json") }, /exists/);
  await reject(
    "inspect",
    {
      path: new URL("../package.json", import.meta.url).pathname
        .replace(/^\/([A-Z]:)/, "$1")
        .replaceAll("%20", " "),
    },
    /outside|ENOENT/
  );
  const app = sandbox(),
    r = await app.run(JSON.parse(await fs.readFile(file("pack.json"))), "DemoKey");
  const receipt = file("receipt.json");
  await write(receipt, r);
  assert.equal((await call("receipt", { path: receipt })).total, Object.keys(r.mapping).length);
  const partial = file("partial.json");
  await write(partial, { ...r, status: "partial", remaining: ["light"] });
  assert.deepEqual((await call("receipt", { path: partial, section: "retry" })).resume.scopePreview.ids, ["light"]);
  const remote = await call("fetch", {
    ref,
    output: dst,
    includeComments: true,
    includeVariables: true,
    images: true,
  });
  assert.equal(remote.summary.nodes, 4);
  assert.equal(remote.summary.comments, 4);
  assert.equal((await call("versions", { ref })).versions[0].id, "v2");
  const right = file("render.png");
  assert.equal((await call("render", { ref, output: right })).id, "1:2");
  const note = { ref, nodeId: "1:3", message: "Only in mock" };
  const preview = await call("comment", note);
  assert.equal(preview.status, "preview");
  assert.equal((await call("comment", { ...note, confirmation: preview.confirmation })).status, "published");
  assert.equal((await call("comment", { ...note, confirmation: preview.confirmation })).status, "duplicate");
  assert.equal((await call("reviews", { path: dst, target: base, section: "conflicts" })).total, 1);
  const events = file("events.json");
  await write(events, {
    passcode: "mock",
    event_type: "FILE_UPDATE",
    timestamp: "2026-11-08T10:00:00Z",
    file_key: "DemoKey",
  });
  assert.equal((await call("events", { path: events })).pending[0].verified, true);
  const pair = { source: src, target: dst };
  const comparison = await call("compare", { ...pair, section: "text" });
  assert.equal(comparison.total, 1);
  const args = { ...pair, base, targetBase: dst, ids: ["light-row0"], fields: ["text"] };
  const plan = await call("sync", args);
  assert.equal(plan.changes, 1);
  assert.equal(plan.items[0].target, "1:3");
  const patch = file("patch.json");
  await reject("patch", { ...args, batch: "0".repeat(64), output: patch }, /batch changed/);
  assert.equal((await call("patch", { ...args, batch: plan.batch, output: patch })).changes, 1);
  assert.equal((await call("recheck", { ref, path: patch })).ready, true);
  const transfer = file("transfer.json");
  const back = await call("return", {
    path: dst,
    target: src,
    mode: "text",
    scope: { ids: ["1:3"] },
    output: transfer,
  });
  assert.equal(back.updates, 1);
  const local = "http://127.0.0.1:" + server.port;
  const headers = { Authorization: "Bearer " + token, "Content-Type": "application/json" };
  const resp = await fetch(local + "/v1/state", {
    headers,
    method: "POST",
    body: JSON.stringify({ protocol: 2, document: { guid: "design01", name: "Fixture" } }),
  });
  assert.ok(resp.ok);
  await resp.text();
  const queueArgs = { path: transfer, batch: back.batch, expectedDocumentGuid: "design01" };
  await reject("queue", { ...queueArgs, expectedDocumentGuid: "Wrong" }, /matching XD/);
  await reject("queue", { ...queueArgs, batch: "0".repeat(64) }, /mismatch/);
  const queue = await call("queue", queueArgs);
  assert.equal(queue.status, "queued");
  assert.equal(queue.requiresApply, true);
  const res = await fetch(local + "/v1/poll?protocol=2&documentGuid=design01&busy=0", { headers });
  const command = (await res.json()).command;
  assert.equal(command.id, queue.commandId);
  assert.equal(command.operation.type, "figma_import");
  const left = file("shot.png");
  await fs.writeFile(left, imageBytes(6, 4, 64));
  assert.equal((await call("visual", { left, right, output: file("diff.html") })).changed, 1);
  const qa = await call("report", {
    ...pair,
    images: [{ left, right, label: "One pixel" }],
    output: file("report.zip"),
  });
  assert.ok(qa.files.includes("images/0-heat.png"));
  assert.deepEqual([...used].sort(), names.sort());
});
