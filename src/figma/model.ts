// Portable, data-only exchange format. Coordinates are relative to the parent.
// Keep this module free of Node APIs. The Figma sandbox uses the same checks.
export const FORMAT = "xd-figma/1" as const;
export type Origin = "xd" | "figma";
export type Point = { x: number; y: number };
export type Box = Point & { width: number; height: number };
export type Matrix = [number, number, number, number];
export type Gradient = {
  kind: "LINEAR" | "RADIAL" | "ANGULAR";
  stops: { position: number; color: string }[];
  from: Point;
  to: Point;
  transform?: number[][];
};
export type Run = {
  start: number;
  end: number;
  family?: string;
  style?: string;
  size?: number;
  fill?: string;
  tracking?: number;
  underline?: boolean;
  strike?: boolean;
};
export type Fx = {
  kind: "DROP_SHADOW" | "INNER_SHADOW" | "LAYER_BLUR" | "BACKGROUND_BLUR";
  x: number;
  y: number;
  radius: number;
  color?: string;
  spread?: number;
};
export type Axis = "HORIZONTAL" | "VERTICAL";
export type Layout = {
  axis: Axis;
  gap: number;
  pad: [number, number, number, number];
  distribute?: boolean;
  wrap?: boolean;
  hug?: boolean;
  excluded?: string[];
};
export type Item = Box & {
  id: string;
  name: string;
  kind: string;
  parent?: string;
  page?: string;
  section?: string;
  // reference to the original XD id. Figma instance children can share the same master.
  source?: string;
  ref?: string;
  inherited?: boolean;
  symbol?: string;
  state?: string;
  main?: string;
  role?: string;
  stateName?: string;
  overrides?: Record<string, string | boolean>;
  componentKey?: string;
  matrix?: Matrix;
  visible?: boolean;
  locked?: boolean;
  opacity?: number;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  alignStroke?: string;
  dashes?: number[];
  cap?: string;
  join?: string;
  radii?: number[];
  blend?: string;
  gradient?: Gradient;
  effects?: Fx[];
  path?: string;
  rule?: string;
  booleanOp?: string;
  mask?: boolean;
  clip?: boolean;
  asset?: string;
  fit?: string;
  crop?: number[][];
  text?: string;
  size?: number;
  family?: string;
  style?: string;
  lineHeight?: number;
  tracking?: number;
  align?: string;
  box?: string;
  runs?: Run[];
  baseline?: number;
  viewport?: number;
  fixed?: boolean;
  constraints?: [string, string];
  layout?: Layout;
  export?: { format: string; scale: number; suffix?: string }[];
  variable?: string;
  mode?: string;
  bindings?: Record<string, string>;
  repeat?: boolean;
  fallback?: string;
  note?: string;
  estimate?: boolean;
};
export type Wire = {
  id: string;
  source: string;
  to?: string;
  trigger: string;
  action: string;
  duration?: number;
  delay?: number;
  transition?: string;
  easing?: string;
  position?: Point;
  direction?: string;
  enabled?: boolean;
  preserve?: boolean;
  key?: number[];
  sourceBoard?: string;
  reason?: string;
};
export type ThemeToken = { name: string; light: string; dark: string; ids: string[] };
export type Variable = {
  id: string;
  name: string;
  values: Record<string, string | number | boolean | { alias: string }>;
};
export type Asset = {
  mime: string;
  bytes: number;
  data?: string;
  digest?: string;
  width?: number;
  height?: number;
};
export type Feedback = {
  id: string;
  node?: string;
  message: string;
  parent?: string;
  resolved?: boolean;
  position?: Point;
};
export type Snapshot = {
  format: typeof FORMAT;
  origin: Origin;
  id: string;
  name: string;
  version?: string;
  captured?: string;
  nodes: Item[];
  wires: Wire[];
  starts: string[];
  assets: Record<string, Asset>;
  warnings: string[];
  variables?: Variable[];
  comments?: Feedback[];
  pages?: { id: string; name: string }[];
  fonts?: string[];
  sourceDocument?: string;
  partial?: boolean;
  selection?: string[];
  expandedRefs?: number;
};
export type Settings = {
  strategy?: "editable" | "visual" | "reuse";
  pages?: "single" | "prefix" | "flow" | "section";
  splitBy?: string;
  placement?: "new-page" | "selection";
  fontMap?: Record<string, string>;
  chineseFont?: string;
  fallbackFont?: string;
  layouts?: Record<string, Layout>;
  keepAbsolute?: string[];
  stressWidths?: number[];
  stressText?: string;
  stressScale?: number;
  themes?: ThemeToken[];
  darkBoards?: string[];
  components?: boolean;
  interactions?: boolean;
  styles?: boolean;
  numericVariables?: boolean;
  review?: boolean;
  compareLayout?: boolean;
  overview?: boolean;
  library?: Record<string, string>;
  sets?: Record<string, string[]>;
  stateLinks?: boolean;
  conditional?: boolean;
  props?: Record<string, { name: string; kind: "TEXT" | "BOOLEAN" | "INSTANCE_SWAP" }>;
  fallbacks?: Record<string, string>;
  previews?: Record<string, string>;
  exports?: Record<string, NonNullable<Item["export"]>>;
  constraints?: Record<string, [string, string]>;
  offset?: Point;
  branch?: { source: string; variable: string; yes: string; no: string }[];
  recovery?: { batch: string; fileKey: string; roots: Record<string, string>; references: Record<string, string> };
  riskNotes?: string[];
};
export type Change = {
  source: string;
  target: string;
  field: string;
  from: unknown;
  to: unknown;
  reason?: string;
  priorImage?: string;
};
export type Package = {
  format: "xd-figma-package/1";
  document: Snapshot;
  settings: Settings;
  batch: string;
  updates?: Change[];
  target?: string;
  mapping?: Record<string, string>;
  dependencies?: string[];
  baseTargetName?: string;
  reviewNotes?: { source: string; message: string }[];
};
export function list<T>(v: unknown): T[] {
  return Array.isArray(v) ? v : [];
}
export function validId(v: unknown): v is string {
  return (
    typeof v === "string" &&
    v.length > 0 &&
    v.length <= 1024 &&
    !["__proto__", "prototype", "constructor"].includes(v)
  );
}
export const hexPattern = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;
export function checkSnapshot(d: Snapshot): Snapshot {
  if (
    !d ||
    d.format !== FORMAT ||
    !["xd", "figma"].includes(d.origin) ||
    !validId(d.id) ||
    typeof d.name !== "string" ||
    !Array.isArray(d.nodes) ||
    !Array.isArray(d.wires) ||
    !Array.isArray(d.starts) ||
    !Array.isArray(d.warnings) ||
    !d.assets ||
    typeof d.assets !== "object" ||
    d.nodes.length > 250000 ||
    d.wires.length > 300000
  )
    throw Error("Invalid or oversized snapshot. Expected xd-figma/1, XD or a Figma REST file.");
  const seen = new Map<string, number>();
  for (const n of d.nodes) {
    if (!n || !validId(n.id) || seen.has(n.id) || typeof n.name !== "string" || typeof n.kind !== "string")
      throw Error("Duplicate or invalid layer ID: " + n?.id);
    if (
      ![n.x, n.y, n.width, n.height].every((x) => Number.isFinite(x) && Math.abs(x) <= 10000000) ||
      n.width < 0 ||
      n.height < 0
    )
      throw Error("Invalid bounds: " + n.id);
    if (n.parent !== undefined && !seen.has(n.parent)) throw Error("Missing parent or invalid node order: " + n.id);
    const depth = n.parent ? (seen.get(n.parent) ?? 0) + 1 : 0;
    if (depth > 128) throw Error("Nested layers exceed 128 levels.");
    if (n.text !== undefined && (typeof n.text !== "string" || n.text.length > 1000000))
      throw Error("Invalid text: " + n.id);
    if (n.matrix && (!Array.isArray(n.matrix) || n.matrix.length !== 4 || !n.matrix.every(Number.isFinite)))
      throw Error("Invalid transform: " + n.id);
    for (const h of [n.fill, n.stroke])
      if (h !== undefined && !hexPattern.test(h)) throw Error("Invalid color: " + n.id);
    if (n.asset !== undefined && !validId(n.asset)) throw Error("Unsafe image identifier.");
    seen.set(n.id, depth);
  }
  for (const w of d.wires)
    if (!w || !validId(w.source) || typeof w.trigger !== "string" || typeof w.action !== "string")
      throw Error("Invalid prototype wire.");
  for (const id of Object.keys(d.assets))
    if (!validId(id) || !d.assets[id] || typeof d.assets[id].mime !== "string") throw Error("Invalid image entry.");
  return d;
}
export function indexDoc(doc: Snapshot) {
  const by = new Map<string, Item>(),
    kids = new Map<string, Item[]>(),
    board = new Map<string, string>(),
    roots: Item[] = [];
  for (const n of doc.nodes) {
    by.set(n.id, n);
    if (!n.parent) roots.push(n);
    else {
      let a = kids.get(n.parent);
      if (!a) {
        a = [];
        kids.set(n.parent, a);
      }
      a.push(n);
    }
    board.set(n.id, n.parent ? (board.get(n.parent) ?? n.parent) : n.id);
  }
  const boards = roots.filter((n) => n.role !== "definition");
  function branch(id: string): Item[] {
    const out: Item[] = [];
    function visit(k: string) {
      const n = by.get(k);
      if (n) out.push(n);
      for (const child of kids.get(k) ?? []) visit(child.id);
    }
    visit(id);
    return out;
  }
  function path(id: string) {
    const result: string[] = [];
    let n = by.get(id);
    while (n) {
      result.unshift(n.name);
      n = n.parent ? by.get(n.parent) : undefined;
    }
    return result.join(" / ");
  }
  return { by, kids, board, roots, boards, branch, path };
}
export const round = (value: number) => Math.round(value * 1000) / 1000;
export const bound = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));
export function emptyDoc(origin: Origin, id: string, name: string): Snapshot {
  return {
    format: FORMAT,
    origin,
    id,
    name,
    nodes: [],
    wires: [],
    starts: [],
    assets: Object.create(null),
    warnings: [],
  };
}
export function equalValue(a: unknown, b: unknown, tolerance = 0): boolean {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= tolerance;
  if (a == null && b == null) return true;
  if (a && b && typeof a === "object" && typeof b === "object") {
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const aa = a as Record<string, unknown>,
      bb = b as Record<string, unknown>;
    const keys = new Set([...Object.keys(aa), ...Object.keys(bb)]);
    for (const key of keys) if (!equalValue(aa[key], bb[key], tolerance)) return false;
    return true;
  }
  return a === b;
}
export function colorHex(r: number, g: number, b: number, a = 1, scale = 255): string {
  const part = (x: number, k: number) =>
    Math.round(bound(x * k, 0, 255))
      .toString(16)
      .padStart(2, "0");
  return ("#" + part(r, scale) + part(g, scale) + part(b, scale) + (a < 1 ? part(a, 255) : "")).toUpperCase();
}
export function coded(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}
