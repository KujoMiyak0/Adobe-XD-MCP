import path from "node:path";
import { constants } from "node:fs";
import { open, realpath, unlink, link, copyFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import type { Asset } from "./model.js";
import { validId } from "./model.js";

export const MAX_JSON = 200 * 1024 * 1024,
  MAX_ASSETS = 80 * 1024 * 1024;
export function digest(value: string | Uint8Array) {
  return createHash("sha256").update(value).digest("hex");
}
export function fingerprint(value: unknown) {
  return digest(JSON.stringify(value));
}
export function safeJSON(raw: string) {
  return JSON.parse(raw, (key, value: unknown) => {
    if (["__proto__", "constructor", "prototype"].includes(key)) throw Error("Unsafe object key in JSON.");
    return value;
  }) as unknown;
}
export async function rooted(input: string, extensions: string[], output = false) {
  if (
    !path.isAbsolute(input) ||
    !input.trim() ||
    input.includes("\0") ||
    /^(?:\\\\|\/\/)/.test(input) ||
    input.replace(/^[a-z]:[\\/]/i, "").includes(":")
  )
    throw Error("Provide a local, absolute file path.");
  const requested = path.resolve(input);
  const actual = output
    ? path.join(await realpath(path.dirname(requested)), path.basename(requested))
    : await realpath(requested);
  if (!extensions.includes(path.extname(actual).toLowerCase()))
    throw Error("Expected " + extensions.join(" or ") + " file.");
  const configured = (process.env.XD_MCP_ALLOWED_ROOTS ?? "")
    .split(path.delimiter)
    .map((x) => x.trim())
    .filter(Boolean);
  let ok = false;
  for (const root of configured.length ? configured : [process.cwd()]) {
    const rel = path.relative(await realpath(path.resolve(root)), actual);
    if (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep)) {
      ok = true;
      break;
    }
  }
  if (!ok) throw Error("Path outside XD_MCP_ALLOWED_ROOTS. Use a local folder in the existing allowlist.");
  return actual;
}
export async function readBytes(input: string, extensions: string[], max = MAX_JSON) {
  const file = await rooted(input, extensions);
  const handle = await open(file, "r");
  try {
    const s = await handle.stat();
    if (!s.isFile() || s.size > max) throw Error("File is too large or not a regular file.");
    const bytes = await handle.readFile();
    if (bytes.length > max) throw Error("File size changed while reading.");
    return bytes;
  } finally {
    await handle.close();
  }
}
export async function readJSON(input: string) {
  return safeJSON((await readBytes(input, [".json"])).toString("utf8").replace(/^\uFEFF/, ""));
}
// Write to a new name only. A second invocation cannot replace an existing file or follow a destination symlink.
export async function writeNew(input: string, content: string | Buffer, extension = ".json") {
  const file = await rooted(input, [extension], true);
  const temp = path.join(path.dirname(file), ".xd-mcp-" + randomUUID() + ".tmp");
  const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content);
  if (bytes.length > MAX_JSON) throw Error("Output exceeds 200 MiB. Select fewer boards or split the batch.");
  const handle = await open(temp, "wx", 0o600);
  try {
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await link(temp, file);
    } catch (e) {
      if (["ENOTSUP", "EPERM", "ENOSYS", "EOPNOTSUPP"].includes((e as NodeJS.ErrnoException).code ?? ""))
        await copyFile(temp, file, constants.COPYFILE_EXCL);
      else if ((e as NodeJS.ErrnoException).code === "EEXIST")
        throw Error("Output already exists. Pick a new file name.");
      else throw e;
    }
  } finally {
    await unlink(temp);
  }
  return { path: file, bytes: bytes.length, sha256: digest(bytes) };
}
export const saveJSON = (output: string, value: unknown) => writeNew(output, JSON.stringify(value) + "\n");
export function media(bytes: Buffer, inline = true): Asset {
  if (bytes.length > 24 * 1024 * 1024) throw Error("Single image exceeds 24 MiB.");
  let mime: string, width: number | undefined, height: number | undefined;
  if (bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" && bytes.length >= 24) {
    mime = "image/png";
    width = bytes.readUInt32BE(16);
    height = bytes.readUInt32BE(20);
  } else if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) mime = "image/jpeg";
  else if (bytes.toString("ascii", 0, 3) === "GIF") mime = "image/gif";
  else if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP")
    mime = "image/webp";
  else throw Error("Unsupported image content. Use PNG, JPEG, GIF or WebP.");
  return {
    mime,
    width,
    height,
    bytes: bytes.length,
    digest: digest(bytes),
    data: inline ? bytes.toString("base64") : undefined,
  };
}
export function validateAssets(assets: Record<string, Asset>) {
  let total = 0;
  for (const [key, a] of Object.entries(assets)) {
    if (!validId(key)) throw Error("Unsafe asset key.");
    if (a.data === undefined) continue;
    if (typeof a.data !== "string" || a.data.length > 34 * 1024 * 1024) throw Error("Invalid asset data.");
    const bytes = Buffer.from(a.data, "base64");
    if ((total += bytes.length) > MAX_ASSETS) throw Error("Total image payload exceeds 80 MiB.");
    const check = media(bytes, false);
    if (check.bytes !== a.bytes || (a.digest && a.digest !== check.digest) || a.mime !== check.mime)
      throw Error("Image checksum or format mismatch: " + key);
    a.digest = check.digest;
  }
  return total;
}
export function paginate<T>(items: T[], offset = 0, limit = 50) {
  const slice = items.slice(offset, offset + limit);
  return {
    total: items.length,
    items: slice,
    offset,
    returned: slice.length,
    next: offset + slice.length < items.length ? offset + slice.length : null,
  };
}
