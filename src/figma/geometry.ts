import svgpath from "svgpath";
import { round, type Box, type Item, type Point } from "./model.js";

// Keep raw vector geometry editable. Convert arcs, smooth curves and relative commands
// into the subset accepted by vectorPaths. Include interior extrema in the local bounds.
export function vectorGeometry(raw: string) {
  if (!raw || raw.length > 2000000) throw Error("Invalid or oversized path.");
  const p = svgpath(raw).abs().unshort().unarc();
  if ((p as unknown as { err: string }).err) throw Error("Invalid vector path.");
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity;
  const ops: { key: string; coords: number[] }[] = [];
  const add = (x: number, y: number) => {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  };
  function roots(a: number, b: number, c: number, d: number) {
    const f = -a + 3 * b - 3 * c + d,
      g = 2 * (a - 2 * b + c),
      h = b - a;
    if (Math.abs(f) < 1e-10) return Math.abs(g) < 1e-10 ? [] : [-h / g];
    const disc = g * g - 4 * f * h;
    return disc < 0 ? [] : [(-g + Math.sqrt(disc)) / (2 * f), (-g - Math.sqrt(disc)) / (2 * f)];
  }
  const cubic = (a: number, b: number, c: number, d: number, t: number) =>
    a * (1 - t) ** 3 + 3 * b * t * (1 - t) ** 2 + 3 * c * t * t * (1 - t) + d * t ** 3;
  p.iterate((s, _, x, y) => {
    let key = s[0].toUpperCase(),
      v = s.slice(1) as number[];
    if (key === "H") {
      v = [v[0], y];
      key = "L";
    }
    if (key === "V") {
      v = [x, v[0]];
      key = "L";
    }
    if (key === "Q") {
      const [a, b, c, d] = v;
      v = [(x + 2 * a) / 3, (y + 2 * b) / 3, (c + 2 * a) / 3, (d + 2 * b) / 3, c, d];
      key = "C";
    }
    if (!["M", "L", "C", "Z"].includes(key) || !v.every(Number.isFinite)) throw Error("Unsupported path segment.");
    if (key === "C") {
      const [a, b, c, d, u, w] = v;
      for (const t of [...roots(x, a, c, u), ...roots(y, b, d, w)])
        if (t > 0 && t < 1) add(cubic(x, a, c, u, t), cubic(y, b, d, w, t));
    }
    if (v.length) add(v[v.length - 2], v[v.length - 1]);
    ops.push({ key, coords: v });
  });
  if (!Number.isFinite(left + right + top + bottom) || ops[0]?.key !== "M") throw Error("Empty path.");
  const normalized = ops
    .map(({ key, coords }) => [key, ...coords.map((x, i) => round(x - (i % 2 ? top : left)))].join(" "))
    .join(" ");
  return { path: normalized, x: left, y: top, width: right - left, height: bottom - top };
}
export function pointAt(n: Item, { x, y }: Point) {
  const [a, b, c, d] = n.matrix ?? [1, 0, 0, 1];
  return { x: n.x + a * x + c * y, y: n.y + b * x + d * y };
}
export function mergeBounds(items: Item[]): Box {
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity;
  for (const n of items)
    for (const x of [0, n.width])
      for (const y of [0, n.height]) {
        const v = pointAt(n, { x, y });
        left = Math.min(left, v.x);
        top = Math.min(top, v.y);
        right = Math.max(right, v.x);
        bottom = Math.max(bottom, v.y);
      }
  return items.length
    ? { x: left, y: top, width: right - left, height: bottom - top }
    : { x: 0, y: 0, width: 0, height: 0 };
}
export function intersects(a: Box, b: Box, tolerance = 0) {
  return (
    a.x + a.width > b.x + tolerance &&
    b.x + b.width > a.x + tolerance &&
    a.y + a.height > b.y + tolerance &&
    b.y + b.height > a.y + tolerance
  );
}
