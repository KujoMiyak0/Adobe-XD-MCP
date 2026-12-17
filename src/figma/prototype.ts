import { equalValue, indexDoc, type Snapshot, type Wire } from "./model.js";
import { match } from "./sync.js";
const actions = new Set(["NAVIGATE", "OVERLAY", "SWAP", "BACK", "CLOSE", "SCROLL_TO", "CHANGE_TO"]);
const triggers = new Set([
  "ON_CLICK",
  "ON_HOVER",
  "ON_PRESS",
  "ON_DRAG",
  "AFTER_TIMEOUT",
  "ON_KEY_DOWN",
  "MOUSE_ENTER",
  "MOUSE_LEAVE",
  "MOUSE_DOWN",
  "MOUSE_UP",
]);
export function unsupported(w: Wire, hasDestination: boolean) {
  if (w.enabled === false) return "disabled";
  if (!actions.has(w.action)) return "unsupported action " + w.action;
  if (!triggers.has(w.trigger)) return "unsupported trigger " + w.trigger;
  if (w.trigger === "ON_KEY_DOWN" && !w.key?.length) return "missing key";
  if (!["BACK", "CLOSE"].includes(w.action) && !hasDestination) return "missing destination";
  return w.reason;
}
export function prototype(
  doc: Snapshot,
  entries = doc.starts,
  marks: Record<string, "passed" | "failed" | "untested"> = {}
) {
  const ix = indexDoc(doc),
    outgoing = new Map<string, string[]>(),
    route = new Map<string, { parent?: string; wire?: string; depth: number }>();
  const motion = new Map<string, ReturnType<typeof layerRisks>>();
  function layerRisks(left: string, right: string) {
    const a = ix.branch(left).slice(1),
      b = ix.branch(right).slice(1);
    const k = (n: (typeof a)[number]) => n.kind + "|" + n.name;
    const count = new Map<string, number>();
    for (const n of b) count.set(k(n), (count.get(k(n)) ?? 0) + 1);
    return {
      sourceLayers: a.length,
      targetLayers: b.length,
      matchedNames: a.filter((n) => count.get(k(n)) === 1).length,
      ambiguousOrMissing: a
        .filter((n) => count.get(k(n)) !== 1)
        .map((n) => n.id)
        .slice(0, 20),
      vectorOrMask: [...a, ...b]
        .filter((n) => n.mask || n.kind === "VECTOR" || n.booleanOp)
        .map((n) => n.id)
        .slice(0, 20),
      check: "Verify matching layer paths, vector contours and masks during playback.",
    };
  }
  const decisions = doc.wires.map((w) => {
    const from = ix.board.get(w.source),
      to = ix.board.get(w.to ?? "");
    const reason = !from ? "source absent" : unsupported(w, !!to);
    if (!reason && from && to && ["NAVIGATE", "OVERLAY", "SWAP"].includes(w.action)) {
      const ids = outgoing.get(from) ?? [];
      ids.push(w.id);
      outgoing.set(from, ids);
    }
    let animation;
    if (from && to && /(auto|smart)[-_ ]?animat/i.test(w.transition ?? "")) {
      const pair = from + "→" + to;
      if (!motion.has(pair)) motion.set(pair, layerRisks(from, to));
      animation = motion.get(pair);
    }
    return {
      ...w,
      from,
      animation,
      boardTo: to,
      sourcePath: ix.path(w.source),
      targetPath: w.to ? ix.path(w.to) : "",
      reason,
      manual: reason
        ? "Inspect source and choose manual substitute: " + reason
        : "XD Prototype: " +
          ix.path(w.source) +
          " → " +
          w.trigger +
          " / " +
          w.action +
          " " +
          (w.to ? ix.path(w.to) : "") +
          " (" +
          (w.duration ?? 0) +
          "s, " +
          (w.transition ?? "none") +
          ")",
      verifiedInPlayer: false,
    };
  });
  const byId = new Map(decisions.map((w) => [w.id, w]));
  const queue = [...new Set(entries)].filter((id) => ix.by.has(id));
  for (const id of queue) route.set(id, { depth: 0 });
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    for (const k of outgoing.get(id) ?? []) {
      const w = byId.get(k)!;
      if (w.boardTo && !route.has(w.boardTo)) {
        route.set(w.boardTo, { parent: id, wire: w.id, depth: route.get(id)!.depth + 1 });
        queue.push(w.boardTo);
      }
    }
  }
  const tests = decisions
    .filter((w) => w.enabled !== false)
    .map((w) => {
      const steps: string[] = [];
      let p = w.from;
      for (let depth = 0; p && depth < 128; depth++) {
        const step = route.get(p);
        if (!step?.wire) break;
        steps.unshift(step.wire);
        p = step.parent;
      }
      return {
        id: w.id,
        entry: p,
        steps: [...steps, w.id],
        expected: w.to ?? w.action,
        reachable: route.has(w.from ?? ""),
        test:
          w.action === "OVERLAY"
            ? "open → close → reopen"
            : w.action === "BACK"
              ? "repeat from each caller"
              : w.action === "CLOSE"
                ? "check underlying frame"
                : "confirm destination and theme",
        status: marks[w.id] ?? "untested",
        evidence: marks[w.id] ? "manual" : "none",
      };
    });
  const unknown = Object.keys(marks).filter((id) => !byId.has(id));
  if (unknown.length) throw Error("Review contains unknown wire IDs: " + unknown.slice(0, 5).join(", "));
  return {
    entries,
    decisions,
    tests,
    reachable: [...route.keys()],
    unreached: ix.boards.filter((n) => !route.has(n.id)).map((n) => n.id),
    skipped: decisions.filter((w) => w.reason),
    explicitEntries: entries.length > 0,
  };
}
export function compareFlows(left: Snapshot, right: Snapshot, mapping?: Record<string, string>) {
  const m = match(left, right, mapping);
  const targetWires = new Map<string, Wire[]>();
  for (const w of right.wires)
    if (w.enabled !== false) {
      const q = targetWires.get(w.source) ?? [];
      q.push(w);
      targetWires.set(w.source, q);
    }
  const missing = [],
    changed = [],
    timing = [],
    behavior = [];
  const transition = (w: Wire) => {
    const name = w.transition?.toUpperCase().replace(/[- ]/g, "_") ?? "NONE";
    if ((!w.duration && w.duration !== undefined) || ["NONE", "INSTANT"].includes(name)) return "NONE";
    if (["AUTO_ANIMATE", "AUTO_ANIMATION", "SMART_ANIMATE"].includes(name)) return "SMART_ANIMATE";
    if (["FADE", "CROSS_FADE", "DISSOLVE"].includes(name)) return "DISSOLVE";
    if (/^(SLIDE|MOVE)/.test(name)) return name.split("_")[0] + (name.includes("OUT") ? "_OUT" : "_IN");
    return name;
  };
  const duration = (w: Wire) => (transition(w) === "NONE" ? 0 : (w.duration ?? 0.3));
  const signature = (w: Wire) => ({
    transition: transition(w),
    key: w.key?.length ? w.key : undefined,
    position: w.action === "OVERLAY" ? w.position : undefined,
    preserve: !!w.preserve,
  });
  const matched = new Set<Wire>();
  for (const w of left.wires) {
    if (w.enabled === false) continue;
    const src = m.pairs.get(w.source),
      dest = w.to
        ? (m.pairs.get(w.to) ??
          (left.id === right.id && left.origin === right.origin && !m.a.by.has(w.to) ? w.to : undefined))
        : undefined;
    const list = src ? (targetWires.get(src) ?? []).filter((t) => !matched.has(t)) : [];
    const same = list.find(
      (t) => t.trigger === w.trigger && t.action === w.action && t.to === dest && (!w.to || dest)
    );
    if (same) {
      matched.add(same);
      if (!equalValue(signature(w), signature(same), 0.01))
        behavior.push({ wire: w.id, expected: signature(w), actual: signature(same) });
      if (Math.abs(duration(same) - duration(w)) > 0.005 || Math.abs((same.delay ?? 0) - (w.delay ?? 0)) > 0.005)
        timing.push({ wire: w.id, expected: [w.delay, w.duration], actual: [same.delay, same.duration] });
    } else if (list.length)
      changed.push({
        id: w.id,
        source: src,
        expected: dest,
        actual: list.map((q) => [q.trigger, q.action, q.to]),
        possibleThemeMismatch: list.some((q) => q.to && m.b.by.get(q.to)?.name.match(/_(Light|Dark)$/i)),
      });
    else missing.push(w.id);
  }
  const startMismatch = left.starts.filter((k) => !right.starts.includes(m.pairs.get(k) ?? ""));
  const a = prototype(left),
    b = prototype(right, right.starts.length ? right.starts : left.starts.flatMap((k) => m.pairs.get(k) ?? []));
  const reached = new Set(b.reachable);
  return {
    missing,
    changed,
    timing,
    behavior,
    startMismatch,
    extra: right.wires.filter((w) => w.enabled !== false && !matched.has(w)).map((w) => w.id),
    lostReachability: a.reachable.filter((k) => !reached.has(m.pairs.get(k) ?? "")),
    testedInPlayer: false,
  };
}
