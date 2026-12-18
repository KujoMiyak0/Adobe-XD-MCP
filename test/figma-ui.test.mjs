import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { sandbox } from "../scripts/figma-sandbox.mjs";
import { fixture } from "../scripts/figma-fixture.mjs";
import { buildPackage } from "../dist/figma/package.js";

const html = fs.readFileSync(new URL("../figma-plugin/ui.html", import.meta.url), "utf8");
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const origin = "https://www.figma.com";

// Exercise both the shipped panel script and the bundled plugin. Only the DOM, delivery
// of window messages and Figma's editor APIs are simulated.
function panel() {
  const app = sandbox();
  const elements = new Map();
  for (const [, attrs, id] of html.matchAll(/<([^>]*?\bid="([^"]+)"[^>]*)>/g)) {
    elements.set(id, {
      value: "",
      hidden: /\bhidden\b/.test(attrs),
      disabled: /\bdisabled\b/.test(attrs),
      setAttribute(k, v) { this[k] = v; },
    });
  }
  const $ = (id) => elements.get(id);
  const outgoing = [];
  const parent = { postMessage: ({ pluginMessage }) => outgoing.push(structuredClone(pluginMessage)) };
  const top = {};
  const timers = new Set();
  const ui = {
    document: { getElementById: $ }, parent, top, Blob,
    setTimeout(fn) { timers.add(fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  };
  function expire() {
    for (const fn of [...timers]) {
      timers.delete(fn);
      fn();
    }
  }
  ui.window = ui;
  vm.runInNewContext(script, ui, { filename: "figma-plugin/ui.html", timeout: 1000 });
  const choose = (text) => {
    $("file").value = "sample.json";
    return $("file").onchange({ target: { files: [{ size: text.length, text: async () => text }] } });
  };
  const next = () => app.send(outgoing.shift());
  const deliver = (pluginMessage, overrides = {}) =>
    ui.onmessage({ data: { pluginMessage }, source: top, origin, isTrusted: true, ...overrides });
  return { $, app, choose, next, deliver, parent, expire, outgoing, ui };
}

test("a top-window Figma preview unlocks Apply, then the receipt unlocks Save without an automatic edit", async () => {
  const { $, app, choose, next, deliver } = panel();
  await choose(JSON.stringify((await buildPackage(fixture())).package));
  const reply = await next();
  assert.equal($("apply").disabled, true);
  for (const invalid of [{ source: {} }, { origin: "https://www.figma.com.example" }, { isTrusted: false }]) {
    deliver(reply, invalid);
    assert.equal($("apply").disabled, true);
    assert.equal($("file").disabled, true);
  }
  deliver(reply);
  assert.equal($("apply").disabled, false, "the desktop preview must not leave the panel busy");
  assert.equal($("file").disabled, false);
  assert.match($("message").textContent, /3 个画框/);
  assert.equal(app.commits, 0);
  $("apply").onclick();
  deliver(await next());
  assert.equal(app.commits, 1);
  assert.equal($("apply").disabled, true);
  assert.equal($("save").hidden, false);
  assert.match($("message").textContent, /失败 0/);
});

test("a direct parent reply still works, and desktop errors or cancellation allow another file", async () => {
  const { $, app, choose, next, deliver, parent } = panel();
  await choose("{");
  deliver(await next(), { source: parent });
  assert.equal($("message").role, "alert");
  assert.equal($("file").disabled, false);
  $("cancel").onclick();
  deliver(await next());
  assert.equal($("file").disabled, false);
  assert.equal($("apply").disabled, true);
  await choose("{}");
  deliver(await next());
  assert.equal($("message").role, "alert");
  assert.equal($("cancel").disabled, false);
  assert.equal(app.commits, 0);
});

test("a lost preview can be retried with the same file, and a late reply cannot authorize a different request", async () => {
  const { $, app, choose, next, deliver, expire } = panel();
  const json = JSON.stringify((await buildPackage(fixture())).package);
  await choose(json);
  const old = await next();
  expire();
  assert.equal($("message").role, "alert");
  assert.equal($("file").disabled, false);
  assert.equal($("file").value, "");
  assert.equal($("apply").disabled, true);
  await choose(json);
  deliver(old);
  assert.equal($("apply").disabled, true, "the stale reply belongs to the previous request");
  deliver(await next());
  expire();
  assert.equal($("apply").disabled, false);
  $("apply").onclick();
  expire();
  assert.equal($("apply").disabled, true);
  assert.equal($("file").disabled, true, "a slow write must not be repeated");
  deliver(await next());
  assert.equal(app.commits, 1);
  assert.equal($("save").hidden, false);
});

test("a rejected package can be selected again after correcting it in place", async () => {
  const { $, choose, next, deliver } = panel();
  await choose("not json");
  deliver(await next());
  assert.equal($("file").value, "");
  assert.equal($("apply").disabled, true);
  await choose(JSON.stringify((await buildPackage(fixture())).package));
  deliver(await next());
  assert.equal($("apply").disabled, false);
});

test("a transport exception releases the file picker without enabling a stale Apply", async () => {
  const { $, app, choose, parent } = panel();
  parent.postMessage = () => { throw Error("send failed"); };
  await choose("{}");
  assert.equal($("message").role, "alert");
  assert.equal($("file").disabled, false);
  assert.equal($("file").value, "");
  assert.equal($("apply").disabled, true);
  assert.equal(app.commits, 0);
});

test("the receipt explains automatic overlay positioning, drag transitions and single-mode plans", async () => {
  const { $, choose, next, deliver } = panel();
  await choose(JSON.stringify((await buildPackage(fixture())).package));
  deliver(await next());
  $("apply").onclick();
  const reply = await next();
  reply.result.warnings.push(
    "sheet · ON_DRAG required SMART_ANIMATE (300 ms). Verify in presentation mode.",
    "Theme modes unavailable. Check mode limits. in addMode: Limited to 1 modes only"
  );
  deliver(reply);
  const msg = $("message").textContent;
  assert.match(msg, /弹层.*12, 16/);
  assert.match(msg, /拖拽.*300/);
  assert.match(msg, /主题.*原始颜色/);
});

test("a stalled file read can time out or be canceled without a late preview replacing the new file", async () => {
  for (const cancel of [false, true]) {
    const { $, choose, next, deliver, expire, outgoing } = panel();
    const slow = Promise.withResolvers();
    const read = $("file").onchange({ target: { files: [{ size: 4, text: () => slow.promise }] } });
    assert.equal($("file").disabled, true);
    assert.equal($("cancel").disabled, false);
    if (cancel) {
      $("cancel").onclick();
      deliver(await next());
      assert.match($("message").textContent, /取消/);
    } else {
      expire();
      assert.match($("message").textContent, /超时/);
    }
    assert.equal($("file").disabled, false);
    await choose(JSON.stringify((await buildPackage(fixture())).package));
    deliver(await next());
    slow.resolve("{");
    await read;
    assert.equal(outgoing.length, 0);
    assert.equal($("apply").disabled, false);
    assert.match($("message").textContent, /3 个画框/);
  }
});

test("a canceled preview ignores stale completion even when cancel is still waiting", async () => {
  const { $, choose, next, deliver } = panel();
  await choose(JSON.stringify((await buildPackage(fixture())).package));
  assert.equal($("cancel").disabled, false);
  const stale = await next();
  $("cancel").onclick();
  deliver(stale);
  assert.equal($("apply").disabled, true);
  deliver(await next());
  assert.equal($("file").disabled, false);
  assert.match($("message").textContent, /取消/);
});

test("a failed receipt download preparation unlocks the panel without offering to repeat a write", async () => {
  const { $, app, choose, next, deliver, ui } = panel();
  await choose(JSON.stringify((await buildPackage(fixture())).package));
  deliver(await next());
  $("apply").onclick();
  ui.Blob = class { constructor() { throw Error("allocation failed"); } };
  deliver(await next());
  assert.equal(app.commits, 1);
  assert.equal($("apply").disabled, true);
  assert.equal($("file").disabled, false);
  assert.equal($("save").hidden, true);
  assert.equal($("message").role, "alert");
  assert.match($("message").textContent, /写入|画布/);
});
