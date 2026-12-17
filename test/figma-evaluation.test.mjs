import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createXDLiveBridge } from "../dist/live.js";
import { folder } from "../scripts/figma-fixture.mjs";
import { connectMCP } from "../scripts/mcp-test-client.mjs";

test("Ten independent reference answers from docs/figma-evaluation.xml are reproduced using stdio calls", async (t) => {
  const file = await folder(t);
  const xml = await fs.readFile(new URL("../docs/figma-evaluation.xml", import.meta.url), "utf8");
  const answers = Array.from(xml.matchAll(/<answer>([^<]+)<\/answer>/g), (m) => m[1]);
  assert.equal(answers.length, 10);
  const token = "isolated-evaluation";
  const bridge = createXDLiveBridge({ port: 0, token });
  await bridge.start();
  t.after(() => bridge.close());
  const dir = file("demo");
  execFileSync(process.execPath, [fileURLToPath(new URL("../scripts/figma-demo.mjs", import.meta.url)), dir], {
    windowsHide: true,
  });
  const client = await connectMCP(t, bridge.port, token, {
    XD_MCP_ALLOWED_ROOTS: dir,
    FIGMA_TOKEN: "",
    FIGMA_OAUTH_TOKEN: "",
    FIGMA_ACCESS_TOKEN: "",
  });
  const base = file("demo/source.json"),
    target = file("demo/target.json");
  const ask = async (name, args) => {
    const out = await client.call("xd_figma_" + name, args);
    assert.ok(!out.isError, name);
    return out.structuredContent;
  };
  const actual = [
    (await ask("inspect", { path: base })).boards,
    (await ask("inspect", { path: base, scope: { excludeHidden: true } })).nodes,
    (await ask("inspect", { path: base, scope: { boards: ["Sheet"] } })).nodes,
    (await ask("design", { path: base, section: "layout" })).items.find((n) => n.id === "light-list").plan.gap,
    (await ask("design", { path: base, section: "pairs" })).pairs,
    (await ask("design", { path: base, section: "instances" })).total,
    (await ask("prototype", { path: base, section: "wires" })).items.filter((n) => n.action === "OVERLAY").length,
    (await ask("compare", { source: base, target })).matched,
    (await ask("return", { path: target, target: base, mode: "text" })).updates,
    (await ask("features", { query: "A10" })).items[0].tool,
  ];
  assert.deepEqual(actual.map(String), answers);
});
