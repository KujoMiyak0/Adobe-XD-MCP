import { indexDoc, equalValue, type Item, type Snapshot, type Feedback } from "./model.js";
import { match } from "./sync.js";
import { countBy } from "./scope.js";
import { compareFlows } from "./prototype.js";
import { figmaLink } from "./rest.js";
import { themes, resolveVariables } from "./design.js";
import { fingerprint } from "./files.js";
import { intersects, pointAt } from "./geometry.js";

export type Issue = {
  type: string;
  source: string;
  target?: string;
  field: string;
  expected: unknown;
  actual: unknown;
  cause: string;
  test: string;
  level: "high" | "review";
  path: string;
  url?: string;
};
const guidance: Record<string, [string, string]> = {
  geometry: [
    "Coordinate rounding, auto layout or a changed parent",
    "Compare parent bounds and retry with absolute layout.",
  ],
  font: [
    "Missing font, weight substitution or estimated metrics",
    "Load the original face and compare glyph bounds and line count.",
  ],
  text: [
    "A copy change, missing glyph or split text range",
    "Compare Unicode code points and explicit line endings.",
  ],
  style: [
    "Mode, opacity, channel or effect conversion",
    "Render the node over the same opaque background in both modes.",
  ],
  structure: [
    "Missing link or flattened object",
    "Check the source mapping before accepting a raster replacement.",
  ],
  asset: ["Missing original or image crop", "Check binary digest and crop matrix separately."],
  export: ["Format, filename or scale changed", "Compare 1x and requested export settings."],
  theme: ["Unbound property, alias or wrong mode", "Inspect the resolved fill and retest Light/Dark separately."],
  prototype: [
    "Lost connection or changed trigger",
    "Run the interaction from every caller. Static graphs cannot prove hit testing.",
  ],
};
const numeric = ["x", "y", "width", "height", "radii", "matrix", "strokeWidth"] as const;
const styles = [
  "fill",
  "stroke",
  "effects",
  "gradient",
  "blend",
  "dashes",
  "alignStroke",
  "visible",
  "opacity",
  "locked",
] as const;
const typography = [
  "family",
  "style",
  "size",
  "tracking",
  "lineHeight",
  "align",
  "baseline",
  "box",
  "runs",
] as const;
export function compare(a: Snapshot, b: Snapshot, mapping?: Record<string, string>, tolerance = 0.5) {
  const m = match(a, b, mapping),
    issues: Issue[] = [],
    arranged: Issue[] = [],
    unmeasured: { source: string; target: string; field: string; reason: string }[] = [];
  function record(n: Item, t: Item | undefined, type: string, field: string, expected: unknown, actual: unknown) {
    const [cause, test] = guidance[type];
    const organized =
      a.origin === "xd" &&
      b.origin === "figma" &&
      n.role === "definition" &&
      t?.kind === "COMPONENT" &&
      t.source === n.id &&
      (["x", "y"].includes(field) || (field === "name" && t.name.startsWith("State=")));
    (organized ? arranged : issues).push({
      type,
      source: n.id,
      target: t?.id,
      field,
      expected: expected ?? null,
      actual: actual ?? null,
      cause,
      test,
      level: ["structure", "text", "prototype"].includes(type) ? "high" : "review",
      path: m.a.path(n.id),
      url: b.origin === "figma" && t && !/^(offline|local)-/.test(b.id) ? figmaLink(b.id, t.id) : undefined,
    });
  }
  const stats: Record<string, { total: number; native: number; unknown: number; raster: number }> =
    Object.create(null);
  for (const n of a.nodes) {
    const t = m.b.by.get(m.pairs.get(n.id) ?? "");
    const r = (stats[n.kind] ??= { total: 0, native: 0, unknown: 0, raster: 0 });
    r.total++;
    if (!t) {
      r.unknown++;
      record(n, undefined, "structure", "missing", n.kind, null);
      continue;
    }
    if (t.fallback || (n.kind !== "RECTANGLE" && t.kind === "RECTANGLE" && t.asset && !n.asset)) r.raster++;
    else if (t.kind === n.kind) r.native++;
    else r.unknown++;
    if (n.kind !== t.kind) record(n, t, "structure", "kind", n.kind, t.kind);
    if (n.parent && m.pairs.get(n.parent) !== t.parent)
      record(n, t, "structure", "parent", m.pairs.get(n.parent), t.parent);
    if (n.name !== t.name) record(n, t, "structure", "name", n.name, t.name);
    if (n.text !== t.text) {
      const x = Array.from(n.text ?? ""),
        y = Array.from(t.text ?? "");
      let i = 0;
      while (i < x.length && x[i] === y[i]) i++;
      record(
        n,
        t,
        "text",
        "character " + i,
        {
          portion: x.slice(Math.max(0, i - 11), i + 18).join(""),
          character: x[i],
          code: x[i]?.codePointAt(0),
          length: x.length,
          lines: n.text?.split("\n").length,
        },
        {
          portion: y.slice(Math.max(0, i - 11), i + 18).join(""),
          character: y[i],
          code: y[i]?.codePointAt(0),
          length: y.length,
          lines: t.text?.split("\n").length,
        }
      );
    }
    for (const [kind, fields] of [
      ["geometry", numeric],
      ["font", typography],
      ["style", styles],
    ] as const) {
      if (kind === "font" && n.kind !== "TEXT") continue;
      for (const f of fields) {
        const def =
          f === "visible"
            ? true
            : f === "opacity"
              ? 1
              : f === "locked"
                ? false
                : f === "matrix"
                  ? [1, 0, 0, 1]
                  : f === "blend"
                    ? "NORMAL"
                    : undefined;
        if (f === "baseline" && (n.baseline === undefined || t.baseline === undefined)) {
          unmeasured.push({
            source: n.id,
            target: t.id,
            field: f,
            reason: "Both measured baselines are required. Confirm with a same-scale render.",
          });
          continue;
        }
        const value = (item: Item) => {
          if (f === "radii") return item.radii?.length === 4 ? item.radii : Array(4).fill(item.radii?.[0] ?? 0);
          if (f === "alignStroke") return item.stroke ? (item.alignStroke ?? "CENTER") : undefined;
          if (f === "height" && item.viewport) return Math.min(item.viewport, item.height);
          return item[f] ?? def;
        };
        const x = value(n),
          y = value(t);
        if (!equalValue(x, y, kind === "geometry" && f !== "matrix" ? tolerance : 0.001))
          record(n, t, kind, f, x, y);
      }
    }
    if (n.parent && t.parent && m.pairs.get(n.parent) === t.parent) {
      const siblings = m.a.kids.get(n.parent) ?? [];
      const prev = siblings[siblings.indexOf(n) - 1],
        other = prev ? m.b.by.get(m.pairs.get(prev.id) ?? "") : undefined;
      if (prev && other && other.parent === t.parent) {
        const axis =
          n.x >= prev.x + prev.width && n.y < prev.y + prev.height && prev.y < n.y + n.height
            ? "x"
            : n.y >= prev.y + prev.height && n.x < prev.x + prev.width && prev.x < n.x + n.width
              ? "y"
              : null;
        if (axis) {
          const measure = axis === "x" ? "width" : "height",
            before = n[axis] - prev[axis] - prev[measure],
            after = t[axis] - other[axis] - other[measure];
          if (Math.abs(before - after) > tolerance) record(n, t, "geometry", "gap-" + axis, before, after);
        }
      }
    }
    if (n.asset || t.asset) {
      const src = n.asset ? (a.assets[n.asset]?.digest ?? n.asset) : null,
        dst = t.asset ? (b.assets[t.asset]?.digest ?? t.asset) : null;
      if (src !== dst) record(n, t, "asset", "digest", src, dst);
      if (!equalValue(n.crop, t.crop, 0.001) || n.fit !== t.fit)
        record(n, t, "asset", "crop", [n.fit, n.crop], [t.fit, t.crop]);
    }
    if (!equalValue(n.export ?? [], t.export ?? [])) record(n, t, "export", "settings", n.export, t.export);
  }
  const flow = compareFlows(a, b, mapping);
  const allWires = new Map(a.wires.map((w) => [w.id, w]));
  for (const key of [...flow.missing, ...flow.changed.map((c) => c.id)]) {
    const w = allWires.get(key);
    const n = w ? m.a.by.get(w.source) : undefined;
    if (n && w)
      record(n, m.b.by.get(m.pairs.get(n.id) ?? ""), "prototype", w.id, [w.trigger, w.action, w.to], null);
  }
  for (const detail of [...flow.timing, ...flow.behavior]) {
    const w = allWires.get(detail.wire),
      n = w ? m.a.by.get(w.source) : undefined;
    if (n) record(n, m.b.by.get(m.pairs.get(n.id) ?? ""), "prototype", detail.wire, detail.expected, detail.actual);
  }
  const bindingProblems: {
    source: string;
    target?: string;
    mode: string;
    expected: string;
    actual: unknown;
    problem: string;
  }[] = [];
  const resolved = new Map<string, Map<string, unknown>>();
  for (const mode of ["Light", "Dark"]) {
    const rows = resolveVariables(b, mode).bindings.filter((row) => row.property === "fills");
    resolved.set(mode, new Map(rows.map((row) => [row.id, "value" in row ? row.value : undefined])));
  }
  const t = themes(a);
  for (const token of t.tokens) {
    for (let j = 0; j < token.ids.length; j += 2) {
      const target = m.pairs.get(token.ids[j]);
      for (const mode of ["Light", "Dark"]) {
        const expected = mode === "Light" ? token.light : token.dark;
        const id = token.ids[j + (mode === "Light" ? 0 : 1)],
          other = m.pairs.get(id);
        const mapped = target ? resolved.get(mode)?.get(target) : undefined;
        const actual = mapped ?? (other ? m.b.by.get(other)?.fill : undefined);
        if (actual !== expected || (!mapped && a.origin !== b.origin))
          bindingProblems.push({
            source: id,
            target: other ?? target,
            mode,
            expected,
            actual,
            problem: actual !== expected ? "unmatched color" : "literal or variable unavailable",
          });
      }
    }
  }
  // A divergent pair must stay out of automatic token creation, but every visible source layer still needs review.
  const considered = new Set(t.tokens.flatMap((token) => token.ids));
  for (const pair of t.pairs)
    for (const [mode, root] of [
      ["Light", pair.light],
      ["Dark", pair.dark],
    ] as const) {
      for (const n of m.a.branch(root)) {
        const id = m.pairs.get(n.id),
          dst = m.b.by.get(id ?? "");
        const problem = !dst
          ? "missing theme layer"
          : n.text !== dst.text
            ? "theme text mismatch"
            : !considered.has(n.id) && n.fill && n.fill !== dst.fill
              ? "unmatched color"
              : null;
        if (problem)
          bindingProblems.push({
            source: n.id,
            target: id,
            mode,
            expected: problem === "theme text mismatch" ? (n.text ?? "") : (n.fill ?? n.name),
            actual: problem === "theme text mismatch" ? dst?.text : dst?.fill,
            problem,
          });
      }
    }
  const exportNames = new Map<string, string[]>();
  for (const node of b.nodes)
    for (const spec of node.export ?? []) {
      const name = node.name + (spec.suffix ?? "") + "@" + spec.scale + "." + spec.format;
      const ids = exportNames.get(name) ?? [];
      ids.push(node.id);
      exportNames.set(name, ids);
    }
  return {
    summary: {
      source: a.id,
      target: b.id,
      incompatible: m.incompatible,
      matched: m.pairs.size,
      sourceCount: a.nodes.length,
      targetCount: b.nodes.length,
      extra: m.extra.length,
      missing: m.missing.length,
      sourceTypes: countBy(a.nodes, (n) => n.kind),
      targetTypes: countBy(b.nodes, (n) => n.kind),
      issues: countBy(issues, (i) => i.type),
      editable: stats,
      themeProblems: bindingProblems.length,
      arranged: arranged.length,
      unmeasured: unmeasured.length,
      sourceWires: a.wires.length,
      targetWires: b.wires.length,
      verifiedInPlayer: false,
    },
    issues,
    arranged,
    unmeasured,
    flow,
    bindingProblems,
    missing: m.missing,
    extra: m.extra,
    candidates: m.candidates,
    duplicates: m.ambiguous,
    mapping: a.nodes.map((n) => {
      const target = m.pairs.get(n.id),
        allTargets = [...new Set([...(m.reverse.get(n.id) ?? []), ...(target ? [target] : [])])];
      return {
        source: n.id,
        target,
        sourceName: n.name,
        targetName: target ? m.b.by.get(target)?.name : undefined,
        allTargets,
        state: target ? "linked" : allTargets.length ? "ambiguous" : "unmapped",
        names: allTargets.map((id) => m.b.by.get(id)?.name),
      };
    }),
    exportCollisions: [...exportNames].filter(([, ids]) => ids.length > 1).map(([name, ids]) => ({ name, ids })),
  };
}
export function review(
  source: Snapshot,
  xd?: Snapshot,
  previous: Feedback[] = [],
  mapping: Record<string, string> = {}
) {
  const ix = indexDoc(source),
    other = xd ? match(source, xd, mapping) : undefined;
  const previousBy = new Map(previous.map((note) => [note.id, note])),
    threads = new Map(source.comments?.map((c) => [c.id, c]));
  const comments = (source.comments ?? []).map((c) => {
    const parent = threads.get(c.parent ?? ""),
      prior = previousBy.get(c.id);
    let node = c.node ?? parent?.node;
    if (!node && c.position) {
      const p = c.position;
      const boards = ix.boards.filter(
        (b) => b.x <= p.x && p.x <= b.x + b.width && b.y <= p.y && p.y <= b.y + b.height
      );
      if (boards.length === 1) node = boards[0].id;
    }
    const field = /字重|字号|font|排版/.test(c.message)
      ? "font"
      : /颜色|color|colour|配色/.test(c.message)
        ? "fill"
        : /文案|文字|copy|text/.test(c.message)
          ? "text"
          : /间距|位置|移动|spacing/.test(c.message)
            ? "bounds"
            : "manual";
    const target = node ? other?.pairs.get(node) : undefined;
    return {
      id: c.id,
      thread: c.parent ?? c.id,
      message: c.message,
      node,
      target,
      location: node ? ix.path(node) : null,
      xdPath: other && target ? other.b.path(target) : undefined,
      state:
        c.resolved || parent?.resolved ? "resolved" : prior?.resolved ? "reopened" : !prior ? "new" : "pending",
      unlocated: !node || !ix.by.has(node) || (!!xd && !target),
      field,
      acceptance:
        field === "manual"
          ? "Confirm requirement with reviewer"
          : "Review " + field + " on both linked layers after applying the approved change",
      link: node ? figmaLink(source.id, node) : undefined,
    };
  });
  const groups = new Map<string, string[]>();
  for (const row of comments)
    if (row.node && row.state !== "resolved") {
      const key = row.node + "." + row.field;
      const ids = groups.get(key) ?? [];
      ids.push(row.id);
      groups.set(key, ids);
    }
  return {
    comments,
    needsReview: [...groups].filter(([, ids]) => ids.length > 1),
    unseen: previous.filter((c) => !threads.has(c.id)).map((c) => c.id),
    summary: countBy(comments, (c) => c.state),
    snapshot: fingerprint(comments),
  };
}

