import {
  array, getFillOrStrokeColor, layerSummary, loadAnalysisDocument, object, pageInfo, string, ux, walkNodes,
  type Interaction, type JsonObject
} from "./xd.js";

type Page = { offset?: number; limit?: number };
export const findingKinds = ["unresolved-link", "unreachable", "no-exit", "no-incoming", "self-loop"] as const;
type FindingKind = typeof findingKinds[number];
type PrototypeQuery = Page & { entryArtboardIds?: string[]; targetArtboardId?: string; kind?: FindingKind };
type Finding = {
  kind: FindingKind; artboardId?: string; artboardName?: string; interactionId?: string;
  layerId?: string; destinationId?: string; reasons?: string[];
};

export async function auditPrototype(path: string, options: PrototypeQuery = {}) {
  const doc = await loadAnalysisDocument(path);
  const boards = new Map(doc.artboards.map(b => [b.id, b.name]));
  if (boards.size !== doc.artboards.length) throw new Error("Duplicate artboard IDs prevent reliable flow analysis.");
  const explicit = options.entryArtboardIds?.length;
  const entries = new Set(explicit ? options.entryArtboardIds : doc.entryArtboardIds);
  const entrySource = explicit ? "provided" : entries.size ? "document" : "unspecified";
  for (const id of entries) if (!boards.has(id)) throw new Error("Unknown entryArtboardIds value. Use IDs from xd_list_artboards.");
  const target = options.targetArtboardId;
  if (target && !boards.has(target)) throw new Error("Unknown targetArtboardId. Check xd_list_artboards.");
  if (target && !entries.size) throw new Error("Specify entryArtboardIds to request a route.");

  const edges = new Map<string, Interaction[]>();
  const incoming = new Set<string>();
  const normalTargets = new Set(entries);
  const overlayTargets = new Set<string>();
  const canGoBack = new Set<string>();
  const findings: Finding[] = [];
  const kinds: Record<FindingKind, number> = {
    "unresolved-link": 0, "unreachable": 0, "no-exit": 0, "no-incoming": 0, "self-loop": 0
  };
  function flag(kind: FindingKind, id?: string, link?: Interaction) {
    kinds[kind]++;
    if (options.kind && options.kind !== kind) return;
    findings.push({ kind, artboardId: id, artboardName: id ? boards.get(id) : undefined,
      ...(link ? { interactionId: link.id, layerId: link.sourceId, destinationId: link.destinationId, reasons: link.issues } : {}) });
  }

  let navigationLinks = 0, backActions = 0, disabledLinks = 0, stateTransitions = 0, unassignedLinks = 0;
  for (const link of doc.interactions) {
    const from = link.artboardId;
    if (link.enabled === false) { disabledLinks++; continue; }
    if (link.issues.length) { flag("unresolved-link", from, link); continue; }
    if (link.action === "state-transition") { stateTransitions++; continue; }
    if (!from || !boards.has(from)) { unassignedLinks++; continue; }
    if (link.destinationType === "previous-artboard" || link.action === "goBack") {
      canGoBack.add(from);
      backActions++;
      continue;
    }
    const to = link.destinationId;
    if (!to || !boards.has(to) || !["artboard-transition", "overlay-transition"].includes(link.action)) {
      unassignedLinks++;
      continue;
    }
    if (from === to) { flag("self-loop", from, link); continue; }
    if (!edges.has(from)) edges.set(from, []);
    edges.get(from)!.push(link);
    incoming.add(to);
    (link.action === "overlay-transition" ? overlayTargets : normalTargets).add(to);
    navigationLinks++;
  }

  // BFS across all requested starts. A Back action has no fixed target.
  const canTrace = doc.hasInteractionData && entries.size > 0;
  const visited = new Set<string>();
  const previous = new Map<string, Interaction>();
  if (canTrace) {
    const frontier = [...entries];
    for (const id of frontier) visited.add(id);
    for (let i = 0; i < frontier.length; i++) {
      for (const link of edges.get(frontier[i]) ?? []) {
        const next = link.destinationId!;
        if (visited.has(next)) continue;
        visited.add(next);
        previous.set(next, link);
        frontier.push(next);
      }
    }
  }

  let overlayOnly = 0;
  if (doc.hasInteractionData) {
    for (const id of boards.keys()) {
      const modal = overlayTargets.has(id) && !normalTargets.has(id);
      if (modal) overlayOnly++;
      if (canTrace && !visited.has(id)) flag("unreachable", id);
      if (!entries.has(id) && !incoming.has(id)) flag("no-incoming", id);
      // A modal may be closed by clicking outside it. Don't diagnose it as a dead end.
      if (!modal && !edges.has(id) && !canGoBack.has(id)) flag("no-exit", id);
    }
  }
  let route: { artboardIds: string[]; interactionIds: string[] } | null = null;
  if (target && visited.has(target)) {
    const artboardIds = [target], interactionIds: string[] = [];
    let cursor = target;
    while (previous.has(cursor)) {
      const step = previous.get(cursor)!;
      interactionIds.push(step.id);
      cursor = step.artboardId!;
      artboardIds.push(cursor);
    }
    route = { artboardIds: artboardIds.reverse(), interactionIds: interactionIds.reverse() };
  }
  const { offset = 0, limit = 100 } = options;
  const page = findings.slice(offset, offset + limit);
  return {
    documentName: doc.documentName, hasInteractionData: doc.hasInteractionData,
    entrySource, entryArtboardIds: [...entries], route,
    summary: {
      artboards: boards.size, interactions: doc.interactions.length, navigationLinks, backActions, disabledLinks,
      stateTransitions, unassignedLinks, overlayOnly, selfLoops: kinds["self-loop"], unresolvedLinks: kinds["unresolved-link"],
      reachable: canTrace ? visited.size : null, unreachable: canTrace ? kinds.unreachable : null,
      noExit: doc.hasInteractionData ? kinds["no-exit"] : null, noIncoming: doc.hasInteractionData ? kinds["no-incoming"] : null
    },
    note: !doc.hasInteractionData ? "No saved interaction data. Reachability was not evaluated." :
      !canTrace ? "Pass entryArtboardIds from xd_list_artboards to evaluate reachability. No start was assumed." :
      "Static paths use explicit artboard and overlay links. Back actions are exits. Unresolved references and terminal screens require review.",
    total: findings.length, ...pageInfo(findings.length, offset, page.length), findings: page
  };
}

