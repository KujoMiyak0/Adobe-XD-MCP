import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";

export type XDArtboardSummary = {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  elementCount: number;
};

export type XDColor = {
  value: string;
  occurrences: number;
};

export type XDDocumentSummary = {
  name: string;
  artboardCount: number;
  artboards: XDArtboardSummary[];
  colorCount: number;
  colors: XDColor[];
};

export type XDLayerSummary = {
  id: string;
  name: string;
  type: string;
  depth: number;
  x: number;
  y: number;
  width: number;
  height: number;
  text?: string;
  fill?: string;
  stroke?: string;
  childCount: number;
};

type JsonObject = Record<string, unknown>;

const MAX_FILE_BYTES = 250 * 1024 * 1024;
const MAX_ARTWORK_BYTES = 150 * 1024 * 1024;

function object(value: unknown): JsonObject | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as JsonObject
    : undefined;
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function string(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function number(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function colorToHex(value: unknown): string | undefined {
  if (typeof value === "string" && /^#[\da-f]{3,8}$/i.test(value)) {
    return value.toUpperCase();
  }

  const color = object(value);
  if (!color) return undefined;

  if (object(color.value)) return colorToHex(color.value);

  const channels = [color.r, color.g, color.b];
  if (!channels.every(channel => typeof channel === "number" && Number.isFinite(channel))) {
    return undefined;
  }

  const hex = channels.map(channel => {
    const raw = Number(channel);
    const normalized = raw <= 1 ? raw * 255 : raw;
    return Math.max(0, Math.min(255, Math.round(normalized)))
      .toString(16)
      .padStart(2, "0");
  });

  return `#${hex.join("")}`.toUpperCase();
}

function getFillOrStrokeColor(node: JsonObject, key: "fill" | "stroke"): string | undefined {
  const style = object(node.style);
  const paint = object(node[key]) ?? object(style?.[key]);
  return colorToHex(paint?.color ?? paint);
}

function nodeText(node: JsonObject): string | undefined {
  const raw = node.text;
  if (typeof raw === "string") return raw;
  const textObject = object(raw);
  if (!textObject) return undefined;
  if (typeof textObject.rawText === "string") return textObject.rawText;
  if (typeof textObject.value === "string") return textObject.value;
  const runs = array(textObject.runs);
  const joined = runs.map(run => {
    const runObject = object(run);
    return string(runObject?.text);
  }).join("");
  return joined || undefined;
}

function walkNodes(node: JsonObject, visit: (node: JsonObject, depth: number) => void, depth = 0): void {
  visit(node, depth);
  for (const child of array(node.children)) {
    const childObject = object(child);
    if (childObject) walkNodes(childObject, visit, depth + 1);
  }
}

function layerSummary(node: JsonObject, depth: number, index: number): XDLayerSummary {
  const transform = object(node.transform);
  const shape = object(node.shape);
  const summary: XDLayerSummary = {
    id: string(node.id, `layer-${index + 1}`),
    name: string(node.name, string(node.type, `Layer ${index + 1}`)),
    type: string(node.type, "Unknown"),
    depth,
    x: number(transform?.tx, number(shape?.x)),
    y: number(transform?.ty, number(shape?.y)),
    width: number(node.width, number(shape?.width)),
    height: number(node.height, number(shape?.height)),
    childCount: array(node.children).length
  };
  const text = nodeText(node);
  const fill = getFillOrStrokeColor(node, "fill");
  const stroke = getFillOrStrokeColor(node, "stroke");
  if (text !== undefined) summary.text = text;
  if (fill) summary.fill = fill;
  if (stroke) summary.stroke = stroke;
  return summary;
}

function isArtboard(node: JsonObject): boolean {
  return string(node.type).toLowerCase() === "artboard";
}

function countElements(node: JsonObject): number {
  const children = array(node.children);
  return children.reduce<number>((count, child) => {
    const childObject = object(child);
    return count + (childObject ? 1 + countElements(childObject) : 0);
  }, 0);
}

function collectColors(value: unknown, counts = new Map<string, number>()): Map<string, number> {
  if (Array.isArray(value)) {
    for (const child of value) collectColors(child, counts);
    return counts;
  }

  const node = object(value);
  if (!node) return counts;

  for (const key of ["fill", "stroke"] as const) {
    const color = getFillOrStrokeColor(node, key);
    if (color) counts.set(color, (counts.get(color) ?? 0) + 1);
  }

  for (const [key, child] of Object.entries(node)) {
    if (key !== "fill" && key !== "stroke") collectColors(child, counts);
  }

  return counts;
}

function artboardSummary(node: JsonObject, index: number): XDArtboardSummary {
  const transform = object(node.transform);
  return {
    id: string(node.id, `artboard-${index + 1}`),
    name: string(node.name, `Artboard ${index + 1}`),
    x: number(transform?.tx),
    y: number(transform?.ty),
    width: number(node.width),
    height: number(node.height),
    elementCount: countElements(node)
  };
}

async function resolveAllowedFile(requestedPath: string): Promise<string> {
  if (!requestedPath.trim()) throw new Error("A file path is required.");

  const resolved = await realpath(path.resolve(requestedPath));
  const configuredRoots = (process.env.XD_MCP_ALLOWED_ROOTS ?? "")
    .split(path.delimiter)
    .map(root => root.trim())
    .filter(Boolean);
  const roots = configuredRoots.length > 0 ? configuredRoots : [process.cwd()];
  const realRoots = await Promise.all(roots.map(root => realpath(path.resolve(root))));
  const allowed = realRoots.some(root => {
    const relative = path.relative(root, resolved);
    return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
  });

  if (!allowed) {
    throw new Error(`File is outside the allowed roots. Configure XD_MCP_ALLOWED_ROOTS to include its folder.`);
  }
  if (path.extname(resolved).toLowerCase() !== ".xd") {
    throw new Error("Expected an Adobe XD .xd document.");
  }

  const fileStat = await stat(resolved);
  if (!fileStat.isFile()) throw new Error("The requested path is not a file.");
  if (fileStat.size > MAX_FILE_BYTES) throw new Error("The XD file exceeds the 250 MB safety limit.");

  return resolved;
}

function archiveEntrySize(entry: JSZip.JSZipObject): number {
  return (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;
}

async function readJsonEntry(zip: JSZip, entryName: string): Promise<JsonObject> {
  const entry = zip.file(entryName);
  if (!entry) throw new Error(`The XD archive is missing ${entryName}.`);
  if (archiveEntrySize(entry) > MAX_ARTWORK_BYTES) {
    throw new Error(`The artwork entry ${entryName} exceeds the 150 MB safety limit.`);
  }
  try {
    return object(JSON.parse(await entry.async("string"))) ?? {};
  } catch {
    throw new Error(`Could not decode ${entryName}. The document may be corrupt or use an unsupported format.`);
  }
}

function primaryGraphicsPath(container: JsonObject): string | undefined {
  const graphics = array(container.children).map(object).find(child => child !== undefined && string(child.name).toLowerCase() === "graphics") ?? container;
  const components = array(graphics.components).map(object).filter((component): component is JsonObject => component !== undefined);
  const primary = components.find(component => string(component.rel) === "primary") ?? components[0];
  return string(primary?.path) || undefined;
}

async function loadManifestArtwork(zip: JSZip, manifest: JsonObject): Promise<JsonObject> {
  const artworkManifest = array(manifest.children).map(object)
    .find(child => child !== undefined && string(child.name).toLowerCase() === "artwork");
  if (!artworkManifest) {
    throw new Error("This XD archive has no artwork section in its manifest.");
  }

  const normalizedChildren: JsonObject[] = [];
  for (const child of array(artworkManifest.children).map(object)) {
    if (!child) continue;
    const childName = string(child.name);
    const componentPath = primaryGraphicsPath(child);
    if (!componentPath) continue;
    const entryName = `artwork/${string(child.path, childName)}/graphics/${componentPath}`;
    const graphics = await readJsonEntry(zip, entryName);

    if (childName.toLowerCase() === "pasteboard") {
      normalizedChildren.push({ type: "pasteboard", name: childName, children: array(graphics.children) });
      continue;
    }

    const bounds = object(child["uxdesign#bounds"]);
    if (!bounds) continue;
    const artboardNode = array(graphics.children).map(object)
      .find(node => node !== undefined && isArtboard(node));
    if (!artboardNode) {
      throw new Error(`Could not find the artboard graphics node for "${childName}" in ${entryName}.`);
    }
    const artboardContent = object(artboardNode.artboard);
    normalizedChildren.push({
      ...artboardNode,
      type: "artboard",
      name: childName,
      transform: { tx: number(bounds.x), ty: number(bounds.y) },
      width: number(bounds.width),
      height: number(bounds.height),
      children: array(artboardContent?.children)
    });
  }

  if (!normalizedChildren.some(isArtboard)) {
    throw new Error("No supported artboard graphics were found in this XD archive.");
  }
  return { children: normalizedChildren };
}

async function loadXDContent(requestedPath: string): Promise<{ filePath: string; manifest: JsonObject; artwork: JsonObject }> {
  const filePath = await resolveAllowedFile(requestedPath);
  const zip = await JSZip.loadAsync(await readFile(filePath), {
    checkCRC32: false,
    createFolders: false
  });
  const manifest = await readJsonEntry(zip, "manifest");
  const legacyArtwork = zip.file("artwork.agc");
  const artwork = legacyArtwork
    ? await readJsonEntry(zip, "artwork.agc")
    : await loadManifestArtwork(zip, manifest);
  return { filePath, manifest, artwork };
}

export async function inspectXDFile(requestedPath: string): Promise<XDDocumentSummary> {
  const { filePath, manifest, artwork } = await loadXDContent(requestedPath);

  const artboards = array(artwork.children)
    .map(child => object(child))
    .filter((child): child is JsonObject => child !== undefined && isArtboard(child))
    .map(artboardSummary);
  const colors = [...collectColors(artwork).entries()]
    .map(([value, occurrences]) => ({ value, occurrences }))
    .sort((a, b) => a.value.localeCompare(b.value));

  return {
    name: string(manifest.name, path.basename(filePath, ".xd")),
    artboardCount: artboards.length,
    artboards,
    colorCount: colors.length,
    colors
  };
}

export async function listXDLayerSummaries(
  requestedPath: string,
  artboardName?: string,
  maxDepth = 8,
  maxNodes = 1000
): Promise<{ documentName: string; artboardName?: string; total: number; layers: XDLayerSummary[] }> {
  const { filePath, manifest, artwork } = await loadXDContent(requestedPath);

  const artworkChildren = array(artwork.children);
  const root = object(artworkChildren[0]);
  const artboards = artworkChildren.map(object).filter((child): child is JsonObject => child !== undefined && isArtboard(child));
  const selected = artboardName
    ? artboards.find(artboard => string(artboard.name).toLowerCase() === artboardName.toLowerCase())
    : undefined;
  if (artboardName && !selected) throw new Error(`Artboard "${artboardName}" was not found in this XD document.`);

  const layers: XDLayerSummary[] = [];
  const starts = selected ? [selected] : artboards.length > 0 ? artboards : root ? [root] : [artwork];
  let total = 0;
  for (const start of starts) {
    walkNodes(start, (node, depth) => {
      if (depth > maxDepth) return;
      total += 1;
      if (layers.length < maxNodes) layers.push(layerSummary(node, depth, total - 1));
    });
  }

  return {
    documentName: string(manifest.name, path.basename(filePath, ".xd")),
    ...(selected ? { artboardName: string(selected.name) } : {}),
    total,
    layers
  };
}

export async function extractXDText(requestedPath: string, artboardName?: string): Promise<{
  documentName: string;
  artboardName?: string;
  textCount: number;
  textLayers: Array<Pick<XDLayerSummary, "id" | "name" | "type" | "depth" | "text">>;
}> {
  const result = await listXDLayerSummaries(requestedPath, artboardName, 64, 10000);
  const textLayers = result.layers
    .filter((layer): layer is typeof layer & { text: string } => layer.text !== undefined)
    .map(({ id, name, type, depth, text }) => ({ id, name, type, depth, text }));
  return {
    documentName: result.documentName,
    ...(result.artboardName ? { artboardName: result.artboardName } : {}),
    textCount: textLayers.length,
    textLayers
  };
}
