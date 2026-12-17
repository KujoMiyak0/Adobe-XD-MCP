import { timingSafeEqual } from "node:crypto";
import { object, array, string } from "../xd.js";
import { digest, fingerprint, MAX_ASSETS, MAX_JSON, media, safeJSON, writeNew } from "./files.js";
import { feedback, parseVariables, restSnapshot } from "./from-figma.js";
import { coded } from "./model.js";

export function figmaRef(input: string) {
  let key = input.trim(),
    node: string | undefined;
  if (/^https:/i.test(key)) {
    const url = new URL(key);
    const match = /^\/(?:design|file|proto|board)\/([a-z0-9_-]+)(?:\/|$)/i.exec(url.pathname);
    if (
      !["figma.com", "www.figma.com"].includes(url.hostname) ||
      url.username ||
      url.password ||
      url.port ||
      !match
    )
      throw Error("Use an https://www.figma.com/design/... link.");
    key = match[1];
    node = url.searchParams.get("node-id")?.replace(/(\d+)-(\d+)/g, "$1:$2");
  }
  if (!/^[a-zA-Z0-9_-]{3,160}$/.test(key)) throw Error("Invalid Figma file key.");
  if (node) assertNode(node);
  return { key, node };
}
export function assertNode(id: string) {
  if (!/^(?:I?\d+:\d+)(?:;I?\d+:\d+)*$/.test(id)) throw Error("Use a Figma node ID such as 1:2.");
}
export const figmaLink = (key: string, id: string) =>
  "https://www.figma.com/design/" +
  encodeURIComponent(key) +
  "/?node-id=" +
  encodeURIComponent(id.replace(/:/g, "-"));
