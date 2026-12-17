import path from "node:path";
import {
  array,
  childrenOf,
  getFillOrStrokeColor,
  loadXDContent,
  nodeText,
  object,
  readComponents,
  readJsonEntry,
  string,
  ux,
  walkNodes,
  type JsonObject,
} from "../xd.js";
import {
  checkSnapshot,
  coded,
  colorHex,
  emptyDoc,
  round,
  validId,
  type Item,
  type Run,
  type Wire,
} from "./model.js";
import { mergeBounds, pointAt, vectorGeometry } from "./geometry.js";
import { digest, MAX_ASSETS, media } from "./files.js";

const obj = (v: unknown): JsonObject => object(v) ?? {};
const num = (v: unknown, d = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : d);
const str = (v: unknown) => string(v) || undefined;
function solid(o: JsonObject, key: "fill" | "stroke") {
  const paint = obj(o[key] ?? obj(o.style)[key]);
  if (paint.enabled === false || ["none", "pattern", "gradient"].includes(string(paint.type))) return;
  let h = getFillOrStrokeColor(o, key);
  if (!h) return;
  if (h.length < 6)
    h =
      "#" +
      h
        .slice(1)
        .split("")
        .map((c) => c + c)
        .join("");
  const alpha = num(obj(paint.color).alpha, 1) * num(paint.opacity, 1);
  if (h.length === 7 && alpha < 1)
    h += Math.round(Math.max(0, alpha) * 255)
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  return h;
}
function argb(v: number) {
  const i = v >>> 0;
  return colorHex((i >> 16) & 255, (i >> 8) & 255, i & 255, (i >>> 24) / 255, 1);
}
function fontInfo(item: Item, o: JsonObject, u: JsonObject) {
  const style = obj(o.style),
    f = obj(style.font),
    t = obj(o.text),
    frame = obj(t.frame);
  const text = nodeText(o) ?? "",
    size = num(f.size, num(o.fontSize, 14)),
    runs: Run[] = [];
  let start = 0;
  for (const r of array(u.rangedStyles).map(obj)) {
    const end = Math.min(text.length, start + num(r.length));
    if (end <= start) continue;
    const color = obj(r.fill).value;
    runs.push({
      start,
      end,
      family: str(r.fontFamily),
      style: str(r.fontStyle),
      size: num(r.fontSize, size),
      tracking: typeof r.charSpacing === "number" ? r.charSpacing / 10 : undefined,
      fill: typeof color === "number" ? argb(color) : undefined,
      underline: !!r.underline,
      strike: !!r.strikethrough,
    });
    start = end;
  }
  const lines = array(t.paragraphs).flatMap((p) => array(obj(p).lines).map((l) => obj(array(l)[0])));
  const rawHeight = num(u.lineSpacing, num(obj(style.textAttributes).lineHeight, 0));
  const lineHeight =
    rawHeight > 0
      ? rawHeight
      : lines.length > 1 && num(lines[1].y) > num(lines[0].y)
        ? num(lines[1].y) - num(lines[0].y)
        : size * 1.2;
  const baseline = size * 0.8;
  const width = num(frame.width, num(o.width, num(u.width))),
    height = num(frame.height, num(o.height, num(u.height)));
  const strings = text.split(/\r\n?|\n/);
  const approx = strings.reduce(
    (max, s) =>
      Math.max(
        max,
        Array.from(s).reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 1 : 0.55) * size, 0)
      ),
    1
  );
  const startX = lines.length ? num(lines[0].x) : 0;
  const alignment = string(obj(style.textAttributes).paragraphAlign, string(u.textAlign)).toUpperCase();
  item.text = text;
  item.size = size;
  item.family = str(f.family) ?? str(o.fontFamily) ?? runs[0]?.family;
  item.style = str(f.style) ?? runs[0]?.style ?? "Regular";
  item.runs = runs.length ? runs : undefined;
  item.box = width ? (height ? "NONE" : "HEIGHT") : "WIDTH_AND_HEIGHT";
  item.align = alignment || (!width && startX < -0.5 ? "CENTER" : "LEFT");
  item.lineHeight = round(lineHeight);
  item.tracking = runs[0]?.tracking;
  item.width = width || approx;
  item.height = height || Math.max(1, lines.length, strings.length) * lineHeight;
  item.baseline = round(baseline);
  item.estimate = !width || !height || undefined;
  return { x: width ? num(frame.x) : startX, y: height ? num(frame.y) : num(lines[0]?.y) - baseline };
}
function decorate(n: Item, o: JsonObject, u: JsonObject) {
  const style = obj(o.style),
    fill = obj(style.fill),
    stroke = obj(style.stroke),
    shape = obj(o.shape);
  n.fill = solid(o, "fill");
  n.stroke = solid(o, "stroke");
  if (n.stroke) {
    n.strokeWidth = num(stroke.width, 1);
    n.alignStroke = str(stroke.position)?.toUpperCase();
    n.cap = str(stroke.cap)?.toUpperCase();
    n.join = str(stroke.join)?.toUpperCase();
    const dashes = array(stroke.dashArray ?? stroke.dash).map((v) => num(v));
    if (dashes.length) n.dashes = dashes;
  }
  if (o.visible === false || style.visible === false) n.visible = false;
  if (o.locked === true || u.locked === true) n.locked = true;
  const alpha = num(style.opacity, num(o.opacity, 1));
  if (alpha !== 1) n.opacity = alpha;
  n.blend = str(style.blendMode)?.replace(/-/g, "_").toUpperCase();
  n.fixed = u.fixedWhenScrolling === true || u.fixed === true || undefined;
  n.mask = !!(u.isMask || o.isMask) || undefined;
  n.clip = !!(u.clipContent || style.clipPath) || undefined;
  n.booleanOp = str(shape.operation)?.toUpperCase();
  n.repeat = !!(u.repeatGrid || u.isRepeatGrid || o.type === "repeatGrid") || undefined;
  if (u.markedForExport || u.exportable || o.markedForExport) n.export = [{ format: "PNG", scale: 1 }];
  const radii = shape.r ?? shape.radius ?? shape.cornerRadii ?? o.cornerRadius;
  if (n.kind === "RECTANGLE" && radii != null)
    n.radii = Array.isArray(radii) ? radii.map((v) => num(v)) : [num(radii)];
  const pattern = obj(fill.pattern),
    meta = obj(ux(pattern)),
    imageId = string(meta.uid, string(pattern.uid, string(fill.imageRef)));
  if (imageId && validId(imageId)) {
    n.asset = imageId;
    n.fit = string(meta.scaleBehavior, "fill").toUpperCase();
    const t = obj(pattern.transform ?? meta.transform);
    if (typeof t.a === "number")
      n.crop = [
        [t.a, num(t.c), num(t.tx)],
        [num(t.b), num(t.d, 1), num(t.ty)],
      ];
  }
  const grad = obj(fill.gradient ?? (fill.type === "gradient" ? fill : undefined)),
    vertices = obj(grad.gradientSpace);
  const stops = array(grad.stops)
    .map(obj)
    .map((s) => ({ position: num(s.offset, num(s.position)), color: solid({ fill: s }, "fill") ?? "#000000" }));
  if (stops.length >= 2)
    n.gradient = {
      kind: /radial/i.test(string(grad.type))
        ? "RADIAL"
        : /angular/i.test(string(grad.type))
          ? "ANGULAR"
          : "LINEAR",
      stops,
      from: { x: num(grad.x1, num(vertices.x1)), y: num(grad.y1, num(vertices.y1)) },
      to: { x: num(grad.x2, num(vertices.x2, 1)), y: num(grad.y2, num(vertices.y2)) },
    };
  for (const fx of [...array(style.filters), ...array(o.effects)].map(obj)) {
    if (fx.enabled === false) continue;
    const t = string(fx.type).toLowerCase();
    for (const raw of (array(fx.params).length ? array(fx.params) : [fx.params ?? fx]).map(obj)) {
      if (!/shadow|blur/.test(t)) continue;
      (n.effects ??= []).push({
        kind: t.includes("shadow")
          ? t.includes("inner")
            ? "INNER_SHADOW"
            : "DROP_SHADOW"
          : t.includes("background")
            ? "BACKGROUND_BLUR"
            : "LAYER_BLUR",
        x: num(raw.dx, num(raw.x)),
        y: num(raw.dy, num(raw.y)),
        radius: num(raw.blur, num(raw.radius, num(raw.stdDeviation))),
        color: solid({ fill: raw }, "fill"),
        spread: num(raw.spread),
      });
    }
  }
}
function wireData(raw: JsonObject, id: string, idx: number, disabled: Set<string>): Wire {
  const p = obj(raw.properties),
    dest = str(p.destination),
    name = string(raw.action),
    kind = string(p.destinationType);
  let action =
    (
      {
        "artboard-transition": "NAVIGATE",
        "overlay-transition": "OVERLAY",
        "state-transition": "CHANGE_TO",
        "scroll-to": "SCROLL_TO",
        "go-back": "BACK",
        "close-overlay": "CLOSE",
        url: "URL",
      } as Record<string, string>
    )[name] ?? name;
  if (kind === "previous-artboard") action = "BACK";
  const pos = obj(p.overlayPosition);
  const key = string(raw.id, id + "#" + idx);
  const trigger = string(raw.triggerEvent, "tap"),
    source = obj(raw.trigger);
  return {
    id: key,
    source: id,
    to: dest,
    action,
    trigger:
      (
        {
          tap: "ON_CLICK",
          time: "AFTER_TIMEOUT",
          drag: "ON_DRAG",
          hover: "ON_HOVER",
          keypress: "ON_KEY_DOWN",
          press: "ON_PRESS",
          delay: "AFTER_TIMEOUT",
          "mouse-enter": "MOUSE_ENTER",
          "mouse-leave": "MOUSE_LEAVE",
        } as Record<string, string>
      )[trigger] ?? trigger,
    transition: str(p.transition),
    duration: round(num(p.duration)),
    easing: str(p.easing),
    delay: num(p.delay, num(source.delay)),
    direction: str(p.direction),
    preserve: !!p.preserveScrollPosition,
    key: array(source.keyCodes ?? p.keyCodes).map((v) => num(v)),
    position: typeof pos.x === "number" ? { x: pos.x, y: num(pos.y) } : undefined,
    enabled: raw.enabled !== false && !disabled.has(key),
  };
}

