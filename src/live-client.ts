import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { XDLiveCommandOperation, XDLiveOperation } from "./live.js";

type Options = { port?: number; token?: string };
type Status = { bridge: string; connected: boolean; lastSeen: string | null; document: unknown; layers: unknown[] };
type Command = { id: string; status: string; operation?: XDLiveCommandOperation; result?: unknown };

export function createXDLiveClient(options: Options = {}) {
  const port = options.port ?? Number(process.env.XD_MCP_BRIDGE_PORT ?? 18743);
  const token = options.token ?? process.env.XD_MCP_BRIDGE_TOKEN ?? "xd-mcp-local-bridge-v1";
  const base = `http://127.0.0.1:${port}`;
  async function request(path: string, body?: unknown): Promise<any> {
    const response = await fetch(base + path, { method: body === undefined ? "GET" : "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(2000) });
    if (!response.ok) throw new Error(`XD bridge request failed: ${response.status}`);
    return response.json();
  }
  async function getStatus(): Promise<Status> {
    const status = await request("/v1/bridge/status") as Status;
    if (status.bridge !== "adobe-xd-mcp-v1") throw new Error("Unexpected service on XD bridge port.");
    return status;
  }
  return {
    async start() {
      try { await getStatus(); return; } catch { /* Start the shared local bridge if it is absent. */ }
      const child = spawn(process.execPath, [fileURLToPath(new URL("./live-host.js", import.meta.url))], { detached: true, windowsHide: true, stdio: "ignore", env: { ...process.env, XD_MCP_BRIDGE_PORT: String(port), XD_MCP_BRIDGE_TOKEN: token } });
      child.unref();
      for (let i = 0; i < 40; i++) {
        await new Promise(resolve => setTimeout(resolve, 100));
        try { await getStatus(); return; } catch { /* Another instance may still be starting. */ }
      }
      throw new Error("Could not connect to the shared XD bridge. Check whether its port is in use or the bridge token differs.");
    },
    getStatus,
    async enqueue(operation: XDLiveCommandOperation): Promise<Command> { return request("/v1/bridge/enqueue", operation); },
    async enqueueBatch(operations: XDLiveOperation[]): Promise<Command> { return request("/v1/bridge/enqueue", {type:"batch", operations}); },
    async getCommandStatus(id: string): Promise<Command | null> { return request(`/v1/bridge/command?id=${encodeURIComponent(id)}`); }
  };
}
