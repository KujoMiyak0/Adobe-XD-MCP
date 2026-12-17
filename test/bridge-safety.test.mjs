import assert from "node:assert/strict";
import test from "node:test";
import { createXDLiveBridge } from "../dist/live.js";
import { createXDLiveClient } from "../dist/live-client.js";

async function setup(t) {
  const token = "fixture";
  const host = createXDLiveBridge({ port: 0, token });
  await host.start();
  t.after(() => host.close());
  const base = "http://127.0.0.1:" + host.port;
  async function http(path, data) {
    return fetch(base + "/v1/" + path, {
      method: data === undefined ? "GET" : "POST", headers: { authorization: "Bearer " + token },
      body: data === undefined ? undefined : JSON.stringify(data)
    });
  }
  async function state(guid) {
    assert.equal((await http("state", { protocol: 2, document: { name: "Document", guid }, layers: [] })).status, 204);
  }
  async function poll(guid = "a", busy = false) {
    const res = await http("poll?protocol=2&documentGuid=" + guid + "&busy=" + Number(busy));
    assert.equal(res.status, 200);
    return res.json();
  }
  const client = createXDLiveClient({ port: host.port, token });
  await state("a");
  return { client, host, http, state, poll };
}

const move = { type: "move_node", targetGuid: "layer", dx: 2, dy: 0 };

test("stale document edits are rejected at enqueue and dismissed before delivery", async t => {
  const { client, state, poll } = await setup(t);
  const job = await client.enqueue(move, "a");
  await state("b");
  assert.equal((await poll("b")).command, null);
  assert.equal((await client.getCommandStatus(job.id)).status, "dismissed");
  await assert.rejects(client.enqueue(move, "a"), /document/i);
  const jobB = await client.enqueue(move, "b");
  const next = await poll("b");
  assert.equal(next.command.documentGuid, "b");
  assert.equal(next.command.id, jobB.id);
  assert.equal(next.state, undefined);
});

test("delivered tasks count toward the queue bound and dismiss acknowledgements are idempotent", async t => {
  const { host, poll, http } = await setup(t);
  const job = host.enqueue(move);
  await poll();
  for (let i = 1; i < 50; i++) host.enqueue(move);
  assert.throws(() => host.enqueue(move), /queue is full/);
  const ack = { id: job.id, dismissed: true };
  assert.equal((await http("complete", ack)).status, 204);
  assert.equal((await http("complete", ack)).status, 204);
  assert.equal(host.getCommandStatus(job.id).status, "dismissed");
  host.enqueue(move);
});

test("a read can run while an edit waits for approval and cannot enqueue changes", async t => {
  const { client, state, poll, http } = await setup(t);
  const job = await client.enqueue(move, "a");
  const result = client.read({ type: "selection", offset: 0, limit: 100 }, "a");
  let request;
  for (let i = 0; !request && i < 8; i++) {
    const response = await poll("a", true);
    assert.equal(response.command, null);
    request = response.read;
  }
  assert.equal(request.query.type, "selection");
  assert.equal(request.documentGuid, "a");
  assert.equal((await http("read-result", { id: request.id, documentGuid: "a", result: { items: [] } })).status, 204);
  assert.deepEqual(await result, { items: [] });
  assert.equal((await client.getCommandStatus(job.id)).status, "queued");
  assert.equal((await http("bridge/read", { type: "delete_node", targetGuid: "a" })).status, 400);
  assert.equal((await http("bridge/enqueue", { type: "batch", operations: [] })).status, 400);
  await state("b");
  await assert.rejects(client.read({ type: "layers" }, "a"), /document/i);
});

test("a pending read fails when the user switches documents", async t => {
  const { client, state, poll } = await setup(t);
  const done = assert.rejects(client.read({ type: "artboards" }, "a"), /document/i);
  for (let i = 0; i < 8; i++) if ((await poll()).read) break;
  await state("b");
  await done;
});

test("a bridge authentication error is actionable and does not start a competing host", async t => {
  const { host } = await setup(t);
  const wrong = createXDLiveClient({ port: host.port, token: "mismatch" });
  await assert.rejects(wrong.start(), /401.*token/i);
});
