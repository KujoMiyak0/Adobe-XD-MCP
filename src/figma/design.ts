import {
  equalValue,
  indexDoc,
  round,
  type Item,
  type Layout,
  type Snapshot,
  type ThemeToken,
  type Variable,
} from "./model.js";
import { intersects } from "./geometry.js";
import { fingerprint } from "./files.js";
import { countBy } from "./scope.js";
const median = (ns: number[]) => (ns.length ? [...ns].sort((a, b) => a - b)[Math.floor(ns.length / 2)] : 0);
const norm = (s: string) =>
  s
    .replace(/[_/-](?:Light|Dark)(?=$|[_/ -])/gi, "")
    .trim()
    .toLowerCase();
const visible = (n: Item) => n.visible !== false && !n.mask && !n.fixed;
export function layouts(doc: Snapshot, skip: string[] = [], tolerance = 2) {
  const ix = indexDoc(doc),
    keep = new Set(skip);
  const suggested: Record<string, Layout> = Object.create(null),
    constraints: Record<string, [string, string]> = Object.create(null);
  const evidence: { id: string; reason: string; confidence: string; gap?: number }[] = [];
  for (const [id, children] of ix.kids) {
    const parent = ix.by.get(id)!;
    if (keep.has(id) || parent.kind === "INSTANCE" || parent.role === "definition" || parent.mask) continue;
    const background = (child: Item) =>
      child.kind === "RECTANGLE" &&
      Math.abs(child.width - parent.width) <= tolerance &&
      Math.abs(child.height - parent.height) <= tolerance &&
      Math.abs(child.x) <= tolerance &&
      Math.abs(child.y) <= tolerance;
    const inFlow = children.filter((n) => visible(n) && !keep.has(n.id) && !background(n));
    const excluded = children.filter((n) => !inFlow.includes(n)).map((n) => n.id);
    const button = inFlow.length === 1 && inFlow[0].kind === "TEXT" && children.some(background);
    if (!button && inFlow.length < 2) continue;
    if (inFlow.length > 2000) {
      evidence.push({ id, confidence: "manual", reason: "large container" });
      continue;
    }
    const classify = (horizontal: boolean) => {
      const x = horizontal ? "x" : "y",
        y = horizontal ? "y" : "x",
        size = horizontal ? "width" : "height",
        cross = horizontal ? "height" : "width";
      const gaps = inFlow.slice(1).map((n, i) => round(n[x] - inFlow[i][x] - inFlow[i][size]));
      const gap = median(gaps);
      const alignments = [0, 0.5, 1].map((f) => inFlow.map((q) => q[y] + q[cross] * f));
      const drift = Math.min(...alignments.map((v) => Math.max(...v) - Math.min(...v)));
      const err = Math.max(0, ...gaps.map((g) => Math.abs(g - gap)));
      return { gap, drift, err, ok: !gaps.some((g) => g < -tolerance) && drift <= tolerance && err <= tolerance };
    };
    const row = classify(true),
      col = classify(false),
      horizontal = row.ok;
    if (!row.ok && !col.ok && !parent.repeat) {
      evidence.push({ id, confidence: "manual", reason: "overlap, changed order or irregular spacing" });
      continue;
    }
    const chosen = horizontal ? row : col;
    const axis = parent.repeat || horizontal ? "HORIZONTAL" : "VERTICAL";
    const pad: [number, number, number, number] = [
      Math.min(...inFlow.map((n) => n.y)),
      parent.width - Math.max(...inFlow.map((n) => n.x + n.width)),
      parent.height - Math.max(...inFlow.map((n) => n.y + n.height)),
      Math.min(...inFlow.map((n) => n.x)),
    ];
    if (pad.some((p) => p < -tolerance)) {
      evidence.push({ id, reason: "out of bounds", confidence: "manual" });
      continue;
    }
    const distribute = axis === "HORIZONTAL" && inFlow.length === 2 && chosen.gap > parent.width * 0.18;
    suggested[id] = {
      axis,
      gap: round(Math.max(0, chosen.gap)),
      pad: pad.map((v) => round(Math.max(v, 0))) as Layout["pad"],
      excluded,
      distribute,
      wrap: parent.repeat,
      hug: button,
    };
    evidence.push({
      id,
      reason: parent.repeat
        ? "repeat grid"
        : button
          ? "button with background"
          : distribute
            ? "opposing edges"
            : axis.toLowerCase() + " stack",
      gap: chosen.gap,
      confidence: parent.repeat || inFlow.some((n) => n.estimate) ? "review" : "high",
    });
  }
  for (const n of doc.nodes) {
    const p = n.parent && ix.by.get(n.parent);
    if (!p) continue;
    const rule = (start: number, span: number, total: number) => {
      const end = total - start - span;
      return span > total * 0.8 && Math.abs(end - start) < tolerance * 3
        ? "STRETCH"
        : Math.abs(end - start) <= tolerance
          ? "CENTER"
          : end < start
            ? "MAX"
            : "MIN";
    };
    constraints[n.id] = [rule(n.x, n.width, p.width), rule(n.y, n.height, p.height)];
  }
  return { suggested, constraints, evidence };
}
export function responsive(doc: Snapshot) {
  const ix = indexDoc(doc),
    sets = new Map<string, Item[]>();
  for (const b of ix.boards) {
    const label = norm(b.name).replace(
      /[\s_-]+(?:\d{3,4}(?:x\d+)?|mobile|desktop|tablet|wide|narrow|窄屏|宽屏|横屏|竖屏)$/i,
      ""
    );
    const group = sets.get(label) ?? [];
    group.push(b);
    sets.set(label, group);
  }
  const predictions = [];
  for (const [key, group] of sets) {
    const ordered = group.sort((a, b) => a.width - b.width),
      a = ordered[0],
      b = ordered[ordered.length - 1];
    if (a.width === b.width) continue;
    const end = ix.branch(b.id).slice(1),
      byName = new Map(end.map((n) => [norm(n.name), n]));
    const rules = [];
    for (const n of ix.branch(a.id).slice(1)) {
      const t = byName.get(norm(n.name));
      const rule = !t
        ? "absent-or-renamed"
        : Math.abs(t.width - n.width - (b.width - a.width)) <= 2
          ? "fill"
          : Math.abs(t.x - n.x - (b.width - a.width)) <= 2
            ? "right"
            : Math.abs(t.width - n.width) <= 2
              ? "fixed"
              : "review";
      rules.push({
        source: n.id,
        target: t?.id,
        rule,
        wrap: !!t && t.height > n.height && n.kind === "TEXT",
        suggestedMin: n.width,
      });
    }
    predictions.push({ key, from: a.id, to: b.id, widths: ordered.map((q) => q.width), rules });
  }
  return predictions;
}
export function components(doc: Snapshot, target?: Snapshot) {
  const ix = indexDoc(doc),
    signatures = new Map<string, string>(),
    same = new Map<string, string[]>(),
    defs = doc.nodes.filter((n) => n.kind === "COMPONENT" || n.role === "definition");
  for (let i = doc.nodes.length - 1; i >= 0; i--) {
    const n = doc.nodes[i],
      children = ix.kids.get(n.id) ?? [];
    const sig = fingerprint([
      n.kind,
      Math.round(n.width),
      Math.round(n.height),
      n.size,
      n.radii,
      children.map((c) => [Math.round(c.x), Math.round(c.y), signatures.get(c.id)]),
    ]);
    signatures.set(n.id, sig);
    if (children.length >= 2) {
      const ids = same.get(sig) ?? [];
      ids.push(n.id);
      same.set(sig, ids);
    }
  }
  const targetDefs = target?.nodes.filter((n) => ["COMPONENT", "COMPONENT_SET"].includes(n.kind)) ?? [];
  const matches = defs.map((n) => ({
    id: n.id,
    symbol: n.symbol,
    state: n.state,
    name: n.name,
    candidates: targetDefs
      .map((t) => ({
        id: t.id,
        key: t.componentKey,
        score:
          (norm(t.name) === norm(n.name) ? 70 : 0) +
          (Math.abs(n.width - t.width) < 2 && Math.abs(n.height - t.height) < 2 ? 20 : 0) +
          (n.stateName && n.stateName === t.stateName ? 10 : 0),
      }))
      .filter((t) => t.score >= 20)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5),
  }));
  const instances = doc.nodes
    .filter((n) => n.kind === "INSTANCE")
    .map((n) => ({
      id: n.id,
      master: n.main,
      symbol: n.symbol,
      state: n.state,
      overrides: n.overrides,
      missing: !n.main || !ix.by.has(n.main),
      parent: n.parent,
    }));
  const repeat = [...same]
    .filter(([, v]) => v.length > 1)
    .map(([signature, ids]) => ({ signature, ids, count: ids.length }))
    .sort((a, b) => b.count - a.count);
  return { instances, definitions: matches, repeat };
}
function wireSig(group: Item[], links: Map<string, string[]>) {
  return group.flatMap((n) => links.get(n.id) ?? []).sort();
}
export function themes(doc: Snapshot) {
  const ix = indexDoc(doc),
    groups = new Map<string, { light: Item[]; dark: Item[] }>(),
    links = new Map<string, string[]>();
  for (const w of doc.wires) {
    const a = links.get(w.source) ?? [];
    a.push([w.trigger, w.action, norm(ix.by.get(w.to ?? "")?.name ?? "")].join("/"));
    links.set(w.source, a);
  }
  for (const b of ix.boards) {
    const m = /^(.*?)(?:[_ /-])(Light|Dark|浅色|深色|亮色|暗色)$/i.exec(b.name);
    if (!m) continue;
    const g = groups.get(m[1]) ?? { light: [] as Item[], dark: [] as Item[] };
    (/^(Light|浅色|亮色)$/i.test(m[2]) ? g.light : g.dark).push(b);
    groups.set(m[1], g);
  }
  const tokens = new Map<string, ThemeToken>(),
    ambiguous = [],
    pairs = [],
    map = new Map<string, Set<string>>();
  const colors: { id: string; target: string; light: string; dark: string; role: string }[] = [];
  for (const [name, g] of groups) {
    if (g.light.length !== 1 || g.dark.length !== 1) {
      ambiguous.push({ name, light: g.light.map((n) => n.id), dark: g.dark.map((n) => n.id) });
      continue;
    }
    const [l, r] = [g.light[0], g.dark[0]],
      a = ix.branch(l.id),
      b = ix.branch(r.id);
    const text = (nodes: Item[]) => nodes.flatMap((n) => (n.text ? [n.text] : [])).sort();
    const structure =
      a.length === b.length &&
      a.every(
        (n, i) => n.kind === b[i].kind && (ix.kids.get(n.id)?.length ?? 0) === (ix.kids.get(b[i].id)?.length ?? 0)
      );
    const directTextEqual = equalValue(text(a.filter((n) => !n.inherited)), text(b.filter((n) => !n.inherited)));
    const textEqual = equalValue(text(a), text(b)),
      wireEqual = equalValue(wireSig(a, links), wireSig(b, links));
    const geometry =
      structure &&
      a.every(
        (n, i) =>
          Math.abs(n.width - b[i].width) < 2 &&
          Math.abs(n.height - b[i].height) < 2 &&
          (!i || (Math.abs(n.x - b[i].x) < 2 && Math.abs(n.y - b[i].y) < 2))
      );
    pairs.push({
      name,
      light: l.id,
      dark: r.id,
      textEqual,
      directTextEqual,
      structure,
      geometry,
      wireEqual,
      review: !structure || !directTextEqual || !textEqual || !wireEqual || !geometry,
    });
    if (!structure || !textEqual || !directTextEqual || !geometry) continue;
    for (const [i, n] of a.entries()) {
      const t = b[i];
      if (!n.fill || !t.fill || n.asset || t.asset || n.gradient || t.gradient || n.text !== t.text) continue;
      const role =
        n.kind === "TEXT"
          ? "text"
          : n.kind === "FRAME" || (n.width > l.width * 0.8 && n.height > l.height * 0.6)
            ? "background"
            : n.height < 2
              ? "divider"
              : n.kind === "VECTOR"
                ? "icon"
                : "surface";
      colors.push({ id: n.id, target: t.id, light: n.fill, dark: t.fill, role });
      const set = map.get(n.fill) ?? new Set();
      set.add(t.fill);
      map.set(n.fill, set);
      const key = role + "/" + n.fill + "/" + t.fill;
      const token = tokens.get(key) ?? {
        name: role + "/" + n.fill.slice(1) + "-" + t.fill.slice(1),
        light: n.fill,
        dark: t.fill,
        ids: [] as string[],
      };
      token.ids.push(n.id, t.id);
      tokens.set(key, token);
    }
  }
  const exceptions = [...map]
    .filter(([, v]) => v.size > 1)
    .map(([color, v]) => ({ color, dark: [...v], examples: colors.filter((c) => c.light === color).slice(0, 12) }));
  return { pairs, ambiguous, tokens: [...tokens.values()], exceptions };
}
export function resolveVariables(doc: Snapshot, mode?: string) {
  const by = new Map<string, Variable>((doc.variables ?? []).map((v) => [v.id, v]));
  function resolve(id: string, chosen?: string) {
    let key = id;
    const chain: string[] = [];
    while (true) {
      if (chain.includes(key)) return { issue: "alias-cycle", chain: [...chain, key] };
      chain.push(key);
      const v = by.get(key);
      if (!v) return { issue: "missing-variable", chain };
      const keys = Object.keys(v.values),
        match =
          keys.find((k) => k.toLowerCase() === chosen?.toLowerCase()) ??
          (keys.length === 1 || !chosen ? keys[0] : undefined);
      if (!match) return { issue: "missing-mode", chain };
      const val = v.values[match];
      if (val && typeof val === "object") {
        key = val.alias;
        continue;
      }
      return { value: val, mode: match, chain };
    }
  }
  const bindings = doc.nodes
    .filter((n) => n.variable || n.fill || (n.bindings && Object.keys(n.bindings).length))
    .flatMap((n) => {
      const entries = Object.entries({ ...n.bindings, ...(n.variable ? { fills: n.variable } : {}) });
      if (!entries.length) return [{ id: n.id, property: "fills", issue: "literal", chain: [] as string[] }];
      return entries.map(([prop, id]) => ({ id: n.id, property: prop, ...resolve(id, mode ?? n.mode) }));
    });
  return { bindings, variables: [...by.values()].map((v) => ({ id: v.id, name: v.name, ...resolve(v.id, mode) })) };
}
export function fonts(doc: Snapshot, available: string[] = doc.fonts ?? []) {
  const usage = new Map<string, string[]>();
  for (const n of doc.nodes)
    if (n.kind === "TEXT") {
      for (const run of [n, ...(n.runs ?? [])]) {
        const f = (run.family ?? n.family ?? "(unknown)") + " / " + (run.style ?? n.style ?? "Regular");
        const a = usage.get(f) ?? [];
        if (a.at(-1) !== n.id) a.push(n.id);
        usage.set(f, a);
      }
    }
  return [...usage].map(([name, ids]) => ({
    name,
    ids,
    count: ids.length,
    available: available.length ? available.includes(name) : null,
  }));
}
export function cropRisks(doc: Snapshot) {
  const ix = indexDoc(doc),
    problems = [];
  for (const [p, children] of ix.kids) {
    const parent = ix.by.get(p)!;
    for (const [i, n] of children.entries()) {
      if (!visible(n)) continue;
      if (n.x < -1 || n.y < -1 || n.x + n.width > parent.width + 1 || n.y + n.height > parent.height + 1)
        problems.push({ id: n.id, kind: "outside" });
      if (i && children[i - 1].kind === "TEXT" && n.kind === "TEXT" && intersects(n, children[i - 1], 1))
        problems.push({ id: n.id, kind: "text-overlap", other: children[i - 1].id });
    }
  }
  return problems;
}
export function typography(doc: Snapshot) {
  const text = doc.nodes.filter((n) => n.text !== undefined);
  return {
    scale: countBy(text, (n) => [n.family, n.style, n.size, n.lineHeight].join(" / ")),
    rows: text.map((n) => ({
      id: n.id,
      family: n.family,
      style: n.style,
      size: n.size,
      trackingPercent: n.tracking,
      letterSpacingPx: n.size ? round(((n.tracking ?? 0) * n.size) / 100) : null,
      lineHeightPx: n.lineHeight,
      lineHeightPercent: n.lineHeight && n.size ? round((n.lineHeight / n.size) * 100) : null,
      estimated: n.estimate,
      rangeCount: n.runs?.length ?? 0,
      box: n.box,
    })),
  };
}
