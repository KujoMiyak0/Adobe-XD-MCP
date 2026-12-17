import { array, object, string, type JsonObject } from "../xd.js";
import {
  checkSnapshot,
  colorHex,
  emptyDoc,
  FORMAT,
  round,
  validId,
  type Item,
  type Snapshot,
  type Feedback,
  type Variable,
  type Wire,
} from "./model.js";
import { digest, readJSON, validateAssets } from "./files.js";
import { fromXD } from "./from-xd.js";

const obj = (v: unknown): JsonObject => object(v) ?? {};
const num = (n: unknown, d = 0) => (typeof n === "number" && Number.isFinite(n) ? n : d);
const str = (s: unknown) => string(s) || undefined;
const opt = (s: unknown) => (typeof s === "number" ? s : undefined);
function color(v: unknown, opacity = 1) {
  const c = obj(v);
  if (typeof c.r !== "number") return;
  return colorHex(c.r, num(c.g), num(c.b), num(c.a, 1) * opacity);
}
function paints(v: unknown) {
  return array(v)
    .map(obj)
    .filter((p) => p.visible !== false);
}
function fill(v: unknown) {
  const p = paints(v).find((p) => p.type === "SOLID");
  return color(p?.color, num(p?.opacity, 1));
}
function matrix(v: unknown) {
  const [a, b] = array(v);
  if (
    Array.isArray(a) &&
    Array.isArray(b) &&
    a.length === 3 &&
    b.length === 3 &&
    [...a, ...b].every(Number.isFinite)
  )
    return [a, b] as number[][];
}
function position(o: JsonObject) {
  return { x: num(o.x), y: num(o.y) };
}
export function feedback(v: unknown): Feedback[] {
  return array(obj(v).comments ?? v)
    .map(obj)
    .map((c, i) => {
      const m = obj(c.client_meta);
      return {
        id: string(c.id, "note-" + i),
        node: str(m.node_id ?? c.node),
        message: string(c.message),
        parent: str(c.parent_id ?? c.parent),
        resolved: !!(c.resolved_at || c.resolved),
        position: m.node_offset
          ? position(obj(m.node_offset))
          : m.x !== undefined
            ? position(m)
            : c.position
              ? position(obj(c.position))
              : undefined,
      };
    });
}
export function parseVariables(value: unknown): Variable[] {
  const meta = obj(obj(value).meta ?? value);
  return Object.values(obj(meta.variables))
    .map(obj)
    .map((v) => {
      const coll = obj(obj(meta.variableCollections)[string(v.variableCollectionId)]);
      const modes = new Map(
        array(coll.modes)
          .map(obj)
          .map((m) => [string(m.modeId), string(m.name)])
      );
      const values: Variable["values"] = Object.create(null);
      for (const [key, val] of Object.entries(obj(v.valuesByMode))) {
        const mode = modes.get(key) ?? key,
          ref = obj(val);
        if (typeof val === "string" || typeof val === "boolean" || typeof val === "number") values[mode] = val;
        else if (ref.type === "VARIABLE_ALIAS") values[mode] = { alias: string(ref.id) };
        else if (color(ref)) values[mode] = color(ref)!;
      }
      return { id: string(v.id), name: string(v.name), values };
    });
}
function readWires(n: JsonObject): Wire[] {
  const out: Wire[] = [];
  for (const [i, reaction] of array(n.interactions ?? n.reactions)
    .map(obj)
    .entries()) {
    const trg = obj(reaction.trigger),
      actions = Array.isArray(reaction.actions) ? reaction.actions : [reaction.action];
    for (const [j, act] of actions.map(obj).entries()) {
      if (!act.type) continue;
      const trans = obj(act.transition);
      out.push({
        id: string(n.id) + "." + i + "." + j,
        source: string(n.id),
        trigger: string(trg.type, "ON_CLICK"),
        action: string(act.navigation, string(act.type)),
        to: str(act.destinationId),
        duration: opt(trans.duration),
        transition: str(trans.type ?? act.transitionType),
        delay: opt(trg.timeout ?? trg.delay),
        direction: str(trans.direction),
        easing: str(obj(trans.easing).type),
        key: array(trg.keyCodes).map((k) => num(k)),
        preserve: !!act.preserveScrollPosition,
        position: act.overlayRelativePosition ? position(obj(act.overlayRelativePosition)) : undefined,
      });
    }
  }
  if (!out.length && n.transitionNodeID)
    out.push({
      id: string(n.id) + "-click",
      source: string(n.id),
      action: "NAVIGATE",
      trigger: "ON_CLICK",
      to: string(n.transitionNodeID),
      duration: num(n.transitionDuration) / 1000,
    });
  return out;
}
function fontStyle(style: JsonObject) {
  if (str(style.fontStyle)) return string(style.fontStyle);
  const weight = num(style.fontWeight, 400);
  const name =
    (
      {
        100: "Thin",
        200: "Extra Light",
        300: "Light",
        400: "Regular",
        500: "Medium",
        600: "Semi Bold",
        700: "Bold",
        800: "Extra Bold",
        900: "Black",
      } as Record<number, string>
    )[weight] ?? "Regular";
  return style.italic ? (name === "Regular" ? "Italic" : name + " Italic") : name;
}
export function restSnapshot(value: unknown, fileKey?: string): Snapshot {
  const raw = obj(value);
  if (raw.format === FORMAT) {
    const d = checkSnapshot(raw as Snapshot);
    validateAssets(d.assets);
    return d;
  }
  if (raw.format === "xd-figma-package/1") return restSnapshot(raw.document);
  const roots = raw.document
    ? [obj(raw.document)]
    : Object.values(obj(raw.nodes))
        .map((o) => obj(obj(o).document))
        .filter((n) => n.id);
  if (!roots.length || roots.some((n) => !n.id || !n.type))
    throw Error("Expected Figma GET file, GET nodes, or versioned local snapshot JSON.");
  const d = emptyDoc(
    "figma",
    fileKey ??
      str(raw.key) ??
      str(raw.fileKey) ??
      "offline-" + digest(string(raw.name) + string(roots[0].id)).slice(0, 16),
    string(raw.name, "Figma")
  );
  d.pages = [];
  d.version = str(raw.version);
  d.captured = str(raw.lastModified);
  d.partial = !raw.document;
  d.comments = feedback(raw.comments);
  d.variables = parseVariables(raw);
  const seen = new Set<string>(),
    sources = new Set<string>();
  function visit(
    o: JsonObject,
    parent?: Item,
    parentAbs = { x: 0, y: 0 },
    page?: string,
    section?: string,
    depth = 0
  ) {
    const type = string(o.type),
      id = string(o.id);
    if (seen.has(id)) return;
    if (!validId(id) || !type || seen.size >= 250000 || depth > 120)
      throw Error("Invalid Figma node or nesting limit.");
    seen.add(id);
    const children = array(o.children).map(obj);
    if (type === "DOCUMENT" || type === "CANVAS" || type === "SECTION") {
      if (type === "CANVAS") {
        d.pages!.push({ id, name: string(o.name) });
        page = id;
        for (const s of array(o.flowStartingPoints).map(obj)) if (s.nodeId) d.starts.push(string(s.nodeId));
        if (o.prototypeStartNodeID) d.starts.push(string(o.prototypeStartNodeID));
      }
      if (type === "SECTION") section = string(o.name);
      for (const c of children) visit(c, parent, parentAbs, page, section, depth + 1);
      return;
    }
    const b = obj(o.absoluteBoundingBox ?? o.absoluteRenderBounds),
      size = obj(o.size),
      tr = matrix(o.relativeTransform);
    const meta = obj(obj(o.sharedPluginData).xd_mcp);
    if (meta.document) sources.add(string(meta.document));
    const n: Item = {
      id,
      source: str(meta.source),
      name: string(o.name, type),
      kind: type,
      parent: parent?.id,
      page,
      section,
      x: round(tr && parent ? tr[0][2] : num(b.x, num(o.x)) - parentAbs.x),
      y: round(tr && parent ? tr[1][2] : num(b.y, num(o.y)) - parentAbs.y),
      width: num(size.x, num(b.width, num(o.width))),
      height: num(size.y, num(b.height, num(o.height))),
      visible: o.visible === false ? false : undefined,
      locked: o.locked === true ? true : undefined,
      opacity: opt(o.opacity),
      fill: fill(o.fills),
      stroke: fill(o.strokes),
      strokeWidth: opt(o.strokeWeight),
      alignStroke: str(o.strokeAlign),
      blend: str(o.blendMode),
      clip: !!o.clipsContent,
      mask: !!o.isMask,
      fixed: o.scrollBehavior === "FIXED" || o.isFixed === true,
      main: str(o.componentId),
      componentKey: str(obj(obj(raw.components)[id]).key),
      booleanOp: str(o.booleanOperation),
    };
    if (tr && (tr[0][0] !== 1 || tr[1][1] !== 1 || tr[1][0] !== 0 || tr[0][1] !== 0))
      n.matrix = [tr[0][0], tr[1][0], tr[0][1], tr[1][1]];
    if (o.constraints) n.constraints = [string(obj(o.constraints).horizontal), string(obj(o.constraints).vertical)];
    if (type === "COMPONENT" || type === "COMPONENT_SET") n.role = "definition";
    if (o.componentProperties)
      n.overrides = Object.fromEntries(
        Object.entries(obj(o.componentProperties)).map(([k, v]) => [
          k,
          typeof obj(v).value === "boolean" ? Boolean(obj(v).value) : string(obj(v).value),
        ])
      );
    if (o.rectangleCornerRadii || typeof o.cornerRadius === "number")
      n.radii = o.rectangleCornerRadii ? array(o.rectangleCornerRadii).map((v) => num(v)) : [num(o.cornerRadius)];
    if (o.strokeDashes) n.dashes = array(o.strokeDashes).map((v) => num(v));
    n.cap = str(o.strokeCap);
    n.join = str(o.strokeJoin);
    const ps = paints(o.fills),
      img = ps.find((p) => p.type === "IMAGE"),
      grad = ps.find((p) => string(p.type).startsWith("GRADIENT"));
    if (ps.length > 1) d.warnings.push("Layered fills may need fallback: " + id);
    if (img) {
      n.asset = str(img.imageRef ?? img.imageHash);
      n.fit = str(img.scaleMode);
      n.crop = matrix(img.imageTransform);
    }
    if (grad) {
      const pts = array(grad.gradientHandlePositions).map(obj);
      n.gradient = {
        kind: grad.type === "GRADIENT_RADIAL" ? "RADIAL" : grad.type === "GRADIENT_ANGULAR" ? "ANGULAR" : "LINEAR",
        from: position(pts[0] ?? {}),
        to: position(pts[1] ?? { x: 1 }),
        transform: matrix(grad.gradientTransform),
        stops: array(grad.gradientStops)
          .map(obj)
          .map((s) => ({ position: num(s.position), color: color(s.color) ?? "#000000" })),
      };
    }
    if (o.effects)
      n.effects = paints(o.effects).map((f) => ({
        ...position(obj(f.offset)),
        kind: string(f.type) as NonNullable<Item["effects"]>[number]["kind"],
        color: color(f.color),
        radius: num(f.radius),
        spread: num(f.spread),
      }));
    const paths = array(o.fillGeometry ?? o.vectorPaths).map(obj);
    if (paths.length) {
      n.path = paths.map((p) => string(p.path ?? p.data)).join(" ");
      n.rule = str(paths[0].windingRule);
    }
    if (type === "TEXT") {
      const s = obj(o.style),
        text = string(o.characters);
      n.text = text;
      n.family = str(s.fontFamily);
      n.style = fontStyle(s);
      n.size = opt(s.fontSize);
      n.align = str(s.textAlignHorizontal);
      n.lineHeight = opt(s.lineHeightPx);
      n.tracking = s.fontSize ? (num(s.letterSpacing) * 100) / num(s.fontSize) : 0;
      n.box = str(s.textAutoResize);
      const seq = array(o.characterStyleOverrides),
        data = obj(o.styleOverrideTable);
      for (let i = 0; i < Math.min(seq.length, text.length);) {
        let j = i + 1;
        while (j < text.length && seq[j] === seq[i]) j++;
        const st = { ...s, ...obj(data[String(seq[i])]) };
        (n.runs ??= []).push({
          start: i,
          end: j,
          family: str(st.fontFamily),
          style: fontStyle(st),
          size: opt(st.fontSize),
          fill: fill(st.fills) ?? n.fill,
          underline: st.textDecoration === "UNDERLINE",
          strike: st.textDecoration === "STRIKETHROUGH",
        });
        i = j;
      }
    }
    if (o.layoutMode === "HORIZONTAL" || o.layoutMode === "VERTICAL") {
      n.layout = {
        axis: o.layoutMode,
        gap: num(o.itemSpacing),
        pad: [num(o.paddingTop), num(o.paddingRight), num(o.paddingBottom), num(o.paddingLeft)],
        distribute: o.primaryAxisAlignItems === "SPACE_BETWEEN",
        wrap: o.layoutWrap === "WRAP",
        hug: o.primaryAxisSizingMode === "AUTO",
      };
    }
    if (o.exportSettings)
      n.export = array(o.exportSettings)
        .map(obj)
        .map((e) => ({ format: string(e.format), scale: num(obj(e.constraint).value, 1), suffix: str(e.suffix) }));
    n.bindings = Object.fromEntries(
      Object.entries(obj(o.boundVariables))
        .map(([k, v]) => [k, string(obj(Array.isArray(v) ? v[0] : v).id)])
        .filter(([, v]) => v)
    );
    n.variable = n.bindings?.fills;
    d.nodes.push(n);
    d.wires.push(...readWires(o));
    for (const c of children) visit(c, n, position(b), page, section, depth + 1);
  }
  for (const r of roots) visit(r);
  if (sources.size === 1) d.sourceDocument = [...sources][0];
  if (sources.size > 1) d.warnings.push("Mixed XD sources. Confirm explicit mappings before any update.");
  d.starts = [...new Set(d.starts)];
  return checkSnapshot(d);
}
export async function snapshot(input: string, inline = false) {
  return input.toLowerCase().endsWith(".xd") ? fromXD(input, inline) : restSnapshot(await readJSON(input));
}