export async function fromXD(file: string, inline = false) {
  const { manifest, artwork, zip, filePath } = await loadXDContent(file);
  const doc = emptyDoc(
    "xd",
    string(manifest["uxdesign#id"], string(manifest.id, digest(filePath))),
    string(manifest.name, path.basename(filePath, ".xd")).replace(/[\x00-\x1f]/g, "")
  );
  doc.version = str(manifest["uxdesign#serializationId"]);
  doc.expandedRefs = 0;
  const library = await readComponents(zip),
    refs = new Map<string, JsonObject>(),
    ids = new Set<string>(),
    pics = new Set<string>(),
    disabled = new Set<string>();
  const defs: JsonObject[] = [],
    states = new Map<string, string>();
  for (const c of library) {
    const symbol = string(ux(c)?.symbolId, string(c.id));
    for (const v of [c, ...array(ux(c)?.states).map(obj)]) {
      const state = string(ux(v)?.stateId, v === c ? symbol : string(v.id));
      if (v === c) states.set(symbol, string(c.id));
      states.set(state, string(v.id));
      defs.push({ ...v, meta: { ...obj(v.meta), ux: { ...ux(v), symbolId: symbol, stateId: state } } });
      walkNodes(v, (child) => {
        if (typeof child.id === "string") refs.set(child.id, child);
      });
    }
  }
  const seenRefs = new Set<string>();
  const manifestMode = !zip.file("artwork.agc");
  let next = 0;
  function visit(raw: JsonObject, parent?: Item, depth = 0, map: JsonObject = {}, definition = false): Item {
    if (depth > 112 || doc.nodes.length >= 240000)
      throw Error("Document too large or recursively nested component.");
    const ref = string(raw.syncSourceGuid);
    const original = refs.get(ref);
    let o = raw;
    if (ref && original && !seenRefs.has(ref)) {
      o = {
        ...original,
        ...raw,
        type: original.type,
        meta: { ...obj(original.meta), ...obj(raw.meta), ux: { ...ux(original), ...ux(raw) } },
        style: { ...obj(original.style), ...obj(raw.style) },
      };
      doc.expandedRefs!++;
      seenRefs.add(ref);
    }
    const id0 = string(raw.guid, string(raw.id, string(o.id))),
      mapped = string(map[id0]);
    let id = mapped || id0 || "generated-" + ++next;
    if (ids.has(id)) id = (parent?.id ?? "copy") + "/" + id;
    if (ids.has(id) || !validId(id)) id = "local-" + ++next;
    ids.add(id);
    const u = obj(ux(o)),
      shape = obj(o.shape),
      type = string(o.type),
      kind = type === "shape" ? string(shape.type, "shape") : type;
    const base =
      (
        {
          artboard: "FRAME",
          group: "GROUP",
          rect: "RECTANGLE",
          rectangle: "RECTANGLE",
          circle: "ELLIPSE",
          ellipse: "ELLIPSE",
          path: "VECTOR",
          line: "LINE",
          text: "TEXT",
          polygon: "VECTOR",
          repeatGrid: "GROUP",
          compound: "BOOLEAN_OPERATION",
          syncRef: "UNRESOLVED",
        } as Record<string, string>
      )[kind] ?? kind.toUpperCase();
    const direct = parent?.kind === "FRAME" && !parent.parent && manifestMode;
    const tr = obj(direct && u.localTransform ? u.localTransform : o.transform);
    const x0 = num(tr.tx, num(o.x)) - (direct && !u.localTransform && o.transform ? parent!.x : 0);
    const y0 = num(tr.ty, num(o.y)) - (direct && !u.localTransform && o.transform ? parent!.y : 0);
    const a = num(tr.a, 1),
      b = num(tr.b),
      c = num(tr.c),
      d = num(tr.d, 1);
    const n: Item = {
      id,
      name: string(o.name, base),
      kind: base,
      parent: parent?.id,
      x: x0,
      y: y0,
      width: num(o.width, num(shape.width, num(u.width))),
      height: num(o.height, num(shape.height, num(u.height))),
    };
    if (a !== 1 || b !== 0 || c !== 0 || d !== 1) n.matrix = [a, b, c, d];
    if (parent?.inherited || ref) n.inherited = true;
    if (ref) n.ref = ref;
    else if (mapped) n.ref = id0;
    const symbol = str(u.symbolId);
    if (symbol) {
      n.symbol = symbol;
      n.state = str(u.stateId) ?? symbol;
      n.kind = definition ? "COMPONENT" : "INSTANCE";
      n.main = states.get(n.state);
      if (definition) {
        n.role = "definition";
        n.stateName = n.state === symbol ? "Default" : n.name;
      } else if (!n.main) doc.warnings.push("Missing symbol definition: " + id);
    }
    if (base === "UNRESOLVED") {
      n.note = "Unresolved syncRef";
      doc.warnings.push("Unresolved syncRef: " + id);
    }
    if (typeof o.viewportHeight === "number") n.viewport = o.viewportHeight;
    decorate(n, o, u);
    if (n.asset) pics.add(n.asset);
    for (const e of array(u.interactions).map(obj)) if (e.enabled === false) disabled.add(string(e.guid));
    let local = { x: num(shape.x), y: num(shape.y) };
    if (base === "TEXT") local = fontInfo(n, o, u);
    if (base === "ELLIPSE") {
      const rx = num(shape.rx, num(shape.r, n.width / 2)),
        ry = num(shape.ry, num(shape.r, n.height / 2));
      n.width = 2 * rx;
      n.height = 2 * ry;
      local = { x: num(shape.cx, rx) - rx, y: num(shape.cy, ry) - ry };
    }
    if (base === "LINE") {
      const x = num(shape.x1),
        y = num(shape.y1),
        dx = num(shape.x2) - x,
        dy = num(shape.y2) - y;
      const length = Math.hypot(dx, dy),
        cos = length ? dx / length : 1,
        sin = length ? dy / length : 0;
      Object.assign(n, pointAt(n, { x, y }));
      local = { x: 0, y: 0 };
      n.width = length;
      n.height = 0;
      n.path = "M 0 0 L " + round(length) + " 0";
      n.matrix = [a * cos + c * sin, b * cos + d * sin, c * cos - a * sin, d * cos - b * sin];
    }
    if (base === "VECTOR") {
      const src = string(shape.path, string(o.pathData));
      try {
        const v = vectorGeometry(src);
        n.path = v.path;
        n.rule = string(shape.winding, "NONZERO").toUpperCase();
        n.width = v.width;
        n.height = v.height;
        local = v;
      } catch {
        doc.warnings.push("Unsupported vector geometry: " + id);
        n.note = "Provide fallback PNG";
      }
    }
    if (local.x || local.y) Object.assign(n, pointAt(n, local));
    doc.nodes.push(n);
    const nextMap = u.syncMap ? { ...map, ...obj(u.syncMap) } : map;
    const kids = childrenOf(o).map((child) => visit(obj(child), n, depth + 1, nextMap));
    if (!["FRAME", "COMPONENT"].includes(n.kind) && kids.length && !n.width && !n.height) {
      const bounds = mergeBounds(kids);
      const pos = pointAt(n, bounds);
      Object.assign(n, bounds, pos);
      for (const child of kids) {
        child.x = round(child.x - bounds.x);
        child.y = round(child.y - bounds.y);
      }
    }
    n.x = round(n.x);
    n.y = round(n.y);
    n.width = round(Math.abs(n.width));
    n.height = round(Math.abs(n.height));
    if (ref && original && o !== raw) seenRefs.delete(ref);
    return n;
  }
  for (const v of defs) visit(v, undefined, 0, {}, true);
  for (const root of childrenOf(artwork).map(obj))
    if (root.type === "artboard" || root.artboard) visit({ ...root, type: "artboard" });
  let total = 0;
  for (const uid of pics) {
    const e = zip.file("resources/" + uid);
    if (!e) {
      doc.warnings.push("Missing image: " + uid);
      continue;
    }
    const size = (e as unknown as { _data: { uncompressedSize: number } })._data.uncompressedSize;
    if (size > 24 * 1024 * 1024 || (total += size) > MAX_ASSETS) {
      doc.warnings.push("Image exceeds budget: " + uid);
      continue;
    }
    try {
      doc.assets[uid] = media(await e.async("nodebuffer"), inline);
    } catch (err) {
      doc.warnings.push(uid + " " + coded(err));
    }
  }
  const fileName = "interactions/interactions.json";
  if (zip.file(fileName)) {
    const table = await readJsonEntry(zip, fileName);
    for (const [source, entries] of Object.entries(obj(table.interactions))) {
      if (!Array.isArray(entries)) throw Error("Malformed XD interactions for " + source);
      entries.forEach((e, i) => {
        const wire = wireData(obj(e), source, i, disabled);
        if (wire.to && states.has(wire.to)) wire.to = states.get(wire.to);
        doc.wires.push(wire);
      });
    }
    for (const start of [table.homeArtboard, ...array(table.flows).map((v) => obj(v).homeArtboard)]) {
      const id = string(start, string(obj(start).id));
      if (ids.has(id) && !doc.starts.includes(id)) doc.starts.push(id);
    }
  } else doc.warnings.push("No XD interactions archive");
  return checkSnapshot(doc);
}