export type RemoteOpts = {
  ref: string;
  ids?: string[];
  version?: string;
  depth?: number;
  images?: boolean;
  includeComments?: boolean;
  includeVariables?: boolean;
};
export async function responseBytes(res: Response, max: number) {
  if (!res.ok) {
    const hint: Record<number, string> = {
      401: "Check Figma credentials.",
      403: "Access denied. Check scopes, file permission and plan.",
      404: "File or node not found.",
      429: "Rate limited. Retry later.",
    };
    throw Error(
      "Figma HTTP " + res.status + ". " + (hint[res.status] ?? "Check the request. No automatic retry was made.")
    );
  }
  if ((Number(res.headers.get("content-length")) || 0) > max || !res.body)
    throw Error("Missing or oversized response.");
  const chunks: Uint8Array[] = [];
  let used = 0;
  const reader = res.body.getReader();
  try {
    while (true) {
      const b = await reader.read();
      if (b.done) break;
      if ((used += b.value.byteLength) > max) {
        await reader.cancel();
        throw Error("Figma response too large. Select fewer frames.");
      }
      chunks.push(b.value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}
export function restClient(send: typeof fetch = globalThis.fetch, env: NodeJS.ProcessEnv = process.env) {
  const auth = () => {
    const token = env.FIGMA_TOKEN ?? env.FIGMA_ACCESS_TOKEN;
    if (!token && !env.FIGMA_OAUTH_TOKEN)
      throw Error(
        "No Figma credentials. Use a local plugin snapshot or configure FIGMA_TOKEN in the MCP process environment. Never paste tokens into a tool argument."
      );
    return new Headers(
      env.FIGMA_OAUTH_TOKEN ? { Authorization: "Bearer " + env.FIGMA_OAUTH_TOKEN } : { "X-Figma-Token": token! }
    );
  };
  async function request(route: string, params: Record<string, string | number | undefined> = {}, data?: unknown) {
    const url = new URL("https://api.figma.com/v1/" + route);
    for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, String(v));
    const headers = auth();
    if (data) headers.set("Content-Type", "application/json");
    const res = await send(url, {
      method: data ? "POST" : "GET",
      headers,
      body: data ? JSON.stringify(data) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });
    return object(safeJSON((await responseBytes(res, MAX_JSON)).toString("utf8"))) ?? {};
  }
  async function download(src: unknown) {
    if (typeof src !== "string") throw Error("Figma did not provide an image URL.");
    const u = new URL(src);
    // Signed media URLs never receive API credentials.
    if (
      u.protocol !== "https:" ||
      u.username ||
      u.password ||
      u.port ||
      !/(^|\.)figma(?:usercontent)?\.com$|^(?:figma[a-z0-9.-]*\.)?s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/i.test(
        u.hostname
      )
    )
      throw Error("Unexpected Figma asset host. Export this image manually.");
    const res = await send(u, { redirect: "error", signal: AbortSignal.timeout(25000) });
    const bytes = await responseBytes(res, 24 * 1024 * 1024);
    media(bytes, false);
    return bytes;
  }
  async function comments(ref: string) {
    return feedback(await request("files/" + figmaRef(ref).key + "/comments"));
  }
  async function variables(ref: string) {
    return parseVariables(await request("files/" + figmaRef(ref).key + "/variables/local"));
  }
  async function snapshot(opts: RemoteOpts) {
    const { key, node } = figmaRef(opts.ref),
      ids = opts.ids?.length ? opts.ids : node ? [node] : [];
    ids.forEach(assertNode);
    const raw = await request("files/" + key + (ids.length ? "/nodes" : ""), {
      ids: ids.join(",") || undefined,
      version: opts.version,
      depth: opts.depth,
      geometry: "paths",
      plugin_data: "shared",
    });
    const doc = restSnapshot(raw, key);
    if (opts.depth || ids.length) doc.partial = true;
    if (ids.length)
      for (const id of ids) if (!object(raw.nodes)?.[id]) doc.warnings.push("Requested node not returned: " + id);
    if (opts.includeComments)
      try {
        doc.comments = await comments(key);
      } catch (e) {
        doc.warnings.push("Comments not retrieved: " + coded(e));
      }
    if (opts.includeVariables)
      try {
        doc.variables = await variables(key);
      } catch (e) {
        doc.warnings.push("Variable references retained; values not retrieved: " + coded(e));
      }
    if (opts.images) {
      const refs = new Set<string>(doc.nodes.flatMap((n) => (n.asset ? [n.asset] : [])));
      if (refs.size) {
        let urls: Record<string, unknown> = {};
        try {
          urls = object(object((await request("files/" + key + "/images")).meta)?.images) ?? {};
        } catch (e) {
          doc.warnings.push("Image references retained; downloads unavailable: " + coded(e));
          return doc;
        }
        let used = 0;
        for (const asset of refs) {
          if (used >= MAX_ASSETS) throw Error("Too many images. Narrow the frame selection.");
          try {
            const data = await download(urls[asset]);
            used += data.length;
            if (used > MAX_ASSETS) throw Error("80 MiB total image budget exceeded");
            doc.assets[asset] = media(data);
          } catch (e) {
            doc.warnings.push("Missing image " + asset + ": " + coded(e));
          }
        }
      }
    }
    return doc;
  }
  async function render(ref: string, output: string, scale = 1, nodeId?: string, version?: string) {
    const { key, node } = figmaRef(ref),
      id = nodeId ?? node;
    if (!id) throw Error("Specify one frame ID to render.");
    assertNode(id);
    const imgs = object((await request("images/" + key, { ids: id, scale, format: "png", version })).images);
    const bytes = await download(imgs?.[id]);
    if (media(bytes, false).mime !== "image/png") throw Error("Expected PNG.");
    const png = media(bytes, false);
    return {
      key,
      id,
      version,
      scale,
      width: png.width,
      height: png.height,
      format: "PNG",
      background: "Figma frame",
      crop: "Figma export bounds",
      ...(await writeNew(output, bytes, ".png")),
    };
  }
  async function versions(ref: string, limit = 50, before?: string) {
    const r = await request("files/" + figmaRef(ref).key + "/versions", { page_size: limit, before });
    const versions = array(r.versions).map((v) => {
      const t = object(v) ?? {};
      return { id: t.id, label: t.label, created: t.created_at, description: t.description };
    });
    return { versions, more: !!object(r.pagination)?.next };
  }
  async function post(ref: string, nodeId: string, message: string, confirm?: string) {
    const { key } = figmaRef(ref);
    assertNode(nodeId);
    if (!message.trim() || message.length > 4000) throw Error("Empty or oversized comment.");
    const payload = { message, client_meta: { node_id: nodeId, node_offset: { x: 0, y: 0 } } };
    const hash = fingerprint({ key, payload });
    if (!confirm) return { status: "preview", file: key, payload, confirmation: hash };
    if (confirm !== hash) throw Error("The message or target changed. Preview again before publishing.");
    const existing = (await comments(key)).find((c) => c.node === nodeId && c.message === message);
    if (existing) return { status: "duplicate", id: existing.id };
    const result = await request("files/" + key + "/comments", {}, payload);
    return { status: "published", id: result.id };
  }
  return { snapshot, versions, variables, comments, render, post };
}
export function inbox(value: unknown, secret = process.env.FIGMA_WEBHOOK_PASSCODE) {
  const batches = new Map<
    string,
    { key: string; events: string[]; last: string; count: number; verified: boolean }
  >();
  const seen = new Set<string>();
  let duplicate = 0,
    ignored = 0;
  for (const raw of Array.isArray(value) ? value : [value]) {
    const event = object(raw) ?? {};
    if (secret && !timingSafeEqual(Buffer.from(digest(secret)), Buffer.from(digest(string(event.passcode)))))
      throw Error("Webhook passcode mismatch.");
    const kind = string(event.event_type),
      time = string(event.timestamp),
      key = string(event.file_key);
    if (
      !["FILE_UPDATE", "FILE_VERSION_UPDATE", "FILE_COMMENT", "LIBRARY_PUBLISH", "FILE_DELETE"].includes(kind) ||
      !key ||
      !Number.isFinite(Date.parse(time))
    ) {
      ignored++;
      continue;
    }
    figmaRef(key);
    const id = fingerprint([kind, key, time, event.version_id, event.comment_id]);
    if (seen.has(id)) {
      duplicate++;
      continue;
    }
    seen.add(id);
    const slot = batches.get(key) ?? { key, events: [] as string[], last: time, count: 0, verified: !!secret };
    if (!slot.events.includes(kind)) slot.events.push(kind);
    if (Date.parse(time) > Date.parse(slot.last)) slot.last = time;
    slot.count++;
    batches.set(key, slot);
  }
  return { pending: [...batches.values()], duplicate, ignored, automaticWrites: false };
}
