import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual, randomUUID } from "node:crypto";
import { commandSchema, readSchema, type XDLiveCommandOperation, type XDLiveOperation, type XDLiveQuery } from "./live-schema.js";

export type { XDLiveCommandOperation, XDLiveOperation, XDLiveQuery } from "./live-schema.js";
type BridgeOptions = { port?: number; token?: string };
type Command = {
  id: string; status: "queued" | "delivered" | "completed" | "failed" | "dismissed";
  operation: XDLiveCommandOperation; result?: unknown; documentGuid?: string;
};
type ReadJob = {
  id: string; documentGuid: string; query: XDLiveQuery; sent: boolean;
  finish: (result?: unknown, error?: string) => void;
};
type PanelState = {
  protocol?: number; document?: { guid?: string; name?: string };
  layers?: unknown[]; truncated?: boolean;
};

const MAX_BODY_BYTES = 1024 * 1024;

function sendJson(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(value));
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw new Error("Request body is too large.");
    chunks.push(buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export function createXDLiveBridge(options: BridgeOptions = {}) {
  const token = options.token ?? process.env.XD_MCP_BRIDGE_TOKEN ?? "xd-mcp-local-bridge-v1";
  if (!token.trim()) throw new Error("XD bridge token cannot be empty.");
  const history = new Map<string, Command>();
  const reads = new Map<string, ReadJob>();
  let state: PanelState | undefined;
  let lastSeen: number | undefined;
  let serverPort = options.port ?? Number(process.env.XD_MCP_BRIDGE_PORT ?? 18743);

  function authorized(request: IncomingMessage): boolean {
    const supplied = request.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1] ?? "";
    const left = Buffer.from(supplied);
    const right = Buffer.from(token);
    return left.length === right.length && timingSafeEqual(left, right);
  }

  const connected = () => lastSeen !== undefined && Date.now() - lastSeen < 5000;
  const active = (command: Command) => command.status === "queued" || command.status === "delivered";
  function pendingCount() {
    let count = 0;
    for (const command of history.values()) if (active(command)) count++;
    return count;
  }

  function checkDocument(expected?: string) {
    const guid = state?.document?.guid || undefined;
    if (!connected()) throw new Error("XD panel is offline. Open the XD MCP Bridge panel and refresh the document.");
    if (expected && expected !== guid) throw new Error("XD document changed. Refresh the document and submit again.");
    if (state?.protocol === 2 && !guid) throw new Error("No active XD document. Open a design in XD.");
    return guid;
  }

  function setState(body: PanelState) {
    const guid = body.document?.guid;
    if (guid !== undefined && typeof guid !== "string") throw new Error("Invalid XD document GUID.");
    if (body.layers !== undefined && !Array.isArray(body.layers)) throw new Error("State layers must be an array.");
    for (const command of history.values()) {
      if (command.status === "queued" && command.documentGuid && command.documentGuid !== guid) {
        command.status = "dismissed";
        command.result = { reason: "Active XD document changed before delivery." };
      }
    }
    for (const job of reads.values()) {
      if (job.documentGuid !== guid) job.finish(undefined, "XD document changed while reading.");
    }
    state = body;
    lastSeen = Date.now();
  }

  function queueRead(query: XDLiveQuery, expected: string | undefined, response: ServerResponse) {
    const documentGuid = checkDocument(expected);
    if (state?.protocol !== 2 || !documentGuid) throw new Error("Update and reload the XD MCP Bridge panel for live queries.");
    if (reads.size >= 16) throw new Error("Too many pending XD reads. Retry when the panel is responsive.");
    const id = randomUUID();
    const timer = setTimeout(() => finish(undefined, "XD read timed out. Keep the bridge panel open and retry."), 10000);
    function finish(result?: unknown, error?: string) {
      if (!reads.delete(id)) return;
      clearTimeout(timer);
      if (!response.destroyed) sendJson(response, error ? 409 : 200, error ? { error } : result);
    }
    response.once("close", () => { clearTimeout(timer); reads.delete(id); });
    reads.set(id, { id, documentGuid, query, sent: false, finish });
  }

  const server = createServer(async (request, response) => {
    // The XD panel and MCP client are local native clients. Do not grant arbitrary web origins access.
    if (request.headers.origin && /^https?:\/\//i.test(request.headers.origin)) {
      sendJson(response, 403, { error: "Browser origins are not supported by this local XD bridge." });
      return;
    }
    if (request.method === "OPTIONS") {
      response.writeHead(204, { "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "authorization, content-type" });
      response.end();
      return;
    }
    if (!authorized(request)) {
      sendJson(response, 401, { error: "Unauthorized XD bridge client." });
      return;
    }
    try {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const expected = url.searchParams.get("documentGuid") || undefined;
      const route = request.method + " " + url.pathname;
      if (route === "GET /v1/bridge/status") {
        const { layers, ...summary } = api.getStatus();
        sendJson(response, 200, { bridge: "adobe-xd-mcp-v1", figmaImport: true, ...summary, ...(url.searchParams.has("summary") ? {} : { layers }) });
        return;
      }
      if (route === "POST /v1/bridge/enqueue") {
        const operation = commandSchema.safeParse(await readJson(request));
        if (!operation.success) throw new Error("Invalid XD command. Check the operation type, required fields and batch limits.");
        sendJson(response, 200, api.enqueue(operation.data, expected));
        return;
      }
      if (route === "GET /v1/bridge/command") {
        sendJson(response, 200, api.getCommandStatus(url.searchParams.get("id") ?? "") ?? null);
        return;
      }
      if (route === "POST /v1/bridge/read") {
        const query = readSchema.safeParse(await readJson(request));
        if (!query.success) throw new Error("Invalid XD read query. Check the query type, offset and limit.");
        queueRead(query.data, expected, response);
        return;
      }
      if (route === "POST /v1/state") {
        const body = await readJson(request);
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("State payload must be a JSON object.");
        setState(body);
      } else if (route === "GET /v1/poll") {
        const modern = url.searchParams.get("protocol") === "2";
        if (modern && (expected ?? "") !== (state?.document?.guid ?? "")) throw new Error("Stale XD document poll.");
        lastSeen = Date.now();
        const command = url.searchParams.get("busy") === "1" ? undefined :
          [...history.values()].find(item => item.status === "queued" && (!item.documentGuid || item.documentGuid === state?.document?.guid));
        if (command) command.status = "delivered";
        const job = modern ? [...reads.values()].find(item => !item.sent && item.documentGuid === expected) : undefined;
        if (job) job.sent = true;
        sendJson(response, 200, {
          ...(modern ? { read: job ? { id: job.id, query: job.query, documentGuid: job.documentGuid } : null } : { state }),
          command: command ? { id: command.id, operation: command.operation, ...(modern ? { documentGuid: command.documentGuid } : {}) } : null
        });
        return;
      } else if (route === "POST /v1/read-result") {
        const body = await readJson(request) as { id?: string; documentGuid?: string; result?: unknown; error?: string };
        const job = body && body.id && reads.get(body.id);
        if (!job || !job.sent) throw new Error("Unknown or expired read request.");
        if (job.documentGuid !== body.documentGuid) job.finish(undefined, "XD document changed while reading.");
        else if (body.error) job.finish(undefined, String(body.error));
        else if (!body.result || typeof body.result !== "object") job.finish(undefined, "Invalid XD read result.");
        else job.finish(body.result);
      } else if (route === "POST /v1/complete") {
        const body = await readJson(request) as { id?: unknown; result?: unknown; error?: unknown; dismissed?: boolean };
        if (typeof body?.id !== "string") throw new Error("Command id is required.");
        const command = history.get(body.id);
        if (!command || command.status === "queued") throw new Error("Command was not found or is not delivered.");
        // A lost HTTP response may lead to a second receipt. Never overwrite a terminal result.
        if (command.status === "delivered") {
          command.status = body.dismissed ? "dismissed" : body.error ? "failed" : "completed";
          command.result = body.error ? { error: String(body.error) } : body.result;
        }
      } else {
        sendJson(response, 404, { error: "Unknown XD bridge endpoint." });
        return;
      }
      response.writeHead(204, { "cache-control": "no-store" });
      response.end();
    } catch (error) {
      sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) });
    }
  });

  const api = {
    get port() { return serverPort; },
    async start(): Promise<void> {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(serverPort, "127.0.0.1", () => {
          server.removeListener("error", reject);
          const address = server.address();
          if (address && typeof address === "object") serverPort = address.port;
          resolve();
        });
      });
    },
    async close(): Promise<void> {
      for (const job of reads.values()) job.finish(undefined, "XD bridge stopped.");
      if (!server.listening) return;
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    },
    getStatus() {
      const layers = state?.layers ?? [];
      return {
        connected: connected(), lastSeen: lastSeen ? new Date(lastSeen).toISOString() : null,
        document: state?.document ?? null, protocol: state?.protocol ?? 1,
        pending: pendingCount(), snapshotCount: layers.length, truncated: state?.truncated ?? layers.length >= 500, layers
      };
    },
    enqueue(operation: XDLiveCommandOperation, expected?: string) {
      const documentGuid = checkDocument(expected);
      if (pendingCount() >= 50) throw new Error("XD command queue is full. Open the XD panel and apply or dismiss pending changes.");
      const command: Command = { id: randomUUID(), status: "queued", operation, documentGuid };
      history.set(command.id, command);
      if (history.size > 100) {
        for (const [id, old] of history) {
          if (!active(old)) { history.delete(id); break; }
        }
      }
      return { id: command.id, status: command.status, operation: command.operation, documentGuid };
    },
    enqueueBatch(operations: XDLiveOperation[], expected?: string) {
      if (operations.length < 1 || operations.length > 100) throw new Error("A batch must contain between 1 and 100 operations.");
      return this.enqueue({ type: "batch", operations }, expected);
    },
    getCommandStatus(id: string) {
      const command = history.get(id);
      return command ? { id: command.id, status: command.status, result: command.result } : undefined;
    }
  };
  return api;
}
