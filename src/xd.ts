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
  viewportHeight?: number;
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
  artboardId?: string;
  artboardName?: string;
  parentId?: string;
  symbolId?: string;
  stateId?: string;
  isMaster?: boolean;
  syncSourceGuid?: string;
  fontFamily?: string;
  fontStyle?: string;
  fontSize?: number;
  styleRunCount?: number;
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

export type JsonObject = Record<string, unknown>;

const MAX_FILE_BYTES = 250 * 1024 * 1024;
const MAX_ARTWORK_BYTES = 150 * 1024 * 1024;

export function object(value: unknown): JsonObject | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as JsonObject
    : undefined;
}

export function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function string(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function number(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function colorToHex(value: unknown, byteRGB = false): string | undefined {
  if (typeof value === "string" && /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(value)) {
    return value.toUpperCase();
  }

  const color = object(value);
  if (!color) return undefined;

  if (object(color.value)) return colorToHex(color.value, color.mode === "RGB");

  const channels = [color.r, color.g, color.b];
  if (!channels.every(channel => typeof channel === "number" && Number.isFinite(channel))) {
    return undefined;
  }

  // A byte-valued RGB triplet may include a channel of exactly 1.
  const scale = !byteRGB && channels.every(c => Number(c) >= 0 && Number(c) <= 1) ? 255 : 1;
  const hex = channels.map(channel => {
    const normalized = Number(channel) * scale;
    return Math.max(0, Math.min(255, Math.round(normalized)))
      .toString(16)
      .padStart(2, "0");
  });

  return `#${hex.join("")}`.toUpperCase();
}

export function getFillOrStrokeColor(node: JsonObject, key: "fill" | "stroke"): string | undefined {
  const style = object(node.style);
  const paint = node[key] ?? style?.[key];
  if (object(paint)?.type === "none") return undefined;
  return colorToHex(object(paint)?.color ?? paint);
}

export function nodeText(node: JsonObject): string | undefined {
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

export function childrenOf(node: JsonObject): unknown[] {
  return array(node.children ?? object(node.group)?.children ?? object(node.artboard)?.children);
}

export function ux(node: JsonObject) {
  return object(object(node.meta)?.ux);
}

export function walkNodes(root: JsonObject, visit: (node: JsonObject, depth: number, parent?: JsonObject) => void, maxDepth = Infinity): void {
  const stack: Array<{ node: JsonObject; depth: number; parent?: JsonObject }> = [{ node: root, depth: 0 }];
  while (stack.length) {
    const { node, depth, parent } = stack.pop()!;
    visit(node, depth, parent);
    if (depth >= maxDepth) continue;
    const children = childrenOf(node);
    for (let i = children.length - 1; i >= 0; i--) {
      const child = object(children[i]);
      if (child) stack.push({ node: child, depth: depth + 1, parent: node });
    }
  }
}

export function layerSummary(node: JsonObject, depth: number, index: number): XDLayerSummary {
  const transform = object(node.transform);
  const shape = object(node.shape);
  const summary: XDLayerSummary = {
    id: string(node.id, string(node.guid, `layer-${index + 1}`)),
    name: string(node.name, string(node.type, `Layer ${index + 1}`)),
    type: string(node.type, "Unknown"),
    depth,
    x: number(transform?.tx, number(shape?.x)),
    y: number(transform?.ty, number(shape?.y)),
    width: number(node.width, number(shape?.width)),
    height: number(node.height, number(shape?.height)),
    childCount: childrenOf(node).length
  };
  const text = nodeText(node);
  const meta = ux(node);
  if (typeof meta?.symbolId === "string") summary.symbolId = meta.symbolId;
  if (typeof meta?.stateId === "string") summary.stateId = meta.stateId;
  if (typeof meta?.isMaster === "boolean") summary.isMaster = meta.isMaster;
  if (typeof node.syncSourceGuid === "string") summary.syncSourceGuid = node.syncSourceGuid;
  const fill = getFillOrStrokeColor(node, "fill");
  const stroke = getFillOrStrokeColor(node, "stroke");
  if (text !== undefined) {
    summary.text = text;
    const font = object(object(node.style)?.font);
    const runs = array(meta?.rangedStyles);
    const first = object(runs[0]);
    const family = font?.family ?? first?.fontFamily;
    const style = font?.style ?? first?.fontStyle;
    const size = font?.size ?? first?.fontSize;
    if (typeof family === "string") summary.fontFamily = family;
    if (typeof style === "string") summary.fontStyle = style;
    if (typeof size === "number") summary.fontSize = size;
    if (runs.length) summary.styleRunCount = runs.length;
  }
  if (fill) summary.fill = fill;
  if (stroke) summary.stroke = stroke;
  return summary;
}

function isArtboard(node: JsonObject): boolean {
  return string(node.type).toLowerCase() === "artboard";
}

function countElements(node: JsonObject): number {
  let count = 0;
  walkNodes(node, (_, depth) => { if (depth > 0) count++; });
  return count;
}

function collectColors(artwork: JsonObject): Map<string, number> {
  const counts = new Map<string, number>();
  walkNodes(artwork, node => {
    for (const key of ["fill", "stroke"] as const) {
      const color = getFillOrStrokeColor(node, key);
      if (color) counts.set(color, (counts.get(color) ?? 0) + 1);
    }
  });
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
    ...(typeof node.viewportHeight === "number" ? { viewportHeight: node.viewportHeight } : {}),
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

export async function readJsonEntry(zip: JSZip, entryName: string): Promise<JsonObject> {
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
      viewportHeight: object(child["uxdesign#viewport"])?.height,
      children: array(artboardContent?.children ?? artboardNode.children)
    });
  }

  if (!normalizedChildren.some(isArtboard)) {
    throw new Error("No supported artboard graphics were found in this XD archive.");
  }
  return { children: normalizedChildren };
}

export async function loadXDContent(requestedPath: string) {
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
  return { filePath, manifest, artwork, zip };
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

type SearchOptions = { artboardId?: string; query?: string; offset?: number; limit?: number };

export function pageInfo(total: number, offset: number, returned: number) {
  const hasMore = offset + returned < total;
  return { offset, returned, hasMore, nextOffset: hasMore ? offset + returned : null };
}

async function layerPage(requestedPath: string, artboardName: string | undefined,
                         maxDepth: number, options: SearchOptions, textOnly: boolean) {
  const { filePath, manifest, artwork } = await loadXDContent(requestedPath);
  const { artboardId, offset = 0, limit = 1000 } = options;
  const query = options.query?.trim().toLowerCase();
  const roots = childrenOf(artwork).map(object).filter((x): x is JsonObject => !!x);
  const artboards = roots.filter(isArtboard);
  const filtered = !!(artboardName || artboardId);
  const starts = filtered ? artboards.filter((board, index) =>
    (!artboardId || string(board.id, "artboard-" + (index + 1)) === artboardId) &&
    (!artboardName || string(board.name).toLowerCase() === artboardName.toLowerCase())
  ) : artboards.length ? artboards : roots;
  if (filtered && !starts.length) throw new Error('Artboard "' + (artboardName || artboardId) + '" was not found in this XD document.');
  if (filtered && starts.length > 1) throw new Error("Multiple artboards match. Use xd_list_artboards and pass artboardId.");

  const layers: XDLayerSummary[] = [];
  let total = 0;
  let index = 0;
  for (const start of starts) {
    const board = isArtboard(start) ? {
      artboardId: string(start.id, "artboard-" + (artboards.indexOf(start) + 1)),
      artboardName: string(start.name)
    } : {};
    walkNodes(start, (node, depth, parent) => {
      const nodeIndex = index++;
      const text = textOnly || query ? nodeText(node) : undefined;
      if (textOnly && text === undefined) return;
      if (query && ![node.name, text, node.id, node.guid, ux(node)?.symbolId].some(field => string(field).toLowerCase().includes(query))) return;
      if (total++ < offset || layers.length >= limit) return;
      const layer = layerSummary(node, depth, nodeIndex);
      if (depth === 0 && board.artboardId) layer.id = board.artboardId;
      if (typeof parent?.id === "string") layer.parentId = parent.id;
      layers.push({ ...layer, ...board });
    }, maxDepth);
  }
  return {
    documentName: string(manifest.name, path.basename(filePath, ".xd")),
    ...(filtered ? { artboardName: string(starts[0].name) } : {}),
    total,
    ...pageInfo(total, offset, layers.length),
    layers
  };
}

export async function listXDLayerSummaries(
  requestedPath: string, artboardName?: string, maxDepth = 8, maxNodes = 1000,
  options: Omit<SearchOptions, "limit"> = {}
) {
  return layerPage(requestedPath, artboardName, maxDepth, { ...options, limit: maxNodes }, false);
}

export async function extractXDText(requestedPath: string, artboardName?: string, options: SearchOptions = {}) {
  const { total, layers, ...page } = await layerPage(requestedPath, artboardName, Infinity, { limit: 10000, ...options }, true);
  const textLayers = layers.map(({ id, name, type, depth, text, artboardId, artboardName, parentId,
    fontFamily, fontStyle, fontSize, styleRunCount }) =>
    ({ id, name, type, depth, text, artboardId, artboardName, parentId, fontFamily, fontStyle, fontSize, styleRunCount }));
  return { ...page, textCount: total, textLayers };
}

type InteractionFilter = {
  artboardId?: string; destinationId?: string; action?: string; sourceId?: string;
  issuesOnly?: boolean; offset?: number; limit?: number;
};

type Source = { sourceName: string; artboardId?: string; artboardName?: string; componentName?: string; stateName?: string };
export type Interaction = Source & {
  id: string; sourceId: string; trigger: string; action: string; destinationType?: string;
  destinationId?: string; destinationName?: string; transition?: string; issues: string[];
  enabled?: boolean; duration?: number; delay?: number; easing?: string; preserveScrollPosition?: boolean;
};

const LINKS = "interactions/interactions.json";
const RESOURCES = "resources/graphics/graphicContent.agc";

export async function readComponents(zip: JSZip) {
  if (!zip.file(RESOURCES)) return [];
  const shared = await readJsonEntry(zip, RESOURCES);
  const symbols = ux(object(shared.resources) ?? {})?.symbols;
  if (symbols !== undefined && !Array.isArray(symbols)) throw new Error("Unsupported XD component library format.");
  return array(symbols).map(object).filter((s): s is JsonObject => !!s);
}

export async function listXDComponents(requestedPath: string, filter: SearchOptions = {}) {
  const { filePath, manifest, artwork, zip } = await loadXDContent(requestedPath);
  const { offset = 0, limit = 100 } = filter;
  const term = filter.query?.trim().toLowerCase();
  const usage = new Map<string, { instances: number; masters: number; boards: Set<string> }>();
  let matchedBoard = !filter.artboardId;
  for (const raw of childrenOf(artwork)) {
    const board = object(raw);
    if (!board || !isArtboard(board) || (filter.artboardId && board.id !== filter.artboardId)) continue;
    matchedBoard = true;
    walkNodes(board, node => {
      const meta = ux(node);
      if (typeof meta?.symbolId !== "string") return;
      const counts = usage.get(meta.symbolId) ?? { instances: 0, masters: 0, boards: new Set<string>() };
      if (meta.isMaster) counts.masters++;
      else counts.instances++;
      counts.boards.add(string(board.id));
      usage.set(meta.symbolId, counts);
    });
  }
  if (!matchedBoard) throw new Error("Unknown artboardId. Check xd_list_artboards.");
  const library = await readComponents(zip);
  const components = library.flatMap(component => {
    const meta = ux(component);
    const symbolId = string(meta?.symbolId, string(component.id));
    const name = string(component.name);
    const counts = usage.get(symbolId);
    if (filter.artboardId && !counts) return [];
    if (term && ![name, symbolId].some(v => v.toLowerCase().includes(term))) return [];
    const states = [component, ...array(meta?.states)].map(object).filter((s): s is JsonObject => !!s)
      .map((state, i) => ({ id: string(ux(state)?.stateId, string(state.id)), name: string(state.name), isDefault: i === 0 }));
    return [{ symbolId, name, stateCount: states.length, states, instanceCount: counts?.instances ?? 0,
      masterCount: counts?.masters ?? 0, artboardCount: counts?.boards.size ?? 0 }];
  });
  const page = components.slice(offset, offset + limit);
  return { documentName: string(manifest.name, path.basename(filePath, ".xd")), hasResourceData: !!zip.file(RESOURCES),
    total: components.length, ...pageInfo(components.length, offset, page.length), components: page };
}

async function indexComponents(zip: JSZip, sources: Map<string, Source>, states: Map<string, string>) {
  for (const component of await readComponents(zip)) {
    const componentName = string(component.name);
    for (const value of [component, ...array(ux(component)?.states)]) {
      const state = object(value);
      if (!state) continue;
      const stateName = string(state.name, componentName);
      const stateId = string(ux(state)?.stateId, string(state.id));
      if (stateId) states.set(stateId, stateName);
      walkNodes(state, node => {
        if (typeof node.id === "string" && !sources.has(node.id)) {
          sources.set(node.id, { sourceName: string(node.name), componentName, stateName });
        }
      });
    }
  }
}

// Saved AGC identifiers and action names differ from the live interactions module.
export async function listXDInteractions(requestedPath: string, filter: InteractionFilter = {}) {
  return readInteractions(await loadXDContent(requestedPath), filter);
}

async function readInteractions(content: Awaited<ReturnType<typeof loadXDContent>>, filter: InteractionFilter) {
  const { filePath, manifest, artwork, zip } = content;
  const { offset = 0, limit = 100 } = filter;
  const hasInteractionData = !!zip.file(LINKS);
  const metadata: JsonObject = hasInteractionData ? await readJsonEntry(zip, LINKS) : {};
  const links = hasInteractionData ? object(metadata.interactions) : {};
  if (!links) throw new Error("Unsupported interactions/interactions.json layout.");
  const sources = new Map<string, Source>();
  const boards = new Map<string, string>();
  const states = new Map<string, string>();
  const disabled = new Set<string>();
  for (const child of childrenOf(artwork)) {
    const root = object(child);
    if (!root) continue;
    const board = isArtboard(root) ? { artboardId: string(root.id), artboardName: string(root.name) } : {};
    if (board.artboardId) boards.set(board.artboardId, board.artboardName!);
    walkNodes(root, node => {
      const id = string(node.id, string(node.guid));
      if (id) sources.set(id, { sourceName: string(node.name), ...board });
      for (const entry of array(ux(node)?.interactions)) {
        const wire = object(entry);
        if (wire?.enabled === false && typeof wire.guid === "string") disabled.add(wire.guid);
      }
    });
  }
  if (filter.artboardId && !boards.has(filter.artboardId)) throw new Error("Unknown source artboardId. Check xd_list_artboards.");
  if (hasInteractionData) await indexComponents(zip, sources, states);

  const interactions: Interaction[] = [];
  const byAction: Record<string, number> = Object.create(null);
  let total = 0;
  let issueCount = 0;
  for (const [sourceId, entries] of Object.entries(links)) {
    if (!Array.isArray(entries)) throw new Error("Unsupported interactions list for source " + sourceId);
    const source = sources.get(sourceId);
    if (filter.sourceId && sourceId !== filter.sourceId) continue;
    if (filter.artboardId && source?.artboardId !== filter.artboardId) continue;
    for (const entry of entries) {
      const link = object(entry);
      if (!link || typeof link.action !== "string") throw new Error("Unsupported interactions entry for source " + sourceId);
      const action = link.action;
      const properties = object(link.properties) ?? {};
      const destinationId = string(properties.destination) || undefined;
      const destinationType = string(properties.destinationType) || undefined;
      if (filter.action && action !== filter.action) continue;
      if (filter.destinationId && destinationId !== filter.destinationId) continue;
      const targets = action === "state-transition" ? states :
        action === "artboard-transition" || action === "overlay-transition" ? boards : undefined;
      const destinationName = destinationId ? targets?.get(destinationId) : undefined;
      const issues: string[] = [];
      if (!source) issues.push("unresolved-source");
      if (targets && destinationType !== "previous-artboard" && destinationName === undefined) {
        issues.push(targets === states ? "unresolved-state" : "unresolved-artboard");
      }
      if (issues.length) issueCount++;
      else if (filter.issuesOnly) continue;
      byAction[action] = (byAction[action] ?? 0) + 1;
      if (total++ < offset || interactions.length >= limit) continue;
      interactions.push({
        id: string(link.id), sourceId, sourceName: "", ...source,
        action, trigger: string(link.triggerEvent), transition: string(properties.transition) || undefined,
        enabled: link.enabled !== false && !disabled.has(string(link.id)),
        duration: typeof properties.duration === "number" ? properties.duration : undefined,
        delay: typeof properties.delay === "number" ? properties.delay : undefined,
        easing: string(properties.easing) || undefined,
        preserveScrollPosition: typeof properties.preserveScrollPosition === "boolean" ? properties.preserveScrollPosition : undefined,
        destinationType, destinationId, destinationName, issues
      });
    }
  }
  const starts = [metadata.homeArtboard, ...array(metadata.flows).map(flow => object(flow)?.homeArtboard)];
  const entryArtboardIds = [...new Set(starts.map(value => string(value, string(object(value)?.id))).filter(id => boards.has(id)))];
  return {
    documentName: string(manifest.name, path.basename(filePath, ".xd")),
    hasInteractionData, entryArtboardIds, total, issueCount, byAction, ...pageInfo(total, offset, interactions.length), interactions
  };
}

// One archive read per analysis, including all links regardless of the public tool's page size.
export async function loadAnalysisDocument(requestedPath: string, includeLinks = true) {
  const content = await loadXDContent(requestedPath);
  const { filePath, manifest, artwork } = content;
  const artboards = childrenOf(artwork).map(object).filter((b): b is JsonObject => !!b && isArtboard(b))
    .map((node, index) => ({ id: string(node.id, "artboard-" + (index + 1)), name: string(node.name), node }));
  const links = includeLinks ? await readInteractions(content, { limit: Infinity }) : undefined;
  return {
    documentName: string(manifest.name, path.basename(filePath, ".xd")),
    artboards, interactions: links?.interactions ?? [], hasInteractionData: !!links?.hasInteractionData,
    entryArtboardIds: links?.entryArtboardIds ?? []
  };
}