export const styleKinds = ["fontFamily", "fontSize", "color"] as const;
type StyleKind = typeof styleKinds[number];
type StyleQuery = Page & {
  artboardId?: string; kind?: StyleKind; filter?: "all" | "rare" | "violations";
  allowedFontFamilies?: string[]; allowedFontSizes?: number[]; allowedColors?: string[];
  rareMaxOccurrences?: number;
};
type Location = { artboardId: string; artboardName: string; layerId: string; layerName: string; role: string };

function rgb(value: string) {
  const hex = value.slice(1).toUpperCase();
  return "#" + (hex.length <= 4 ? hex.slice(0, 3).split("").map(c => c + c).join("") : hex.slice(0, 6));
}

function paint(node: JsonObject, key: "fill" | "stroke") {
  const style = object(node.style);
  const raw = object(node[key] ?? style?.[key]);
  if (node[key + "Enabled"] === false || style?.[key + "Enabled"] === false ||
      raw?.enabled === false || raw?.opacity === 0 || object(raw?.color)?.alpha === 0) return;
  const color = getFillOrStrokeColor(node, key);
  if (!color || (color.length === 9 && color.endsWith("00")) || (color.length === 5 && color.endsWith("0"))) return;
  return rgb(color);
}

export async function auditStyles(path: string, options: StyleQuery = {}) {
  const doc = await loadAnalysisDocument(path, false);
  const boards = options.artboardId ? doc.artboards.filter(b => b.id === options.artboardId) : doc.artboards;
  if (options.artboardId && !boards.length) throw new Error("Unknown artboardId. Check xd_list_artboards.");
  const rules = {
    fontFamily: options.allowedFontFamilies?.map(v => v.trim().toLowerCase()),
    fontSize: options.allowedFontSizes,
    color: options.allowedColors?.map(rgb)
  };
  const inventory = new Map<string, {
    kind: StyleKind; value: string | number; occurrences: number; boards: Set<string>; examples: Location[];
  }>();
  let nodes = 0, textLayers = 0, mixedTextLayers = 0, syncReferences = 0;
  function add(kind: StyleKind, value: string | number, location: Location) {
    const key = kind + "/" + (kind === "fontFamily" ? String(value).toLowerCase() : value);
    let item = inventory.get(key);
    if (!item) {
      item = { kind, value, occurrences: 0, boards: new Set(), examples: [] };
      inventory.set(key, item);
    }
    item.occurrences++;
    item.boards.add(location.artboardId);
    if (item.examples.length < 3) item.examples.push(location);
  }
  for (const board of boards) {
    walkNodes(board.node, (node, depth) => {
      const layer = layerSummary(node, depth, nodes++);
      if (layer.type === "syncRef") syncReferences++;
      const location = { artboardId: board.id, artboardName: board.name, layerId: layer.id, layerName: layer.name };
      if (layer.text !== undefined) {
        textLayers++;
        const runs = array(ux(node)?.rangedStyles).map(object).filter((run): run is JsonObject => !!run);
        if (runs.length > 1) mixedTextLayers++;
        const families = new Map<string, string>();
        const sizes = new Set<number>();
        for (const run of runs.length ? runs : [{}]) {
          const family = string(run.fontFamily, layer.fontFamily).trim();
          const size = run.fontSize ?? layer.fontSize;
          if (family) families.set(family.toLowerCase(), family);
          if (typeof size === "number" && size > 0) sizes.add(size);
        }
        for (const family of families.values()) add("fontFamily", family, { ...location, role: "text" });
        for (const size of sizes) add("fontSize", size, { ...location, role: "text" });
      }
      for (const role of ["fill", "stroke"] as const) {
        const value = paint(node, role);
        if (value) add("color", value, { ...location, role });
      }
    });
  }

  const threshold = options.rareMaxOccurrences ?? 1;
  const entries = [...inventory.values()].map(({ boards, ...item }) => {
    const allowed: (number | string)[] | undefined = rules[item.kind];
    const current = item.kind === "fontFamily" ? String(item.value).toLowerCase() : item.value;
    const violation = !!allowed && !allowed.includes(current);
    return { ...item, artboardCount: boards.size, rare: item.occurrences <= threshold, violation };
  });
  const filtered = entries.filter(e => (!options.kind || e.kind === options.kind) &&
    (options.filter === "violations" ? e.violation : options.filter === "rare" ? e.rare : true));
  filtered.sort((a, b) => Number(b.violation) - Number(a.violation) ||
    styleKinds.indexOf(a.kind) - styleKinds.indexOf(b.kind) || b.occurrences - a.occurrences ||
    String(a.value).localeCompare(String(b.value), "en", { numeric: true }));
  const { offset = 0, limit = 100 } = options;
  const page = filtered.slice(offset, offset + limit);
  return {
    documentName: doc.documentName, artboardId: options.artboardId, rareMaxOccurrences: threshold,
    rulesApplied: styleKinds.filter(k => rules[k] !== undefined),
    summary: {
      artboards: boards.length, nodes, textLayers, mixedTextLayers, syncReferences,
      fontFamilyCount: entries.filter(e => e.kind === "fontFamily").length,
      fontSizeCount: entries.filter(e => e.kind === "fontSize").length,
      colorCount: entries.filter(e => e.kind === "color").length,
      rareValues: entries.filter(e => e.rare).length, violatingValues: entries.filter(e => e.violation).length
    },
    note: "Rare is a frequency hint. Only supplied allowlists define violations. Counts cover explicit text, solid RGB fills and strokes on artboards. Shared references are not expanded.",
    total: filtered.length, ...pageInfo(filtered.length, offset, page.length), entries: page
  };
}
