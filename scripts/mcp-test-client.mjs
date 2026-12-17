import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

export async function connectMCP(t, port, token, env = {}) {
  const file = fileURLToPath(new URL("../dist/index.js", import.meta.url));
  const child = spawn(process.execPath, [file], {
    windowsHide: true, env: { ...process.env, ...env, XD_MCP_BRIDGE_PORT: String(port), XD_MCP_BRIDGE_TOKEN: token },
    stdio: ["pipe", "pipe", "pipe"]
  });
  let id = 0;
  const pending = new Map();
  const reader = createInterface({ input: child.stdout });
  reader.on("line", line => {
    if (!line.trim()) return;
    const message = JSON.parse(line);
    const job = pending.get(message.id);
    if (job) {
      pending.delete(message.id);
      clearTimeout(job.timeout);
      if (message.error) job.reject(new Error(message.error.message));
      else job.resolve(message.result);
    }
  });
  child.on("exit", () => {
    for (const job of pending.values()) { clearTimeout(job.timeout); job.reject(new Error("MCP child exited early")); }
    pending.clear();
  });
  t.after(async () => {
    reader.close();
    if (child.exitCode !== null || child.signalCode) return;
    const closed = once(child, "exit");
    child.stdin.end();
    const timeout = setTimeout(() => child.kill(), 1500);
    try { await closed; } finally { clearTimeout(timeout); }
  });
  function rpc(method, params = {}) {
    const message = { jsonrpc: "2.0", id: ++id, method, params };
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        pending.delete(message.id);
        reject(new Error("Timeout calling " + (params.name || method)));
      }, 15000);
      pending.set(message.id, { resolve, reject, timeout });
      child.stdin.write(JSON.stringify(message) + "\n");
    });
  }
  await rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "xd-integration-test", version: "1" } });
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  return { rpc, call: (name, args = {}) => rpc("tools/call", { name, arguments: args }) };
}
