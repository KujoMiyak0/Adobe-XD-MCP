import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual, randomUUID } from "node:crypto";

export type XDLiveArrangeAction =
  | "alignLeft" | "alignRight" | "alignHorizontalCenter" | "alignTop" | "alignBottom" | "alignVerticalCenter"
  | "distributeHorizontal" | "distributeVertical" | "bringToFront" | "bringForward" | "sendToBack" | "sendBackward";

export type XDLiveOperation =
  | { type: "set_text_style"; targetGuid: string; fontFamily?: string; fontStyle?: string; fontSize?: number; lineSpacing?: number }
  | { type: "set_corner_radius"; targetGuid: string; radius: number }
  | { type: "set_fill_enabled"; targetGuid: string; enabled: boolean }
  | { type: "rename_node"; targetGuid: string; name: string }
  | { type: "group_nodes"; targetGuids: string[]; name?: string }
  | { type: "duplicate_artboard"; targetGuid: string }
  | { type: "set_fill"; targetGuid: string; color: string }
  | { type: "set_text"; targetGuid: string; text: string }
  | { type: "move_node"; targetGuid: string; dx: number; dy: number }
  | { type: "resize_node"; targetGuid: string; width: number; height: number }
  | { type: "set_stroke"; targetGuid: string; color?: string; width?: number; enabled?: boolean }
  | { type: "create_rectangle" | "create_ellipse"; parentGuid?: string; name?: string; x: number; y: number; width: number; height: number; fill?: string; stroke?: string; strokeWidth?: number; radius?: number; fillEnabled?: boolean }
  | { type: "create_text"; parentGuid?: string; name?: string; x: number; y: number; text: string; fontSize: number; color?: string; fontFamily?: string; fontStyle?: string; lineSpacing?: number }
  | { type: "delete_node"; targetGuid: string }
  | { type: "resize_artboard"; targetGuid: string; width: number; height: number }
  | { type: "arrange"; targetGuids: string[]; action: XDLiveArrangeAction };

export type XDLiveCommandOperation = { type: "official_api"; program: { steps: unknown[]; returns?: unknown; returnReference?: boolean }; label: string; context: "edit" | "panel" } | XDLiveOperation | { type: "batch"; operations: XDLiveOperation[] };

type BridgeOptions = { port?: number; token?: string };
type Command = { id: string; status: "queued" | "delivered" | "completed" | "failed" | "dismissed"; operation: XDLiveCommandOperation; result?: unknown; createdAt: string };

const MAX_BODY_BYTES = 1024 * 1024;

function sendJson(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*", "cache-control": "no-store" });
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
  const queue: Command[] = [];
  const history = new Map<string, Command>();
  let state: Record<string, unknown> | undefined;
  let lastSeen: number | undefined;
  let serverPort = options.port ?? Number(process.env.XD_MCP_BRIDGE_PORT ?? 18743);

  function authorized(request: IncomingMessage): boolean {
    const supplied = request.headers.authorization?.replace(/^Bearer\s+/i, "") ?? "";
    const left = Buffer.from(supplied);
    const right = Buffer.from(token);
    return left.length === right.length && timingSafeEqual(left, right);
  }

  const server = createServer(async (request, response) => {
    if (request.method === "OPTIONS") {
      response.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "authorization, content-type" });
      response.end();
      return;
    }
    if (!authorized(request)) {
      sendJson(response, 401, { error: "Unauthorized XD bridge client." });
      return;
    }
    try {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (request.method === "GET" && url.pathname === "/v1/bridge/status") {
        sendJson(response, 200, { bridge: "adobe-xd-mcp-v1", ...api.getStatus() });
        return;
      }
      if (request.method === "POST" && url.pathname === "/v1/bridge/enqueue") {
        const operation = await readJson(request) as XDLiveCommandOperation;
        sendJson(response, 200, api.enqueue(operation));
        return;
      }
      if (request.method === "GET" && url.pathname === "/v1/bridge/command") {
        sendJson(response, 200, api.getCommandStatus(url.searchParams.get("id") ?? "") ?? null);
        return;
      }
      if (request.method === "POST" && url.pathname === "/v1/state") {
        const body = await readJson(request);
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("State payload must be a JSON object.");
        state = body as Record<string, unknown>;
        lastSeen = Date.now();
        response.writeHead(204, { "access-control-allow-origin": "*", "cache-control": "no-store" });
        response.end();
        return;
      }
      if (request.method === "GET" && url.pathname === "/v1/poll") {
        lastSeen = Date.now();
        const command = queue.shift();
        if (command) command.status = "delivered";
        sendJson(response, 200, { state, command: command ? { id: command.id, operation: command.operation } : null });
        return;
      }
      if (request.method === "POST" && url.pathname === "/v1/complete") {
        const body = await readJson(request) as { id?: unknown; result?: unknown; error?: unknown };
        if (typeof body.id !== "string") throw new Error("Command id is required.");
        const command = history.get(body.id);
        if (!command || command.status !== "delivered") throw new Error("Command was not found or is no longer pending.");
        command.status = body.error ? "failed" : "completed";
        if (body.error) command.result = { error: String(body.error) };
        else command.result = body.result;
        response.writeHead(204, { "access-control-allow-origin": "*", "cache-control": "no-store" });
        response.end();
        return;
      }
      sendJson(response, 404, { error: "Unknown XD bridge endpoint." });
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
      if (!server.listening) return;
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    },
    getStatus() {
      return { connected: lastSeen !== undefined && Date.now() - lastSeen < 5000, lastSeen: lastSeen ? new Date(lastSeen).toISOString() : null, document: state?.document ?? null, layers: state?.layers ?? [] };
    },
    enqueue(operation: XDLiveCommandOperation) {
      if (queue.length >= 50) throw new Error("XD command queue is full. Open the XD panel and apply or clear queued changes.");
      const command: Command = { id: randomUUID(), status: "queued", operation, createdAt: new Date().toISOString() };
      queue.push(command);
      history.set(command.id, command);
      while (history.size > 100) history.delete(history.keys().next().value!);
      return { id: command.id, status: command.status, operation: command.operation };
    },
    enqueueBatch(operations: XDLiveOperation[]) {
      if (operations.length < 1 || operations.length > 100) throw new Error("A batch must contain between 1 and 100 operations.");
      return this.enqueue({ type: "batch", operations });
    },
    getCommandStatus(id: string) {
      const command = history.get(id);
      return command ? { id: command.id, status: command.status, result: command.result } : undefined;
    }
  };
  return api;
}
