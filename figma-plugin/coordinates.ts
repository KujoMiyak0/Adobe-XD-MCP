// Figma reports group and boolean children in the containing frame's space.
// Snapshots and sync changes use the immediate parent's space.
function groupTransform(node: SceneNode) {
  const p = node.parent;
  if (p?.type === "GROUP" || p?.type === "BOOLEAN_OPERATION") return p.relativeTransform;
}

export function localTransform(node: SceneNode): Transform {
  const t = node.relativeTransform;
  const parent = groupTransform(node);
  if (!parent) return t;
  const [[a, c, x], [b, d, y]] = parent;
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-10) throw Error("Non-invertible parent transform for " + node.id);
  const [[u, w, tx], [v, h, ty]] = t;
  const dx = tx - x, dy = ty - y;
  return [
    [(d * u - c * v) / det, (d * w - c * h) / det, (d * dx - c * dy) / det],
    [(a * v - b * u) / det, (a * h - b * w) / det, (a * dy - b * dx) / det],
  ];
}

export function setLocalPosition(node: SceneNode, x?: number, y?: number) {
  const parent = groupTransform(node);
  if (!parent) {
    if (x !== undefined) node.x = x;
    if (y !== undefined) node.y = y;
    return;
  }
  const [[a, c, tx], [b, d, ty]] = parent;
  const current = localTransform(node);
  const x0 = x ?? current[0][2], y0 = y ?? current[1][2];
  const nextX = a * x0 + c * y0 + tx, nextY = b * x0 + d * y0 + ty;
  if (nextX !== node.x) node.x = nextX;
  if (nextY !== node.y) node.y = nextY;
}

export function localBounds(node: SceneNode) {
  const [[a, c, x], [b, d, y]] = localTransform(node);
  const ax = a * node.width, cx = c * node.height, by = b * node.width, dy = d * node.height;
  return {
    left: x + Math.min(0, ax) + Math.min(0, cx),
    right: x + Math.max(0, ax) + Math.max(0, cx),
    top: y + Math.min(0, by) + Math.min(0, dy),
    bottom: y + Math.max(0, by) + Math.max(0, dy),
  };
}
