import { equalValue, indexDoc, type Change, type Item, type Snapshot } from "./model.js";
import { fingerprint } from "./files.js";
import { cropRisks } from "./design.js";

export const editable = [
  "name",
  "text",
  "fill",
  "stroke",
  "strokeWidth",
  "radii",
  "opacity",
  "visible",
  "locked",
  "family",
  "style",
  "size",
  "lineHeight",
  "tracking",
  "x",
  "y",
  "width",
  "height",
  "asset",
] as const;
export type Field = (typeof editable)[number];
export type Choice = "source" | "target" | "review" | "copy";
export type RuleSet = {
  mapping?: Record<string, string>;
  ownership?: Record<string, Choice>;
  choices?: Record<string, Choice>;
  ids?: string[];
  fields?: string[];
  tolerance?: number;
  allowCopy?: boolean;
  completed?: string[];
};
export function match(source: Snapshot, target: Snapshot, explicit: Record<string, string> = {}) {
  const a = indexDoc(source),
    b = indexDoc(target);
  const pairs = new Map<string, string>(),
    used = new Set<string>(),
    reverse = new Map<string, string[]>(),
    byName = new Map<string, Item[]>();
  const candidates: { source: string; targets: string[]; reason: string }[] = [],
    ambiguous: string[] = [];
  const incompatible =
    source.origin === target.origin
      ? source.id !== target.id
      : !!(
          (target.sourceDocument && target.sourceDocument !== source.id) ||
          (source.sourceDocument && source.sourceDocument !== target.id)
        );
  const label = (n: Item) => n.kind + "/" + n.name.trim().toLowerCase();
  for (const n of target.nodes) {
    if (n.source) {
      const targets = reverse.get(n.source) ?? [];
      targets.push(n.id);
      reverse.set(n.source, targets);
    }
    const ns = byName.get(label(n)) ?? [];
    ns.push(n);
    byName.set(label(n), ns);
  }
  for (const [sid, id] of Object.entries(explicit)) {
    if (!a.by.has(sid) || !b.by.has(id) || used.has(id))
      throw Error("Invalid or duplicate manual mapping: " + sid + " → " + id);
    pairs.set(sid, id);
    used.add(id);
  }
  for (const n of source.nodes) {
    if (pairs.has(n.id)) continue;
    const ids = new Set([
      ...(reverse.get(n.id) ?? []),
      ...(n.source && b.by.has(n.source) ? [n.source] : []),
      ...(source.origin === target.origin && b.by.has(n.id) ? [n.id] : []),
    ]);
    const choices = [...ids].filter((id) => !used.has(id));
    // Preserve identity. A name-only match must be approved before being used in a write.
    if (choices.length === 1 && ids.size === 1) {
      pairs.set(n.id, choices[0]);
      used.add(choices[0]);
      continue;
    }
    if (ids.size) {
      ambiguous.push(n.id);
      candidates.push({ source: n.id, targets: [...ids], reason: "duplicate reference" });
      continue;
    }
    const parent = n.parent ? pairs.get(n.parent) : undefined;
    const siblings = parent ? (b.kids.get(parent) ?? []) : !n.parent ? b.roots : [];
    const same = siblings.filter(
      (t) =>
        !used.has(t.id) &&
        t.kind === n.kind &&
        (t.name === n.name ||
          (Math.abs(n.width - t.width) < 1 &&
            Math.abs(n.height - t.height) < 1 &&
            ((n.text && t.text === n.text) || (Math.abs(t.x - n.x) < 1 && Math.abs(t.y - n.y) < 1))))
    );
    const options = same.length ? same : (byName.get(label(n)) ?? []);
    if (options.length)
      candidates.push({
        source: n.id,
        targets: options.slice(0, 8).map((t) => t.id),
        reason: same.length ? "same parent or geometry" : "similar name or moved",
      });
  }
  return {
    a,
    b,
    pairs,
    used,
    reverse,
    candidates,
    ambiguous,
    incompatible,
    missing: source.nodes.filter((n) => !pairs.has(n.id)).map((n) => n.id),
    extra: target.nodes.filter((n) => !used.has(n.id)).map((n) => n.id),
  };
}
function equivalent(field: Field, x: unknown, y: unknown, tolerance: number) {
  if (field === "radii" && Array.isArray(x) && Array.isArray(y))
    return equalValue(
      x.length === 1 ? Array(4).fill(x[0]) : x,
      y.length === 1 ? Array(4).fill(y[0]) : y,
      tolerance
    );
  if (field === "fill" || field === "stroke")
    return String(x ?? "").toUpperCase() === String(y ?? "").toUpperCase();
  return equalValue(x, y, tolerance);
}
export function attr(n: Item, field: Field) {
  if (n[field] !== undefined) return n[field];
  return field === "opacity" ? 1 : field === "visible" ? true : field === "locked" ? false : null;
}
export function sync(
  source: Snapshot,
  target: Snapshot,
  base: Snapshot,
  options: RuleSet = {},
  targetBase?: Snapshot
) {
  const m = match(source, target, options.mapping);
  const previous = indexDoc(base),
    other = targetBase ? indexDoc(targetBase) : undefined;
  const issues: string[] = [];
  if (base.id !== source.id || base.origin !== source.origin) issues.push("Source copy or wrong source baseline.");
  if (targetBase && (target.id !== targetBase.id || target.origin !== targetBase.origin))
    issues.push("Target copy or wrong target baseline.");
  if (m.incompatible) issues.push("The two snapshots come from different documents.");
  if (
    source.origin !== target.origin &&
    !source.sourceDocument &&
    !target.sourceDocument &&
    !Object.keys(options.mapping ?? {}).length
  )
    issues.push("No verified cross-document link. Provide an explicit mapping.");
  const blocked = issues.length > 0 && (!options.allowCopy || !Object.keys(options.mapping ?? {}).length);
  const allowed = new Set(options.ids),
    wanted = new Set(options.fields ?? editable);
  const changes: Change[] = [],
    conflicts: Change[] = [],
    retained: Change[] = [],
    copies: string[] = [],
    replay: string[] = [],
    fresh: string[] = [];
  const done = new Set(options.completed),
    tolerance = options.tolerance ?? 0.001;
  const targets = new Map<string, Item>(),
    impact = new Set<string>();
  const fields = editable.filter((f) => wanted.has(f));
  const typed = (n: Item, k: Field, d: Snapshot) => {
    if (k === "asset" && n.asset) return d.assets[n.asset]?.digest ?? n.asset;
    return attr(n, k);
  };
  for (const n of source.nodes) {
    if (allowed.size && !allowed.has(n.id)) continue;
    const old = previous.by.get(n.id),
      tid = m.pairs.get(n.id),
      t = tid ? m.b.by.get(tid) : undefined;
    if (!t) {
      if (!old) fresh.push(n.id);
      continue;
    }
    const before = other?.by.get(t.id);
    if (!old || (other && !before)) {
      conflicts.push({
        source: n.id,
        target: t.id,
        field: "identity",
        from: t.name,
        to: n.name,
        reason: "not present in baseline",
      });
      continue;
    }
    for (const f of fields) {
      const incoming = typed(n, f, source),
        actual = typed(t, f, target),
        last = typed(old, f, base),
        theirs = before ? typed(before, f, targetBase!) : last;
      if (equivalent(f, incoming, actual, tolerance)) {
        if (!equivalent(f, incoming, last, tolerance)) replay.push(n.id + "." + f);
        continue;
      }
      const updated = !equivalent(f, incoming, last, tolerance),
        peer = !equivalent(f, actual, theirs, tolerance);
      const c: Change = { source: n.id, target: t.id, field: f, from: attr(t, f), to: attr(n, f) };
      const key = n.id + "." + f,
        choice = options.choices?.[key] ?? options.ownership?.[f] ?? (peer ? "review" : "source");
      if (!updated) {
        if (peer) retained.push({ ...c, reason: "target-only" });
        continue;
      }
      if (done.has(key)) {
        conflicts.push({ ...c, reason: "checkpoint no longer matches target" });
        continue;
      }
      if (choice === "target") {
        retained.push({ ...c, reason: "keep target" });
        continue;
      }
      if (choice === "copy") {
        copies.push(key);
        continue;
      }
      if (choice === "review" || blocked || (options.allowCopy && issues.length && !options.mapping?.[n.id])) {
        conflicts.push({ ...c, reason: blocked ? "relink copy" : peer ? "both changed" : "approval required" });
        continue;
      }
      if (c.to === null && !["fill", "stroke", "asset"].includes(f)) {
        conflicts.push({ ...c, reason: "unsupported field reset" });
        continue;
      }
      if (f === "asset" && n.asset && !source.assets[n.asset]?.data) {
        conflicts.push({ ...c, reason: "image data not available" });
        continue;
      }
      if (
        (f === "text" || ["family", "style", "size", "lineHeight", "tracking"].includes(f)) &&
        t.kind !== "TEXT"
      ) {
        conflicts.push({ ...c, reason: "incompatible target type" });
        continue;
      }
      changes.push(c);
      targets.set(t.id, { ...(targets.get(t.id) ?? t), [f]: c.to ?? undefined });
      const root = m.b.board.get(t.id);
      if (root) impact.add(root);
    }
  }
  const removed = base.nodes
    .filter((n) => !m.a.by.has(n.id) && (!allowed.size || allowed.has(n.id)))
    .map((n) => ({
      id: n.id,
      target: options.mapping?.[n.id] ?? m.reverse.get(n.id)?.[0] ?? (m.b.by.has(n.id) ? n.id : undefined),
      reason: source.partial ? "scope-or-access-change" : "absent-in-source",
      action: "review-only",
    }));
  const projected = { ...target, nodes: target.nodes.map((n) => targets.get(n.id) ?? n) };
  const risks = cropRisks(projected).filter((r) => targets.has(r.id) || (r.other && targets.has(r.other)));
  for (const c of changes)
    if (c.field === "text") {
      const t = m.b.by.get(c.target)!;
      const chars = Array.from(String(c.to)).reduce((s, k) => s + (k.charCodeAt(0) > 255 ? 1 : 0.55), 0);
      if (t.box !== "WIDTH_AND_HEIGHT" && chars * (t.size ?? 14) > t.width + 1)
        risks.push({ id: t.id, kind: "possible-wrap" });
    }
  const inverse = changes
    .slice()
    .reverse()
    .flatMap((c) => {
      if (c.field === "asset" && c.from && !target.assets[String(c.from)]?.data) return [];
      return [
        {
          ...c,
          source: c.source,
          target: c.target,
          from: c.to,
          to: c.from,
          reason: "revert only if current equals applied",
        },
      ];
    });
  const impactedMasters = new Set<string>();
  for (const id of targets.keys()) {
    let ancestor = m.b.by.get(id);
    while (ancestor) {
      if (ancestor.kind === "COMPONENT") impactedMasters.add(ancestor.id);
      ancestor = ancestor.parent ? m.b.by.get(ancestor.parent) : undefined;
    }
  }
  const assetDigests = changes
    .filter((c) => c.field === "asset")
    .map((c) => [source.assets[String(c.to)]?.digest, target.assets[String(c.from)]?.digest]);
  const batch = fingerprint({
    source: source.id,
    target: target.id,
    sourceVersion: source.version,
    targetVersion: target.version,
    changes,
    conflicts,
    copies,
    assetDigests,
    copySnapshot: copies.length ? fingerprint(source) : undefined,
    blocked,
    issues,
    risks,
  });
  return {
    batch,
    source: source.id,
    target: target.id,
    sourceVersion: source.version,
    targetVersion: target.version,
    issues,
    blocked,
    changes,
    conflicts,
    retained,
    removed,
    copies,
    fresh,
    replay,
    unmatched: m.missing,
    candidates: m.candidates,
    affected: [...impact],
    dependentInstances: target.nodes.filter((n) => n.main && impactedMasters.has(n.main)).map((n) => n.id),
    risks,
    inverse,
    irreversible: changes.length - inverse.length,
    checkpoint: { batch, expected: changes.map((c) => c.source + "." + c.field), verifiedNoOps: replay },
    mapping: Object.fromEntries(m.pairs),
  };
}