export function roundTrip(
  source: Snapshot,
  via: Snapshot,
  returned: Snapshot,
  finalMap?: Record<string, string>,
  viaMap?: Record<string, string>,
  tolerance = 0.5
) {
  const outbound = compare(source, via, viaMap, tolerance),
    back = compare(source, returned, finalMap, tolerance);
  const key = (issue: Issue) =>
    JSON.stringify([issue.source, issue.type, issue.type === "text" ? "text" : issue.field]);
  const prior = new Map(outbound.issues.map((i) => [key(i), i]));
  const issues = back.issues.map((i) => {
    const earlier = prior.get(key(i));
    prior.delete(key(i));
    return {
      ...i,
      stage: !earlier ? "return-only" : equalValue(i.actual, earlier.actual) ? "outbound" : "changed-again",
      via: earlier?.actual,
    };
  });
  return {
    issues,
    summary: {
      outbound: outbound.issues.length,
      returned: issues.length,
      byStage: countBy(issues, (i) => i.stage),
      resolvedSinceExport: prior.size,
      mappedOnReturn: back.summary.matched,
      mappedOutbound: outbound.summary.matched,
    },
  };
}

export function nameHistory(source: Snapshot, versions: Snapshot[], mapping?: Record<string, string>) {
  const rows = new Map(
    source.nodes.map((n) => [
      n.id,
      {
        source: n.id,
        original: n.name,
        history: [] as {
          file: string;
          version?: string;
          captured?: string;
          names: { id: string; name: string }[];
        }[],
      },
    ])
  );
  for (const [i, target] of versions.entries()) {
    const m = match(source, target, i === versions.length - 1 ? mapping : undefined);
    for (const n of source.nodes) {
      const id = m.pairs.get(n.id),
        ids = new Set([...(m.reverse.get(n.id) ?? []), ...(id ? [id] : [])]);
      const names = [...ids].map((id) => ({ id, name: m.b.by.get(id)!.name }));
      const series = rows.get(n.id)!.history;
      if (!series.length || target.id !== series.at(-1)?.file || !equalValue(series.at(-1)?.names, names)) {
        series.push({ file: target.id, version: target.version, captured: target.captured, names });
      }
    }
  }
  return [...rows.values()].filter(
    (r) =>
      r.history.length > 1 ||
      r.history.some((v) => v.names.length > 1 || v.names.some((n) => n.name !== r.original))
  );
}

