import { coded, equalValue, hexPattern, type Change, type Item, type Package } from "../src/figma/model.js";
import { setLocalPosition } from "./coordinates.js";
import { common, localKey } from "./snapshot.js";
import { loadExistingFonts, minSide, session, setRadii, solid } from "./drawing.js";

function validate(change: Change) {
  const { field, to } = change;
  switch (field) {
    case "text":
    case "name":
    case "style":
    case "family":
      if (typeof to === "string" && to.length < 1000000) return;
      break;
    case "opacity":
    case "lineHeight":
    case "tracking":
    case "x":
    case "y":
    case "width":
    case "height":
    case "size":
    case "strokeWidth":
      if (typeof to === "number" && Number.isFinite(to) && Math.abs(to) <= 1000000) return;
      break;
    case "fill":
    case "stroke":
      if (to === null || (typeof to === "string" && hexPattern.test(to))) return;
      break;
    case "asset":
      if (to === null || typeof to === "string") return;
      break;
    case "visible":
    case "locked":
      if (typeof to === "boolean") return;
      break;
    case "radii":
      if (Array.isArray(to) && [1, 4].includes(to.length) && to.every((k) => Number.isFinite(k) && k >= 0)) return;
      break;
  }
  throw Error("Unsupported patch field or value: " + field);
}
function checkNode(node: SceneNode, change: Change, pkg: Package, draw: ReturnType<typeof session>) {
  const src = node.getSharedPluginData("xd_mcp", "source"),
    doc = node.getSharedPluginData("xd_mcp", "document");
  if (
    pkg.mapping?.[change.source] !== node.id ||
    (src && src !== change.source) ||
    (doc && doc !== pkg.document.id)
  )
    throw Error("Object identity changed: " + change.target);
  const key = change.field as keyof Item;
  const current = common(node)[key] ?? null;
  const next = key === "asset" && change.to ? draw.image(String(change.to)).imageHash : change.to;
  const before = key === "asset" && change.priorImage ? draw.image(change.priorImage).imageHash : change.from;
  if (equalValue(current, next, 0.001)) return false;
  if (!equalValue(current, before, 0.001)) throw Error("Figma changed since preview: " + node.id + "." + key);
  return true;
}
export async function applyPatch(pkg: Package, fileKey?: string) {
  if (!pkg.target || localKey(fileKey) !== pkg.target) throw Error("Verify the target file key before updating.");
  if (pkg.baseTargetName && figma.root.name !== pkg.baseTargetName)
    throw Error("Figma file name changed. Refresh snapshot first.");
  const changes = pkg.updates ?? [],
    warnings: string[] = [],
    draw = session(pkg, warnings);
  const targets = new Map<string, SceneNode>(),
    faces = new Map<string, FontName>(),
    planned = new Map<string, FontName>(),
    seen = new Set<string>();
  for (const change of changes) {
    validate(change);
    const key = change.target + "." + change.field;
    if (seen.has(key)) throw Error("Duplicate patch " + key);
    seen.add(key);
    const n = targets.get(change.target) ?? (await figma.getNodeByIdAsync(change.target));
    if (!n || n.type === "DOCUMENT" || n.type === "PAGE" || n.removed)
      throw Error("Target unavailable " + change.target);
    targets.set(n.id, n);
    if (!checkNode(n, change, pkg, draw)) continue;
    if (n.type === "TEXT" && ["family", "style", "size", "tracking", "lineHeight", "text"].includes(change.field)) {
      await loadExistingFonts(n);
      if (["family", "style"].includes(change.field)) {
        if (n.fontName === figma.mixed) throw Error("Mixed fonts require a range-specific update: " + n.id);
        const face = { ...(planned.get(n.id) ?? n.fontName), [change.field]: String(change.to) };
        planned.set(n.id, face);
      }
    }
    if (change.field === "asset" && change.to) draw.image(String(change.to));
  }
  for (const [id, face] of planned) faces.set(id, await draw.load(face.family, face.style));
  // Recheck the complete batch after asynchronous font and node loading, before the first setter.
  const todo = changes.filter((c) => checkNode(targets.get(c.target)!, c, pkg, draw));
  const completed: string[] = [],
    failed: { key: string; reason: string }[] = [];
  for (const c of todo) {
    const n = targets.get(c.target)!,
      v = c.to,
      key = c.source + "." + c.field;
    try {
      if (c.field === "name") n.name = String(v);
      else if (c.field === "x") setLocalPosition(n, Number(v));
      else if (c.field === "y") setLocalPosition(n, undefined, Number(v));
      else if (c.field === "visible" || c.field === "locked") n[c.field] = Boolean(v);
      else if (c.field === "opacity" && "opacity" in n) n.opacity = Number(v);
      else if ((c.field === "width" || c.field === "height") && "resize" in n)
        n.resize(
          minSide(c.field === "width" ? Number(v) : n.width),
          minSide(c.field === "height" ? Number(v) : n.height)
        );
      else if (c.field === "text" && n.type === "TEXT") n.characters = String(v);
      else if (c.field === "fill" && "fills" in n) n.fills = v ? [solid(String(v))] : [];
      else if (c.field === "stroke" && "strokes" in n) n.strokes = v ? [solid(String(v))] : [];
      else if (c.field === "strokeWidth" && "strokeWeight" in n) n.strokeWeight = Number(v);
      else if (c.field === "asset" && "fills" in n) {
        const previous = n.fills === figma.mixed ? undefined : n.fills.find((p) => p.type === "IMAGE");
        const img = v ? draw.image(String(v)) : undefined;
        n.fills = img ? [previous?.type === "IMAGE" ? { ...previous, imageHash: img.imageHash } : img] : [];
      } else if (c.field === "radii" && "cornerRadius" in n) setRadii(n, v as number[]);
      else if ((c.field === "family" || c.field === "style") && n.type === "TEXT") n.fontName = faces.get(n.id)!;
      else if (c.field === "size" && n.type === "TEXT") n.fontSize = Number(v);
      else if (c.field === "lineHeight" && n.type === "TEXT") n.lineHeight = { unit: "PIXELS", value: Number(v) };
      else if (c.field === "tracking" && n.type === "TEXT") n.letterSpacing = { unit: "PERCENT", value: Number(v) };
      else throw Error("Not editable on this node type.");
      completed.push(key);
    } catch (e) {
      failed.push({ key, reason: coded(e) });
      break;
    }
  }
  const after = todo.flatMap((c) => {
    const item = common(targets.get(c.target)!);
    const expected = c.field === "asset" && c.to ? draw.image(String(c.to)).imageHash : c.to;
    return equalValue(item[c.field as keyof Item] ?? null, expected, 0.001) ? [] : [c.source + "." + c.field];
  });
  return {
    batch: pkg.batch,
    completed,
    failed,
    recheck: after,
    unchanged: changes.length - todo.length,
    warnings,
    status: failed.length || after.length ? "review" : "updated",
    verified: completed.filter((k) => !after.includes(k)),
  };
}
