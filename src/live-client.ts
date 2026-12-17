import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { XDLiveCommandOperation, XDLiveOperation, XDLiveQuery } from "./live.js";

type Options = { port?: number; token?: string };
type Status = {
  bridge: string; figmaImport?: boolean; connected: boolean; lastSeen: string | null; protocol?: number;
  document: { guid?: string; name?: string } | null;
  layers?: unknown[]; pending?: number; snapshotCount?: number; truncated?: boolean;
};
type Command = { id: string; status: string; operation?: XDLiveCommandOperation; result?: unknown; documentGuid?: string };

function refused(error: unknown) {
  return error instanceof Error && (error.cause as NodeJS.ErrnoException | undefined)?.code === "ECONNREFUSED";
}

export function createXDLiveClient(options: Options = {}) {
  const port = options.port ?? Number(process.env.XD_MCP_BRIDGE_PORT ?? 18743);
  const token = options.token ?? process.env.XD_MCP_BRIDGE_TOKEN ?? "xd-mcp-local-bridge-v1";
  const base = "http://127.0.0.1:" + port;
  let starting: Promise<Status> | undefined;

  async function request<T>(path: string, body?: unknown, timeout = 2500): Promise<T> {
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("XD_MCP_BRIDGE_PORT must be an integer from 1 to 65535.");
    if (!token.trim()) throw new Error("XD bridge token cannot be empty.");
    const response = await fetch(base + path, {
      method: body === undefined ? "GET" : "POST", redirect: "error",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeout)
    });
    if (!response.ok) {
      if (response.status === 401) throw new Error("XD bridge 401: check the bridge token in the client, running host and XD panel.");
      const data = await response.json().catch(() => null) as { error?: unknown } | null;
      const reason = typeof data?.error === "string" ? data.error.slice(0, 500) : "Check the bridge port and version.";
      throw new Error("XD bridge " + response.status + ": " + reason);
    }
    return await response.json() as T;
  }

  async function probe(summary: boolean): Promise<Status> {
    const status = await request<Status>("/v1/bridge/status" + (summary ? "?summary=1" : ""));
    if (status?.bridge !== "adobe-xd-mcp-v1") throw new Error("Unexpected service on XD bridge port " + port + ".");
    return status;
  }

  async function launch(): Promise<Status> {
    const child = spawn(process.execPath, [fileURLToPath(new URL("./live-host.js", import.meta.url))], {
      detached: true, windowsHide: true, stdio: "ignore",
      env: { ...process.env, XD_MCP_BRIDGE_PORT: String(port), XD_MCP_BRIDGE_TOKEN: token }
    });
    let spawnError: Error | undefined;
    child.once("error", error => { spawnError = error; });
    child.unref();
    for (let i = 0; i < 40; i++) {
      await new Promise(resolve => setTimeout(resolve, 100));
      if (spawnError) throw spawnError;
      try { return await probe(false); }
      catch (error) { if (!refused(error)) throw error; }
    }
    throw new Error("Could not start the shared XD bridge. Check dist/live-host.js and port " + port + ".");
  }

  async function getStatus(summary = false): Promise<Status> {
    try { return await probe(summary); }
    catch (error) {
      // Only a refused connection indicates a missing listener. Never retry an edit POST.
      if (!refused(error)) throw error;
      starting ??= launch().finally(() => { starting = undefined; });
      return starting;
    }
  }

  const expected = (guid?: string) => guid ? "?documentGuid=" + encodeURIComponent(guid) : "";
  return {
    async start() { await getStatus(true); },
    getStatus,
    async read(query: XDLiveQuery, guid?: string) {
      return request<Record<string, unknown>>("/v1/bridge/read" + expected(guid), query, 12000);
    },
    async enqueue(operation: XDLiveCommandOperation, guid?: string) {
      return request<Command>("/v1/bridge/enqueue" + expected(guid), operation);
    },
    async enqueueBatch(operations: XDLiveOperation[], guid?: string) {
      return request<Command>("/v1/bridge/enqueue" + expected(guid), { type: "batch", operations });
    },
    async getCommandStatus(id: string) {
      return request<Command | null>("/v1/bridge/command?id=" + encodeURIComponent(id));
    }
  };
}
