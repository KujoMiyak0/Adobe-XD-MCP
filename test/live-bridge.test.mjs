import assert from "node:assert/strict";
import test from "node:test";
import { createXDLiveBridge } from "../dist/live.js";

test("local bridge authenticates the XD panel, shares live state, and queues edits", async () => {
  const bridge = createXDLiveBridge({ port: 0, token: "test-secret" });
  await bridge.start();
  const base = `http://127.0.0.1:${bridge.port}`;
  const headers = { authorization: "Bearer test-secret", "content-type": "application/json" };

  try {
    const denied = await fetch(`${base}/v1/poll`);
    assert.equal(denied.status, 401);

    const sent = await fetch(`${base}/v1/state`, {
      method: "POST",
      headers,
      body: JSON.stringify({ document: { name: "Fixture.xd", guid: "doc-1" }, layers: [] })
    });
    assert.equal(sent.status, 204);
    assert.deepEqual(bridge.getStatus().document, { name: "Fixture.xd", guid: "doc-1" });

    const queued = bridge.enqueue({ type: "set_fill", targetGuid: "layer-1", color: "#123456" });
    const poll = await fetch(`${base}/v1/poll`, { headers });
    assert.deepEqual(await poll.json(), {
      state: { document: { name: "Fixture.xd", guid: "doc-1" }, layers: [] },
      command: { id: queued.id, operation: { type: "set_fill", targetGuid: "layer-1", color: "#123456" } }
    });

    const complete = await fetch(`${base}/v1/complete`, {
      method: "POST",
      headers,
      body: JSON.stringify({ id: queued.id, result: { applied: true } })
    });
    assert.equal(complete.status, 204);
    assert.deepEqual(bridge.getCommandStatus(queued.id), { id: queued.id, status: "completed", result: { applied: true } });
  } finally {
    await bridge.close();
  }
});
