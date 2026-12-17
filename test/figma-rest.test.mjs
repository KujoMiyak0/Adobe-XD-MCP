import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { fixture, folder, imageBytes } from "../scripts/figma-fixture.mjs";
import { ref, mockAPI, rawDesign } from "../scripts/figma-rest-fixture.mjs";
import { figmaRef, restClient, responseBytes, inbox, figmaLink } from "../dist/figma/rest.js";
import { restSnapshot } from "../dist/figma/from-figma.js";
import { resolveVariables } from "../dist/figma/design.js";
import { review, compare } from "../dist/figma/quality.js";
import { select } from "../dist/figma/scope.js";
import { digest } from "../dist/figma/files.js";
const auth = { FIGMA_TOKEN: "fixture-only" };
test("G01 G02 G03 G05 G07 G12 scoped Figma HTTPS reads, pagination metadata, fills and aliases use a network-free fake", async () => {
  const { send, calls } = mockAPI(),
    api = restClient(send, auth);
  assert.deepEqual(figmaRef(ref), { key: "DemoKey", node: "1:2" });
  assert.deepEqual(figmaRef(figmaLink("DemoKey", "I1:2;4:6")), { key: "DemoKey", node: "I1:2;4:6" });
  assert.throws(() => figmaRef("https://notfigma.com/file/DemoKey"));
  assert.throws(() => figmaRef("https://figma.com@bad.invalid/file/DemoKey"));
  const d = await api.snapshot({ ref, includeVariables: true, images: true, depth: 2 });
  assert.equal(calls[0].url.pathname, "/v1/files/DemoKey/nodes");
  assert.equal(calls[0].url.searchParams.get("ids"), "1:2");
  assert.equal(calls[0].url.searchParams.get("geometry"), "paths");
  assert.equal(calls[0].url.searchParams.get("plugin_data"), "shared");
  assert.ok(d.partial);
  assert.equal(d.nodes.length, 4);
  assert.equal(d.version, "v2");
  assert.equal(d.sourceDocument, "design01");
  assert.equal(d.nodes[1].fill, "#FFFFFFCC");
  assert.equal(d.nodes[1].runs[1].style, "Bold");
  assert.equal(d.nodes[1].tracking, 5);
  assert.equal(d.nodes[1].x, 4);
  assert.equal(d.nodes[1].source, "light-row0");
  assert.equal(d.nodes[2].crop[0][2], 0.2);
  assert.equal(d.assets.logo.digest, digest(imageBytes()));
  assert.ok(d.warnings.some((w) => w.includes("Unexpected Figma asset host")));
  assert.equal(calls.filter((c) => c.url.hostname.endsWith(".invalid")).length, 0);
  assert.equal(calls.filter((c) => c.url.hostname.includes("amazonaws")).length, 1);
  assert.equal(resolveVariables(d, "Dark").bindings[0].value, "#000000");
  const whole = restSnapshot(rawDesign());
  assert.equal(whole.pages[0].name, "Shipping");
  assert.equal(whole.nodes[0].section, "Inbox");
  assert.equal(whole.nodes[0].layout.gap, 22);
  assert.deepEqual(whole.starts, ["1:2"]);
  assert.equal(whole.wires[0].action, "BACK");
  assert.equal(select(whole, { pages: ["Shipping"] }).view.nodes.length, 4);
  assert.equal(select(whole, { sections: ["Inbox"] }).view.nodes.length, 4);
  assert.throws(() => select(whole, { pages: ["bad"] }), /no roots/);
});
test("G04 G08 renders only selected frames and compares two explicit versions without modifying source data", async (t) => {
  const path = await folder(t),
    { send, calls } = mockAPI(),
    api = restClient(send, { FIGMA_OAUTH_TOKEN: "fixture-only" });
  const r = await api.render(ref, path("frame.png"), 2, undefined, "v2");
  assert.equal(r.id, "1:2");
  assert.equal(r.scale, 2);
  assert.equal(r.sha256, digest(await fs.readFile(path("frame.png"))));
  assert.equal(calls[0].headers.get("authorization"), "Bearer fixture-only");
  assert.equal(calls[0].url.searchParams.get("scale"), "2");
  assert.equal(calls[0].url.searchParams.get("format"), "png");
  assert.equal(calls[0].url.searchParams.get("version"), "v2");
  assert.equal(calls[1].headers.has("authorization"), false);
  const log = await api.versions(ref, 2, "cursor");
  assert.equal(log.versions.length, 2);
  assert.ok(log.more);
  const old = await api.snapshot({ ref, version: "v1" }),
    later = await api.snapshot({ ref, version: "v2" });
  const diff = compare(old, later);
  assert.equal(diff.summary.issues.text, 1);
  assert.equal(diff.issues.find((i) => i.type === "text").target, "1:3");
  assert.equal(diff.summary.missing, 0);
});
test("G09 G10 G11 anchored comments, replies, conflicting edits and missing discussion threads can be tracked locally", async () => {
  const { send } = mockAPI(),
    api = restClient(send, auth);
  const f = await api.snapshot({ ref, includeComments: true });
  const r = review(f, fixture(), [
    { id: "p", resolved: true, message: "改文案" },
    { id: "gone", message: "earlier" },
  ]);
  const first = r.comments.find((c) => c.id === "p");
  assert.equal(first.target, "light-row0");
  assert.equal(first.state, "reopened");
  assert.equal(first.field, "text");
  assert.ok(first.xdPath.includes("Inbox_Light"));
  assert.ok(first.link.includes("1-3"));
  assert.equal(r.comments.find((c) => c.id === "r").target, "light-row0");
  assert.equal(r.comments.find((c) => c.id === "close").state, "resolved");
  assert.ok(r.comments.find((c) => c.id === "un").unlocated);
  assert.equal(r.needsReview.length, 1);
  assert.deepEqual(r.unseen, ["gone"]);
});
test("J12 only the exact reviewed comment can be sent to the fake; a duplicate does not post again", async () => {
  const { send, calls } = mockAPI(),
    api = restClient(send, auth);
  const preview = await api.post(ref, "1:3", "Review once");
  assert.equal(preview.status, "preview");
  assert.equal(calls.length, 0);
  await assert.rejects(api.post(ref, "1:2", "Review once", preview.confirmation), /changed/);
  await assert.rejects(api.post(ref, "1:3", "different", preview.confirmation), /changed/);
  assert.equal(calls.length, 0);
  assert.equal((await api.post(ref, "1:3", "Review once", preview.confirmation)).status, "published");
  assert.equal((await api.post(ref, "1:3", "Review once", preview.confirmation)).status, "duplicate");
  assert.equal(calls.filter((c) => c.method === "POST").length, 1);
});
test("I13 webhook import deduplicates updates into local pending tasks, validates passcode and never writes", () => {
  const event = {
    event_type: "FILE_UPDATE",
    file_key: "DemoKey",
    timestamp: "2026-09-04T04:00:00Z",
    passcode: "test-only",
  };
  const data = inbox(
    [event, event, { ...event, event_type: "FILE_COMMENT" }, { ...event, event_type: "PING" }],
    "test-only"
  );
  assert.equal(data.pending.length, 1);
  assert.equal(data.pending[0].verified, true);
  assert.equal(data.duplicate, 1);
  assert.equal(data.ignored, 1);
  assert.equal(data.automaticWrites, false);
  assert.throws(() => inbox(event, "another"), /passcode/);
  assert.equal(JSON.stringify(data).includes("test-only"), false);
});
test("G01 G05 limits response bytes, denies unexpected hosts, refuses missing credentials and propagates rate or permission limits", async () => {
  const { send, calls } = mockAPI();
  await assert.rejects(restClient(send, {}).snapshot({ ref }), /No Figma/);
  assert.equal(calls.length, 0);
  await assert.rejects(restClient(send, auth).snapshot({ ref, ids: ["invalid"] }), /node ID/);
  await assert.rejects(responseBytes(new Response("1234567"), 3), /too large/);
  await assert.rejects(responseBytes(new Response("1", { headers: { "Content-Length": "200" } }), 3), /oversized/);
  for (const status of [401, 403, 404, 429]) {
    let count = 0;
    const bad = restClient(async () => {
      count++;
      return new Response("secret body", { status });
    }, auth);
    await assert.rejects(
      bad.snapshot({ ref }),
      (e) => e.message.includes(String(status)) && !e.message.includes("secret body")
    );
    assert.equal(count, 1);
  }
});
