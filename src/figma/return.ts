import {
  checkSnapshot,
  equalValue,
  hexPattern,
  indexDoc,
  type Change,
  type Snapshot,
  type Item,
  type Asset,
} from "./model.js";
import { attr, editable, match } from "./sync.js";
import { select, type Scope } from "./scope.js";
import { prototype } from "./prototype.js";
import { resolveVariables } from "./design.js";
import { review } from "./quality.js";
import { fingerprint, validateAssets } from "./files.js";

export type ReturnMode = "boards" | "text" | "properties" | "theme" | "images" | "notes" | "variants";
export type ReturnOptions = {
  mode: ReturnMode;
  scope?: Scope;
  mapping?: Record<string, string>;
  instances?: Record<string, string>;
  fields?: string[];
  theme?: string;
  x?: number;
  y?: number;
  includeHidden?: boolean;
  manualFallbacks?: Record<string, string>;
};
export type Transfer = {
  format: "figma-xd/1";
  source: string;
  target?: string;
  mode: ReturnMode;
  nodes: Item[];
  changes: Change[];
  assets: Record<string, Asset>;
  instances: Record<string, string>;
  batch: string;
  expectedName?: string;
};
export function buildReturn(doc: Snapshot, opts: ReturnOptions, target?: Snapshot, baseline?: Snapshot) {
  if (doc.origin !== "figma") throw Error("Select a Figma snapshot as the source.");
  if (target && target.origin !== "xd") throw Error("Target must be an XD document or XD snapshot.");
  const create = opts.mode === "boards" || opts.mode === "variants";
  if (!create && !target) throw Error("Provide the current XD snapshot to preview changes to existing layers.");
  if (baseline && target && (baseline.id !== target.id || baseline.origin !== "xd"))
    throw Error("Snapshot belongs to another XD file.");
  const scope = {
    ...opts.scope,
    includeDefinitions: false,
    includeComments: opts.mode === "notes",
    excludeHidden: opts.scope?.excludeHidden ?? !opts.includeHidden,
  };
  const { view, requested } = select(doc, scope);
  const errors: {
      id: string;
      reason: string;
      field?: string;
      previous?: unknown;
      current?: unknown;
      incoming?: unknown;
    }[] = [],
    losses: { id: string; reason: string }[] = [],
    changes: Change[] = [],
    nodes: Item[] = [];
  const ix = indexDoc(view),
    assets: Record<string, Asset> = Object.create(null),
    instances: Record<string, string> = Object.create(null);
  if (opts.instances && Object.keys(opts.instances).length) {
    if (!target) throw Error("Provide XD target to reuse existing instances.");
    const available = indexDoc(target);
    for (const [id, master] of Object.entries(opts.instances)) {
      if (!ix.by.has(id) && !view.nodes.some((n) => n.main === id))
        throw Error("Instance mapping outside selection.");
      if (available.by.get(master)?.kind === "INSTANCE") instances[id] = master;
      else errors.push({ id, reason: "XD instance unavailable. Expand the editable subtree instead." });
    }
  }
  const image = (id: string, key: string) => {
    const asset = doc.assets[key];
    if (!asset?.data) {
      errors.push({ id, reason: "Missing image. Export image bytes from the Figma plugin." });
      return false;
    }
    assets[key] = asset;
    return true;
  };
  const resolved = resolveVariables(view, opts.theme).bindings;
  const palette = new Map(
    resolved.filter((r) => r.property === "fills" && "value" in r).map((r) => [r.id, "value" in r ? r.value : null])
  );
  const merges = new Set<string>();
  const supported = new Set([
    "RECTANGLE",
    "ELLIPSE",
    "VECTOR",
    "LINE",
    "TEXT",
    "FRAME",
    "GROUP",
    "COMPONENT",
    "INSTANCE",
    "COMPONENT_SET",
    "BOOLEAN_OPERATION",
  ]);
  for (const n of view.nodes) {
    const lose = (reason: string) => losses.push({ id: n.id, reason });
    if (n.layout) lose("Auto layout expanded to the current coordinates.");
    if (n.variable)
      lose("Variable resolved to a literal colour for " + (opts.theme ?? n.mode ?? "current mode") + ".");
    if (n.kind === "INSTANCE" && !instances[n.id] && !instances[n.main ?? ""])
      lose("No approved XD instance. Expand as editable layers.");
    if (n.mask || n.clip || n.booleanOp) lose("Mask, clip or boolean geometry needs a visual check.");
    if (n.gradient || n.effects?.length) lose("Complex paint or effect needs a provided fallback or visual check.");
    if (n.matrix) lose("Rotation and skew are approximate for editable XD layers.");
    if (n.crop) lose("Image crop transform requires a visual check.");
    if (n.kind === "COMPONENT" || n.kind === "COMPONENT_SET")
      lose("State sample, not a new XD component definition.");
  }
  if (create) {
    const roots =
      opts.mode === "variants"
        ? view.nodes.filter((n) => n.kind === "COMPONENT" || n.stateName)
        : ix.roots.filter((n) => n.role !== "definition" || requested.includes(n.id) || !ix.boards.length);
    if (!roots.length) throw Error("No suitable Figma frames or component variants selected.");
    let dx = opts.x ?? 0;
    for (const root of roots) {
      const wrapper = !["FRAME", "COMPONENT", "COMPONENT_SET", "GROUP"].includes(root.kind);
      const boardId = wrapper ? "frame-" + root.id : root.id;
      const title =
        opts.mode === "variants"
          ? [root.name, root.stateName, ...Object.entries(root.overrides ?? {}).map(([k, v]) => k + "=" + v)]
              .filter(Boolean)
              .join(" · ")
          : root.name;
      const board: Item = {
        ...root,
        id: boardId,
        parent: undefined,
        kind: "FRAME",
        name: title,
        x: dx,
        y: opts.y ?? 0,
        width: Math.max(1, root.width),
        height: Math.max(1, root.height),
        asset: undefined,
      };
      if (root.variable && opts.theme) {
        const fill = palette.get(root.id);
        if (typeof fill === "string" && hexPattern.test(fill)) board.fill = fill;
        else errors.push({ id: root.id, reason: "Unresolved variable mode" });
      }
      nodes.push(board);
      dx += board.width + 100;
      if (root.asset && !wrapper && image(root.id, root.asset)) board.asset = root.asset;
      for (const original of ix.branch(root.id).slice(wrapper ? 0 : 1)) {
        const n = { ...original };
        if (merges.has(n.id)) continue;
        if (n.id === root.id) {
          n.parent = boardId;
          n.x = 0;
          n.y = 0;
        }
        const fallback = opts.manualFallbacks?.[n.id];
        if (fallback && image(n.id, fallback)) {
          n.asset = fallback;
          n.kind = "RECTANGLE";
          n.note = "fallback image";
          for (const ch of ix.branch(n.id).slice(1)) merges.add(ch.id);
        } else if (n.asset && !image(n.id, n.asset)) delete n.asset;
        if (!supported.has(n.kind) || (n.kind === "VECTOR" && !n.path)) {
          errors.push({ id: n.id, reason: "Unsupported layer. Supply a fallback image." });
          if (!ix.kids.has(n.id)) continue;
          n.kind = "GROUP";
        }
        if (n.variable && opts.theme) {
          const color = palette.get(n.id);
          if (typeof color === "string" && hexPattern.test(color)) n.fill = color;
          else errors.push({ id: n.id, reason: "Unresolved variable mode" });
        }
        nodes.push(n);
      }
    }
  } else if (target) {
    const map = Object.fromEntries(Object.entries(opts.mapping ?? {}).filter(([id]) => ix.by.has(id)));
    const links = match(view, target, map);
    const prior = baseline ? indexDoc(baseline) : undefined;
    if (links.incompatible && !Object.keys(map).length)
      throw Error("Original XD identity changed. Confirm a new mapping.");
    if (opts.mode === "notes") {
      for (const row of review(view, target, [], map).comments)
        if (row.state !== "resolved") {
          if (!row.target || (links.incompatible && !map[row.node ?? ""]))
            errors.push({ id: row.id, reason: "Comment location needs manual mapping" });
          else
            changes.push({
              source: row.id,
              target: row.target,
              field: "note",
              from: null,
              to: row.message.slice(0, 1000),
            });
        }
    } else
      for (const n of view.nodes) {
        if (
          (opts.mode === "text" && n.kind !== "TEXT") ||
          (opts.mode === "images" && !n.asset) ||
          (opts.mode === "theme" && !n.variable && !n.fill)
        )
          continue;
        const t = links.b.by.get(links.pairs.get(n.id) ?? "");
        if (!t || (links.incompatible && !map[n.id])) {
          errors.push({ id: n.id, reason: "No verified XD mapping" });
          continue;
        }
        if (n.kind === "TEXT" && t.kind !== "TEXT") {
          errors.push({ id: n.id, reason: "Mapped target is not a text layer" });
          continue;
        }
        const wanted =
          opts.mode === "text"
            ? ["text"]
            : opts.mode === "theme"
              ? ["fill"]
              : opts.mode === "images"
                ? ["asset"]
                : (opts.fields ?? ["x", "y", "width", "height", "fill", "stroke", "strokeWidth", "radii"]);
        for (const f of editable)
          if (wanted.includes(f)) {
            const current = attr(t, f);
            const incoming = f === "fill" && n.variable && opts.theme ? palette.get(n.id) : attr(n, f);
            if (f === "fill" && opts.theme && n.variable && !incoming) {
              errors.push({ id: n.id, reason: "No resolved fill for requested mode." });
              continue;
            }
            if (incoming == null || (f !== "asset" && equalValue(incoming, current, 0.01))) continue;
            if (prior && (!prior.by.has(t.id) || !equalValue(attr(prior.by.get(t.id)!, f), current, 0.01))) {
              errors.push({
                id: n.id,
                reason: "XD also modified " + f,
                field: f,
                previous: prior.by.has(t.id) ? attr(prior.by.get(t.id)!, f) : null,
                current,
                incoming,
              });
              continue;
            }
            if (f === "asset" && n.asset) {
              const old = t.asset ? target.assets[t.asset] : undefined,
                asset = doc.assets[n.asset];
              if (asset?.digest && asset.digest === old?.digest) continue;
              if (!image(n.id, n.asset)) continue;
              const priorRatio = old?.width && old.height ? old.width / old.height : undefined,
                ratio = asset.width && asset.height ? asset.width / asset.height : undefined;
              if (!priorRatio || !ratio || Math.abs(priorRatio - ratio) > 0.001)
                losses.push({
                  id: n.id,
                  reason:
                    "Image aspect ratio " +
                    (priorRatio?.toFixed(3) ?? "unknown") +
                    " → " +
                    (ratio?.toFixed(3) ?? "unknown") +
                    ". Recheck fill and crop at " +
                    t.width +
                    " × " +
                    t.height +
                    ".",
                });
            }
            changes.push({ source: n.id, target: t.id, field: f, from: current, to: incoming });
          }
      }
  }
  validateAssets(assets);
  const input = {
    format: "figma-xd/1" as const,
    mode: opts.mode,
    source: view.id,
    target: target?.id,
    expectedName: target?.name,
    nodes,
    changes,
    instances,
    assets,
  };
  const transfer: Transfer = { ...input, batch: fingerprint(input) };
  const manual = prototype(view).decisions.map((w) => ({
    id: w.id,
    source: w.source,
    to: w.to,
    manual: w.manual,
    position: w.position,
    delay: w.delay,
    trigger: w.trigger,
    action: w.action,
  }));
  const bytes = Buffer.byteLength(JSON.stringify(transfer));
  const fullIndex = indexDoc(doc);
  const counts = new Map<
    string,
    { id: string; name: string; created: number; updates: number; skipped: number; losses: number }
  >();
  function tally(id: string, field: "created" | "updates" | "skipped" | "losses") {
    const root = fullIndex.board.get(id) ?? ix.board.get(id) ?? id;
    const row = counts.get(root) ?? {
      id: root,
      name: fullIndex.by.get(root)?.name ?? ix.by.get(root)?.name ?? root,
      created: 0,
      updates: 0,
      skipped: 0,
      losses: 0,
    };
    row[field]++;
    counts.set(root, row);
  }
  for (const n of nodes) tally(n.id, "created");
  for (const c of changes) tally(c.source, "updates");
  for (const e of errors) tally(e.id, "skipped");
  for (const l of losses) tally(l.id, "losses");
  return {
    transfer,
    errors,
    losses,
    manual,
    boards: [...counts.values()],
    summary: {
      batch: transfer.batch,
      source: view.id,
      target: target?.id,
      mode: opts.mode,
      created: nodes.length,
      updates: changes.length,
      skipped: errors.length,
      losses: losses.length,
      manualWires: manual.length,
      bytes,
      canQueue: bytes < 820000 && nodes.length <= 4000,
      requiresApply: true,
    },
  };
}
export function verifyTransfer(t: Transfer) {
  if (
    !t ||
    t.format !== "figma-xd/1" ||
    !Array.isArray(t.nodes) ||
    !Array.isArray(t.changes) ||
    !t.assets ||
    !t.instances
  )
    throw Error("Expected a figma-xd/1 preview file.");
  const { batch, ...body } = t;
  if (batch !== fingerprint(body)) throw Error("Preview content changed. Regenerate the XD transfer.");
  if (!t.nodes.length && !t.changes.length) throw Error("No applicable edits to queue.");
  validateAssets(t.assets);
  checkSnapshot({
    format: "xd-figma/1",
    origin: "figma",
    name: "Preview",
    id: t.source,
    nodes: t.nodes,
    assets: t.assets,
    wires: [],
    starts: [],
    warnings: [],
  });
  if (Buffer.byteLength(JSON.stringify(t)) > 820000 || t.nodes.length > 4000)
    throw Error("Transfer too large to queue. Use the XD panel file picker or export fewer layers.");
  return t;
}
