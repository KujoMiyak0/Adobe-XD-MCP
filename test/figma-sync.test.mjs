import test from "node:test";
import assert from "node:assert/strict";
import { fixture, linked, imageBytes } from "../scripts/figma-fixture.mjs";
import { sandbox } from "../scripts/figma-sandbox.mjs";
import { match, sync } from "../dist/figma/sync.js";
import { media } from "../dist/figma/files.js";
import { indexDoc } from "../dist/figma/model.js";
import { buildPackage, updatePackage, approvedCopy } from "../dist/figma/package.js";
import { compare, nameHistory } from "../dist/figma/quality.js";

const node = (d, id) => d.nodes.find((n) => (n.source ?? n.id) === id);
const starting = () => {
  const base = fixture(),
    peer = linked(base);
  const a = structuredClone(base),
    b = structuredClone(peer);
  return { a, b, base, peer, plan: (opts = {}) => sync(a, b, base, opts, peer) };
};
test("A06 A10 I03 I04 checks target candidates, duplicates, renamed and moved nodes, explicit mapping and changed file identities", () => {
  const { a, b, base, peer, plan } = starting(),
    source = node(a, "light-row0"),
    target = node(b, source.id);
  const id = target.id;
  target.name = "Renamed";
  target.parent = node(b, "light").id;
  const renamed = compare(a, b).mapping.find((r) => r.source === source.id);
  assert.equal(renamed.target, id);
  assert.equal(renamed.targetName, "Renamed");
  const dup = { ...target, id: "MIRROR" };
  b.nodes.push(dup);
  const m = match(a, b);
  assert.ok(m.ambiguous.includes(source.id));
  const history = nameHistory(a, [peer, b]).find((row) => row.source === source.id);
  assert.equal(history.history[0].names[0].name, source.name);
  assert.equal(history.history[1].names.length, 2);
  assert.equal(history.history[1].names[1].name, "Renamed");
  assert.deepEqual(m.reverse.get(source.id), [id, dup.id]);
  assert.equal(m.pairs.has(source.id), false);
  assert.equal(match(a, b, { [source.id]: id }).pairs.get(source.id), id);
  assert.throws(() => match(a, b, { ["light-row0"]: id, ["dark-row0"]: id }), /duplicate/);
  b.nodes.pop();
  delete target.source;
  target.name = source.name;
  target.parent = node(b, "light-list").id;
  const unnamed = match(a, b);
  assert.ok(unnamed.candidates.find((q) => q.source === source.id).targets.includes(id));
  assert.ok(!unnamed.pairs.has(source.id));
  b.id = "CopyKey";
  source.text = "Update";
  assert.equal(plan().blocked, true);
  assert.throws(() => updatePackage(plan(), a, b), /Unverified/);
  assert.equal(plan({ allowCopy: true }).blocked, true);
  const approved = plan({ allowCopy: true, mapping: { [source.id]: id } });
  assert.equal(approved.blocked, false);
  assert.equal(approved.changes.length, 1);
  b.id = peer.id;
  b.sourceDocument = "different";
  assert.equal(sync(a, b, base).blocked, true);
});
test("I01 I02 I05 I07 I08 I14 separates source, target and dual edits, quarantines deletes, carries risks and invalidates stale copy approvals", () => {
  const { a, b, plan } = starting(),
    src = node(a, "light-row0"),
    dst = node(b, "light-row0");
  src.text = "Long message ".repeat(10);
  dst.x += 5;
  node(a, "dark-row0").text = "Local";
  node(b, "dark-row0").text = "Remote";
  node(a, "dark-row1").fill = "#FF00DD";
  node(b, "dark-row1").fill = "#FFAADD";
  a.nodes = a.nodes.filter((n) => n.id !== "dark-private");
  const first = plan();
  assert.equal(first.changes.length, 1);
  assert.equal(first.retained.length, 1);
  assert.equal(first.conflicts.length, 2);
  assert.equal(first.removed[0].action, "review-only");
  assert.equal(first.removed[0].id, "dark-private");
  assert.ok(first.risks.some((q) => q.kind === "possible-wrap" && q.id === dst.id));
  assert.deepEqual(first.affected, [node(b, "light").id]);
  assert.throws(() => updatePackage(first, a, b), /conflicts/);
  const approved = plan({ ownership: { text: "source", fill: "target" } });
  assert.equal(approved.conflicts.length, 0);
  assert.equal(approved.changes.length, 2);
  assert.equal(approved.retained.length, 2);
  const copy = plan({ ownership: { text: "target", fill: "target" }, choices: { "dark-row0.text": "copy" } });
  const keep = plan({ ownership: { text: "target", fill: "target" } });
  assert.deepEqual(approvedCopy(a, copy), ["dark"]);
  assert.notEqual(copy.batch, keep.batch);
  node(a, "dark-row1").width += 1;
  assert.notEqual(
    copy.batch,
    plan({ ownership: { text: "target", fill: "target", width: "target" }, choices: { "dark-row0.text": "copy" } })
      .batch
  );
  const limited = plan({ ids: ["light-row0"], fields: ["text"] });
  assert.equal(limited.changes.length, 1);
  assert.equal(limited.removed.length, 0);
  assert.equal(limited.retained.length, 0);
  assert.equal(limited.conflicts.length, 0);
  a.partial = true;
  assert.equal(plan().removed[0].reason, "scope-or-access-change");
});
test("I05 I06 I09 I10 I11 I12 applies only approved fields, detects concurrent writes, blocks wrong files and conditionally restores old values", async () => {
  const base = fixture(),
    app = sandbox();
  const imported = await app.run((await buildPackage(base)).package, "DemoKey");
  const capture = async () => (await app.send({ type: "capture", scope: "file", images: true })).result;
  const other = await capture(),
    a = structuredClone(base);
  node(a, "light-row0").text = "Approved";
  node(a, "dark-row1").text = "Second";
  node(a, "light-bg").fill = "#FF00DD";
  const n = (id) => app.byId.get(imported.mapping[id]);
  const frameX = n("light-row0").x;
  n("light-row0").x += 7;
  const current = await capture(),
    plan = sync(a, current, base, {}, other);
  assert.equal(plan.changes.length, 3);
  assert.equal(plan.conflicts.length, 0);
  assert.equal(plan.retained.length, 1);
  const pkg = updatePackage(plan, a, current),
    inverse = updatePackage(plan, a, current, true);
  assert.equal(pkg.document.nodes.length, 0);
  assert.equal(pkg.updates.length, 3);
  assert.equal(inverse.updates.length, 3);
  await assert.rejects(app.run(pkg, "wrong-file"), /target file key/);
  n("dark-row1").characters = "Someone else's change";
  await assert.rejects(app.run(pkg, "DemoKey"), /changed since preview/);
  assert.equal(n("light-row0").characters, "Row 0");
  n("dark-row1").characters = "Row 1";
  const updated = await app.run(pkg, "DemoKey");
  assert.equal(updated.verified.length, 3);
  assert.equal(n("light-row0").characters, "Approved");
  assert.equal(n("light-row0").x, frameX + 7);
  assert.equal(node(await capture(), "light-row0").x, node(other, "light-row0").x + 7);
  assert.equal(n("light-toggle").type, "INSTANCE");
  const played = await app.run(pkg, "DemoKey");
  assert.equal(played.unchanged, 3);
  assert.equal(played.completed.length, 0);
  const done = sync(a, await capture(), base, { completed: updated.verified }, other);
  assert.equal(done.replay.length, 3);
  assert.equal(done.changes.length, 0);
  n("dark-row1").characters = "later";
  const diverged = sync(a, await capture(), base, { completed: updated.verified }, other);
  assert.ok(diverged.conflicts.some((c) => c.reason.includes("checkpoint")));
  await assert.rejects(app.run(inverse, "DemoKey"), /changed since preview/);
  n("dark-row1").characters = "Second";
  const undo = await app.run(inverse, "DemoKey");
  assert.equal(undo.verified.length, 3);
  assert.equal(n("light-row0").characters, "Row 0");
  assert.equal(node(await capture(), "light-bg").fill, "#4A45AB");
});
test("I05 I12 image patches include exactly changed bytes, preserve crop, support replay and guard unavailable rollback data", async () => {
  const base = fixture(),
    app = sandbox();
  const r = await app.run((await buildPackage(base)).package, "DemoKey");
  const b = (await app.send({ type: "capture", scope: "file", images: true })).result;
  for (const [id, v] of Object.entries(b.assets)) b.assets[id] = media(Buffer.from(v.data, "base64"));
  const a = structuredClone(base);
  a.assets.changed = media(imageBytes(17));
  node(a, "light-pic").asset = "changed";
  const decision = sync(a, b, base, { fields: ["asset"] }, b);
  assert.equal(decision.changes.length, 1);
  const patch = updatePackage(decision, a, b);
  assert.deepEqual(Object.keys(patch.document.assets), ["changed"]);
  const n = app.byId.get(r.mapping["light-pic"]),
    original = n.fills[0].imageHash;
  const x = await app.run(patch, "DemoKey");
  assert.equal(x.verified.length, 1);
  assert.notEqual(n.fills[0].imageHash, original);
  assert.equal(n.fills[0].imageTransform[0][2], 0.2);
  assert.equal((await app.run(patch, "DemoKey")).unchanged, 1);
  assert.equal((await app.run(updatePackage(decision, a, b, true), "DemoKey")).verified.length, 1);
  assert.equal(n.fills[0].imageHash, original);
  delete b.assets[original].data;
  assert.equal(sync(a, b, base, { fields: ["asset"] }, b).irreversible, 1);
});
test("I04 I05 I10 descendants of changed component definitions flag dependent instances and reject stale input versions", () => {
  const { a, b, plan } = starting();
  node(a, "label-off").text = "Default";
  const first = plan();
  assert.equal(first.changes.length, 1);
  assert.ok(first.dependentInstances.includes(node(b, "light-toggle").id));
  assert.ok(first.dependentInstances.includes(node(b, "dark-toggle").id));
  b.version = "newer";
  assert.notEqual(plan().batch, first.batch);
  assert.ok(indexDoc(b).by.has(first.changes[0].target));
});

test("position patches on group children translate to the frame and can be replayed or reversed", async () => {
  const base = fixture(), app = sandbox();
  const r = await app.run((await buildPackage(base)).package, "DemoKey");
  const snapshot = (await app.send({ type: "capture", scope: "page" })).result;
  const source = structuredClone(base);
  node(source, "grid-item2").x = 96;
  const plan = sync(source, snapshot, base, {}, snapshot);
  const update = updatePackage(plan, source, snapshot);
  const undo = updatePackage(plan, source, snapshot, true);
  const target = app.byId.get(r.mapping["grid-item2"]);
  assert.equal(target.x, 120);
  assert.equal((await app.run(update, "DemoKey")).verified.length, 1);
  assert.deepEqual([target.x, target.y], [116, 80]);
  assert.equal((await app.run(update, "DemoKey")).unchanged, 1);
  assert.equal((await app.run(undo, "DemoKey")).verified.length, 1);
  assert.deepEqual([target.x, target.y], [120, 80]);
});