export function attributeRegion(
  source: Snapshot,
  target: Snapshot,
  board: string,
  area: { x: number; y: number; width: number; height: number },
  pixels: { width: number; height: number },
  mapping?: Record<string, string>
) {
  const ix = indexDoc(source),
    root = ix.by.get(board);
  if (!root || root.parent || !root.width || !root.height)
    throw Error("Use a top-level source frame with nonzero dimensions.");
  const scale = pixels.width / root.width,
    actual = pixels.height / scale;
  if (Math.abs(actual - (root.viewport ?? root.height)) > 1 && Math.abs(actual - root.height) > 1)
    throw Error("Render aspect ratio does not match the frame or viewport. Review the crop.");
  const region = { x: area.x / scale, y: area.y / scale, width: area.width / scale, height: area.height / scale };
  const impacted = new Set<string>();
  for (const n of ix.branch(board).slice(1)) {
    const corners = [
      [0, 0],
      [n.width, 0],
      [0, n.height],
      [n.width, n.height],
    ].map(([x, y]) => {
      let p = { x, y },
        cur: Item | undefined = n;
      while (cur && cur.id !== board) {
        p = pointAt(cur, p);
        cur = cur.parent ? ix.by.get(cur.parent) : undefined;
      }
      return p;
    });
    const xs = corners.map((c) => c.x),
      ys = corners.map((c) => c.y),
      x = Math.min(...xs),
      y = Math.min(...ys);
    if (
      intersects(region, {
        x,
        y,
        width: Math.max(0.01, Math.max(...xs) - x),
        height: Math.max(0.01, Math.max(...ys) - y),
      })
    )
      impacted.add(n.id);
  }
  const report = compare(source, target, mapping);
  const evidence = report.issues.filter((i) => impacted.has(i.source) || i.source === board);
  const tests = evidence.map((i) => ({
    source: i.source,
    target: i.target,
    field: i.field,
    hypothesis: i.cause,
    test: i.test,
  }));
  return {
    region,
    scale,
    candidateCount: impacted.size,
    attributed: false,
    tests: tests.slice(0, 24),
    total: tests.length,
    note: tests.length
      ? "Property changes in the bounding region are hypotheses. Confirm each with a separate render."
      : "No matching property changes found. Verify rasterization, fonts, crop and export scale.",
  };
}
