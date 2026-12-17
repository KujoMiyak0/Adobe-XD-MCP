import { checkSnapshot, indexDoc, validId, type Settings, type Snapshot, type Package } from "./model.js";
import { select, handoff, type Scope } from "./scope.js";
import { layouts, themes, fonts } from "./design.js";
import { compare } from "./quality.js";
import { sync } from "./sync.js";
import { fingerprint, media, readBytes, validateAssets } from "./files.js";

export type ExportPreferences = {
  autoLayout?: boolean;
  autoConstraints?: boolean;
  autoThemes?: boolean;
  layoutIds?: string[];
  previews?: Record<string, string>;
  fallbacks?: Record<string, string>;
  settings?: Settings;
};
export function compactAssets(doc: Snapshot) {
  const unique = new Map<string, string>(),
    assets: Snapshot["assets"] = Object.create(null);
  for (const [id, image] of Object.entries(doc.assets)) {
    const key = image.digest ?? id,
      keep = unique.get(key);
    if (!keep) {
      unique.set(key, id);
      assets[id] = image;
    }
  }
  for (const n of doc.nodes) {
    if (n.asset && doc.assets[n.asset]?.digest) n.asset = unique.get(doc.assets[n.asset].digest!) ?? n.asset;
  }
  const saved = Object.keys(doc.assets).length - Object.keys(assets).length;
  doc.assets = assets;
  return saved;
}
function identity(p: Omit<Package, "batch">): Package {
  return { ...p, batch: fingerprint(p) };
}
export async function buildPackage(
  source: Snapshot,
  scope: Scope = {},
  pref: ExportPreferences = {},
  target?: Snapshot,
  receipt?: unknown
) {
  let recovery: Settings["recovery"];
  if (receipt !== undefined) {
    const r = receipt as {
      status: string;
      source: string;
      fileKey: string;
      batch: string;
      completed: string[];
      remaining: string[];
      mapping: Record<string, string>;
    };
    if (
      !r ||
      r.source !== source.id ||
      r.status !== "partial" ||
      !validId(r.fileKey) ||
      !/^[0-9a-f]{64}$/.test(r.batch) ||
      !Array.isArray(r.completed) ||
      !Array.isArray(r.remaining) ||
      !r.remaining.length ||
      !r.mapping ||
      !r.remaining.every(validId)
    )
      throw Error("Expected a partial receipt for this source file.");
    if (scope.ids || scope.paths || scope.boards || scope.sections || scope.pages || scope.follow)
      throw Error("The recovery receipt determines the entire retry scope.");
    const roots = Object.create(null);
    for (const id of r.completed) {
      if (!validId(id) || !validId(r.mapping[id]) || r.remaining.includes(id))
        throw Error("Unexpected completed root in receipt.");
      roots[id] = r.mapping[id];
    }
    scope = { ...scope, ids: r.remaining };
    const refs: Record<string, string> = Object.create(null);
    for (const w of source.wires) if (w.to && validId(r.mapping[w.to])) refs[w.to] = r.mapping[w.to];
    for (const n of source.nodes)
      if (n.role === "definition" && validId(r.mapping[n.id])) refs[n.id] = r.mapping[n.id];
    recovery = { batch: r.batch, fileKey: r.fileKey, roots, references: refs };
  }
  const selection = select(source, scope),
    doc = selection.view;
  if (recovery) {
    const original = indexDoc(doc),
      reused = new Set(
        original.roots.filter((n) => n.role === "definition" && recovery!.references[n.id]).map((n) => n.id)
      );
    doc.nodes = doc.nodes.filter((n) => !reused.has(original.board.get(n.id)!));
    doc.wires = doc.wires
      .filter((w) => !reused.has(original.board.get(w.source) ?? ""))
      .map((w) => (w.to && recovery!.references[w.to] ? { ...w, reason: undefined } : w));
    const needed = new Set([...reused, ...doc.wires.map((w) => w.to)]);
    recovery.references = Object.fromEntries(Object.entries(recovery.references).filter(([id]) => needed.has(id)));
    const used = new Set(doc.nodes.map((n) => n.asset));
    doc.assets = Object.fromEntries(Object.entries(doc.assets).filter(([id]) => used.has(id)));
    checkSnapshot(doc);
  }
  const ix = indexDoc(doc);
  const deduplicated = compactAssets(doc);
  const settings: Settings = {
    strategy: "editable",
    pages: "single",
    components: true,
    interactions: true,
    ...pref.settings,
    recovery,
  };
  if (recovery)
    settings.riskNotes = [
      ...(settings.riskNotes ?? []),
      "Retry only missing boards. Check incoming links from previously imported boards manually.",
    ];
  if (!settings.offset && ix.boards.some((n) => Math.abs(n.x) > 100000 || Math.abs(n.y) > 100000)) {
    const first = ix.boards[0];
    settings.offset = { x: -first.x, y: -first.y };
    settings.riskNotes = [
      ...(settings.riskNotes ?? []),
      "Large canvas translated by " + settings.offset.x + ", " + settings.offset.y + " px.",
    ];
  }
  if (settings.strategy === "reuse" && !Object.keys(settings.library ?? {}).length)
    doc.warnings = [...doc.warnings, "No approved library keys. Will use local definitions."];
  const guidance = handoff(doc, settings.strategy);
  if (pref.autoLayout || pref.autoConstraints || pref.layoutIds?.length) {
    const a = layouts(doc, settings.keepAbsolute);
    const requested = pref.layoutIds ? new Set(pref.layoutIds) : undefined;
    const high = new Set(a.evidence.filter((x) => x.confidence === "high").map((x) => x.id));
    if (pref.autoLayout || requested)
      settings.layouts = {
        ...Object.fromEntries(
          Object.entries(a.suggested).filter(([id]) => (requested ? requested.has(id) : high.has(id)))
        ),
        ...settings.layouts,
      };
    if (pref.autoConstraints) settings.constraints = { ...a.constraints, ...settings.constraints };
    if (requested)
      for (const id of requested)
        if (!settings.layouts?.[id]) doc.warnings = [...doc.warnings, "Keep manual layout: " + id];
  }
  if (pref.autoThemes) {
    const t = themes(doc),
      ambiguous = new Set(t.exceptions.map((e) => e.color));
    const allowed = new Set(t.pairs.filter((p) => !p.review).map((p) => p.light));
    settings.themes = t.tokens
      .filter((token) => !ambiguous.has(token.light))
      .map((token) => ({
        ...token,
        ids: token.ids.flatMap((id, i, ids) =>
          i % 2 === 0 && allowed.has(ix.board.get(id) ?? "") ? [id, ids[i + 1]] : []
        ),
      }))
      .filter((t) => t.ids.length);
    settings.darkBoards = t.pairs.filter((p) => !p.review).map((p) => p.dark);
    if (t.exceptions.length || t.pairs.some((p) => p.review))
      settings.riskNotes = [
        ...(settings.riskNotes ?? []),
        t.pairs.filter((p) => p.review).length +
          " theme pairs and " +
          t.exceptions.length +
          " conflicting colors deferred.",
      ];
  }
  for (const kind of ["fallbacks", "previews"] as const) {
    const inputs = pref[kind];
    if (!inputs) continue;
    const map: Record<string, string> = Object.create(null);
    for (const [id, input] of Object.entries(inputs)) {
      if (!ix.by.has(id)) throw Error("Image target outside the package: " + id);
      const bytes = await readBytes(input, [".png", ".jpg", ".jpeg", ".gif", ".webp"], 24 * 1024 * 1024);
      const asset = media(bytes);
      doc.assets[asset.digest!] = asset;
      map[id] = asset.digest!;
    }
    settings[kind] = map;
  }
  if (settings.strategy === "visual")
    for (const n of doc.nodes) {
      if (settings.fallbacks?.[n.id] && (n.note || n.mask || n.effects?.length || n.gradient || n.booleanOp))
        n.fallback = settings.fallbacks[n.id];
    }
  for (const k of Object.keys(settings.fallbacks ?? {}))
    if (settings.fallbacks?.[k] && ix.by.get(k)?.note) ix.by.get(k)!.fallback = settings.fallbacks[k];
  for (const [id, spec] of Object.entries(settings.exports ?? {})) {
    const n = ix.by.get(id);
    if (!n) throw Error("Export target outside the package: " + id);
    const merged = [...(n.export ?? [])];
    for (const next of spec) {
      const same = merged.find((e) => e.format === next.format && (e.suffix ?? "") === (next.suffix ?? ""));
      if (!same) merged.push(next);
      else if (same.scale !== next.scale)
        doc.warnings.push("Export name conflict for " + id + " · " + next.format + "; kept existing scale.");
    }
    n.export = merged;
  }
  const assets = validateAssets(doc.assets);
  const notes = target
    ? compare(doc, target)
        .issues.slice(0, 500)
        .map((i) => ({ source: i.source, message: i.type + " · " + i.field + " · " + i.test }))
    : undefined;
  const p = identity({
    format: "xd-figma-package/1",
    document: doc,
    settings,
    reviewNotes: notes,
    dependencies: selection.external,
  });
  const summary = {
    batch: p.batch,
    offset: settings.offset,
    retryOf: recovery?.batch,
    nodes: doc.nodes.length,
    boards: ix.boards.length,
    definitions: ix.roots.length - ix.boards.length,
    linked: selection.added.length,
    externalWires: selection.external.length,
    wireCount: doc.wires.length,
    assets,
    images: Object.keys(doc.assets).length,
    deduplicated,
    missingImages: doc.nodes.filter((n) => n.asset && !doc.assets[n.asset]?.data).length,
    fonts: fonts(doc, target?.fonts).map((f) => ({ font: f.name, count: f.count, available: f.available })),
    themes: settings.themes?.length ?? 0,
    layouts: Object.keys(settings.layouts ?? {}).length,
    warnings: [...doc.warnings, ...(settings.riskNotes ?? [])].slice(0, 25),
    routes: guidance.local,
    reviewCount: notes?.length ?? 0,
  };
  return { package: p, summary };
}
export type SyncPlan = ReturnType<typeof sync>;
export function updatePackage(plan: SyncPlan, source: Snapshot, target: Snapshot, reverse = false) {
  if (plan.blocked || plan.source !== source.id || plan.target !== target.id || target.origin !== "figma")
    throw Error("Unverified source/target. Select a matching Figma file before exporting an update.");
  if (plan.conflicts.length)
    throw Error("Resolve conflicts before exporting. Keep the target explicitly to skip a field.");
  const changes = (reverse ? plan.inverse : plan.changes).map((c) => ({ ...c }));
  if (!changes.length) throw Error("Nothing to apply.");
  const assets: Snapshot["assets"] = Object.create(null);
  for (const c of changes)
    if (c.field === "asset" && validId(c.to)) {
      const asset = (reverse ? target : source).assets[c.to];
      if (!asset?.data) throw Error("Missing patch image data.");
      assets[c.to] = asset;
    }
  if (reverse)
    for (const c of changes)
      if (c.field === "asset" && validId(c.from)) {
        const original = source.assets[c.from];
        if (!original?.data) throw Error("Missing image needed to verify the reverse patch.");
        c.priorImage = "before-" + (original.digest ?? fingerprint(original.data));
        assets[c.priorImage] = original;
      }
  validateAssets(assets);
  const doc: Snapshot = {
    format: source.format,
    origin: source.origin,
    id: source.id,
    name: source.name,
    nodes: [],
    starts: [],
    warnings: [],
    wires: [],
    assets,
  };
  return identity({
    format: "xd-figma-package/1",
    document: doc,
    settings: {},
    updates: changes,
    target: target.id,
    baseTargetName: target.name,
    mapping: Object.fromEntries(changes.map((c) => [c.source, c.target])),
  });
}
export function approvedCopy(source: Snapshot, plan: SyncPlan) {
  const ix = indexDoc(source);
  return [
    ...new Set(
      plan.copies.map((key) => ix.board.get(key.slice(0, key.lastIndexOf(".")))).filter((id): id is string => !!id)
    ),
  ];
}
