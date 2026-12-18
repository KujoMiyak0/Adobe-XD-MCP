import {
  checkSnapshot,
  coded,
  colorHex,
  emptyDoc,
  round,
  type Item,
  type Snapshot,
  type Wire,
} from "../src/figma/model.js";
import { localTransform } from "./coordinates.js";
import { storedKey } from "./document-data.js";
const rgba = (c: RGB | RGBA, a?: number) => colorHex(c.r, c.g, c.b, a ?? ("a" in c ? c.a : 1));
function fill(ps: readonly Paint[] | PluginAPI["mixed"]) {
  if (ps === figma.mixed) return;
  for (const p of ps) if (p.type === "SOLID" && p.visible !== false) return rgba(p.color, p.opacity);
}
export function common(node: SceneNode, parent?: string): Item {
  const [[a, c, x], [b, d, y]] = localTransform(node);
  const n: Item = {
    id: node.id,
    name: node.name,
    kind: node.type,
    parent,
    x: round(x),
    y: round(y),
    width: round(node.width),
    height: round(node.height),
    source: node.getSharedPluginData("xd_mcp", "source") || undefined,
    visible: node.visible,
    locked: node.locked,
  };
  const flags = ["symbol", "state", "role", "fallback", "ref"] as const;
  for (const k of flags) {
    const val = node.getSharedPluginData("xd_mcp", k);
    // Figma instances may inherit the master's shared metadata.
    if (node.type === "INSTANCE" && k === "role" && val === "definition") continue;
    if (val) n[k] = val;
  }
  if (a !== 1 || b || c || d !== 1) n.matrix = [a, b, c, d];
  if ("opacity" in node) n.opacity = node.opacity;
  if ("blendMode" in node) n.blend = node.blendMode;
  if ("isMask" in node && node.isMask) n.mask = true;
  if ("booleanOperation" in node) n.booleanOp = node.booleanOperation;
  if ("clipsContent" in node) n.clip = node.clipsContent;
  if ("constraints" in node) n.constraints = [node.constraints.horizontal, node.constraints.vertical];
  if (node.parent && "numberOfFixedChildren" in node.parent && node.parent.numberOfFixedChildren > 0)
    n.fixed = node.parent.children.indexOf(node) >= node.parent.children.length - node.parent.numberOfFixedChildren;
  if ("layoutMode" in node && ["HORIZONTAL", "VERTICAL"].includes(node.layoutMode))
    n.layout = {
      axis: node.layoutMode === "VERTICAL" ? "VERTICAL" : "HORIZONTAL",
      gap: node.itemSpacing,
      pad: [node.paddingTop, node.paddingRight, node.paddingBottom, node.paddingLeft],
      distribute: node.primaryAxisAlignItems === "SPACE_BETWEEN",
      hug: node.primaryAxisSizingMode === "AUTO",
      wrap: node.layoutWrap === "WRAP",
    };
  if ("fills" in node && node.fills !== figma.mixed) {
    n.fill = fill(node.fills);
    const p = node.fills.find((p) => p.visible !== false);
    if (p?.type === "IMAGE") {
      n.asset = p.imageHash ?? undefined;
      n.fit = p.scaleMode;
      if (p.imageTransform) n.crop = p.imageTransform.map((row) => Array.from(row));
    }
    if (p && "gradientStops" in p)
      n.gradient = {
        kind: p.type === "GRADIENT_RADIAL" ? "RADIAL" : p.type === "GRADIENT_ANGULAR" ? "ANGULAR" : "LINEAR",
        from: { x: 0, y: 0 },
        to: { x: 1, y: 0 },
        transform: p.gradientTransform.map((row) => Array.from(row)),
        stops: p.gradientStops.map((s) => ({ position: s.position, color: rgba(s.color) })),
      };
    if (p?.type === "SOLID") n.variable = p.boundVariables?.color?.id;
  }
  if ("strokes" in node) {
    n.stroke = fill(node.strokes);
    if (n.stroke && node.strokeWeight !== figma.mixed) n.strokeWidth = node.strokeWeight;
    if (n.stroke) n.alignStroke = node.strokeAlign;
    if ("dashPattern" in node && node.dashPattern.length) n.dashes = [...node.dashPattern];
  }
  if ("topLeftRadius" in node)
    n.radii = [node.topLeftRadius, node.topRightRadius, node.bottomRightRadius, node.bottomLeftRadius];
  else if ("cornerRadius" in node && typeof node.cornerRadius === "number") n.radii = [node.cornerRadius];
  if ("effects" in node && node.effects.length) {
    n.effects = [];
    for (const fx of node.effects) {
      if (fx.type === "INNER_SHADOW" || fx.type === "DROP_SHADOW")
        n.effects.push({
          kind: fx.type,
          radius: fx.radius,
          x: fx.offset.x,
          y: fx.offset.y,
          color: rgba(fx.color),
          spread: fx.spread,
        });
      if (fx.type === "LAYER_BLUR" || fx.type === "BACKGROUND_BLUR")
        n.effects.push({ kind: fx.type, radius: fx.radius, x: 0, y: 0 });
    }
  }
  if (node.type === "LINE") n.path = "M 0 0 L " + n.width + " 0";
  if (node.type === "VECTOR") {
    n.path = node.vectorPaths.map((p) => p.data).join(" ");
    n.rule = node.vectorPaths[0]?.windingRule;
  }
  if ("exportSettings" in node && node.exportSettings.length)
    n.export = node.exportSettings.map((e) => ({
      format: e.format ?? "PNG",
      suffix: e.suffix,
      scale: "constraint" in e && e.constraint ? e.constraint.value : 1,
    }));
  if (node.type === "TEXT") {
    const runs = node.getStyledTextSegments([
      "fontName",
      "fontSize",
      "fills",
      "letterSpacing",
      "textDecoration",
      "lineHeight",
    ]);
    n.text = node.characters;
    const face = node.fontName === figma.mixed ? runs[0]?.fontName : node.fontName;
    n.family = face?.family;
    n.style = face?.style;
    n.size = node.fontSize === figma.mixed ? runs[0]?.fontSize : node.fontSize;
    n.align = node.textAlignHorizontal;
    n.box = node.textAutoResize;
    const lh = node.lineHeight === figma.mixed ? runs[0]?.lineHeight : node.lineHeight;
    if (lh && lh.unit !== "AUTO")
      n.lineHeight = lh.unit === "PIXELS" ? lh.value : ((n.size ?? 14) * lh.value) / 100;
    n.runs = runs.map((r) => ({
      start: r.start,
      end: r.end,
      fill: fill(r.fills),
      family: r.fontName.family,
      style: r.fontName.style,
      size: r.fontSize,
      tracking:
        r.letterSpacing.unit === "PIXELS" ? (100 * r.letterSpacing.value) / r.fontSize : r.letterSpacing.value,
      underline: r.textDecoration === "UNDERLINE",
      strike: r.textDecoration === "STRIKETHROUGH",
    }));
    n.tracking = n.runs[0]?.tracking;
    n.fill ??= n.runs[0]?.fill;
  }
  return n;
}
export async function itemOf(node: SceneNode, parent?: string) {
  const n = common(node, parent);
  if (node.type === "INSTANCE") {
    const master = await node.getMainComponentAsync();
    n.main = master?.id;
    n.componentKey = master?.key;
    n.overrides = Object.fromEntries(Object.entries(node.componentProperties).map(([k, v]) => [k, v.value]));
  }
  if (node.type === "COMPONENT") {
    n.componentKey = node.key;
    n.role = "definition";
  }
  return n;
}
export function localKey(supplied?: string) {
  if (supplied && !/^[A-Za-z0-9_-]{3,160}$/.test(supplied)) throw Error("Invalid file key.");
  return supplied || storedKey() || "offline-" + figma.currentPage.id.replace(/:/g, "-");
}
function interactions(node: SceneNode) {
  const result: Wire[] = [];
  if ("reactions" in node)
    for (const r of node.reactions) {
      const t = r.trigger;
      if (!t) continue;
      for (const action of r.actions ?? (r.action ? [r.action] : [])) {
        const w: Wire = {
          id: node.id + "-" + result.length,
          source: node.id,
          trigger: t.type,
          action: action.type,
        };
        if ("delay" in t) w.delay = t.delay;
        if ("timeout" in t) w.delay = t.timeout;
        if (t.type === "ON_KEY_DOWN") w.key = [...t.keyCodes];
        if (action.type === "NODE") {
          w.action = action.navigation;
          w.to = action.destinationId ?? undefined;
          w.duration = action.transition?.duration;
          w.transition = action.transition?.type;
          w.easing = action.transition?.easing.type;
          w.position = action.overlayRelativePosition;
          w.preserve = action.resetScrollPosition === false;
        }
        if (action.type === "CONDITIONAL") w.reason = "Inspect variable conditions in the original Figma file.";
        result.push(w);
      }
    }
  return result;
}
export async function capture(
  scope: "selection" | "page" | "file",
  fileKey?: string,
  includeImages = false,
  includeFonts = false
) {
  const d = emptyDoc("figma", localKey(fileKey), figma.root.name);
  d.captured = new Date().toISOString();
  d.partial = scope !== "file";
  d.pages = [];
  if (scope === "file") await figma.loadAllPagesAsync();
  const pages = scope === "file" ? figma.root.children : [figma.currentPage];
  const currentModes = new Map<string, Record<string, string>>(),
    modeNames = new Map<string, Map<string, string>>();
  const refs = new Set<string>(),
    sources = new Set<string>(),
    assets = new Set<string>(),
    seen = new Set<string>();
  async function visit(node: SceneNode, pg: string, parent?: string, section?: string) {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    if (node.type === "SECTION") {
      for (const c of node.children) await visit(c, pg, parent, node.name);
      return;
    }
    const n = await itemOf(node, parent);
    n.page = pg;
    n.section = section;
    if (!parent && node.parent?.type === "SECTION") {
      n.x += node.parent.x;
      n.y += node.parent.y;
    }
    const src = node.getSharedPluginData("xd_mcp", "document");
    if (src) sources.add(src);
    if (n.variable) {
      refs.add(n.variable);
      if ("resolvedVariableModes" in node) currentModes.set(n.id, node.resolvedVariableModes);
    }
    if (n.asset) assets.add(n.asset);
    if ("boundVariables" in node && node.boundVariables) {
      const bindings: Record<string, string> = {};
      for (const [name, v] of Object.entries(node.boundVariables)) {
        const candidate = Array.isArray(v) ? v[0] : v;
        if (candidate && typeof candidate.id === "string") {
          bindings[name] = candidate.id;
          refs.add(candidate.id);
        }
      }
      n.bindings = bindings;
    }
    d.nodes.push(n);
    d.wires.push(...interactions(node));
    if ("children" in node) for (const c of node.children) await visit(c, pg, node.id, section);
  }
  for (const page of pages) {
    if (scope === "file" && page.getSharedPluginData("xd_mcp", "role") === "samples") continue;
    d.pages.push({ id: page.id, name: page.name });
    const roots = scope === "selection" ? page.selection : page.children;
    if (scope === "selection" && !roots.length) throw Error("Select at least one frame or layer.");
    for (const node of roots) await visit(node, page.id);
    d.starts.push(...page.flowStartingPoints.map((p) => p.nodeId).filter((id) => seen.has(id)));
  }
  if (sources.size === 1) d.sourceDocument = [...sources][0];
  else if (sources.size > 1) d.warnings.push("Mixed sources. Reconfirm every mapping before synchronizing.");
  d.variables = [];
  for (const id of refs)
    try {
      const v = await figma.variables.getVariableByIdAsync(id);
      if (!v) {
        d.warnings.push("Missing variable " + id);
        continue;
      }
      const coll = await figma.variables.getVariableCollectionByIdAsync(v.variableCollectionId);
      if (coll) {
        const modes = new Map<string, string>();
        modes.set("", coll.modes.find((m) => m.modeId === coll.defaultModeId)?.name ?? "");
        for (const m of coll.modes) modes.set(coll.id + "/" + m.modeId, m.name);
        modeNames.set(id, modes);
      }
      const values: NonNullable<Snapshot["variables"]>[number]["values"] = Object.create(null);
      for (const [mode, val] of Object.entries(v.valuesByMode)) {
        const label = coll?.modes.find((m) => m.modeId === mode)?.name ?? mode;
        if (typeof val !== "object") values[label] = val;
        else if ("id" in val) {
          values[label] = { alias: val.id };
          refs.add(val.id);
        } else if (
          "r" in val &&
          typeof val.r === "number" &&
          typeof val.g === "number" &&
          typeof val.b === "number"
        )
          values[label] = rgba(val as RGB);
        else d.warnings.push("Unsupported variable value " + id + " / " + label);
      }
      d.variables.push({ id, name: v.name, values });
    } catch (e) {
      d.warnings.push("Variable " + id + ": " + coded(e));
    }
  for (const n of d.nodes)
    if (n.variable) {
      const table = modeNames.get(n.variable),
        resolved = currentModes.get(n.id);
      n.mode =
        Object.entries(resolved ?? {})
          .map(([c, m]) => table?.get(c + "/" + m))
          .find(Boolean) ?? table?.get("");
    }
  if (includeFonts)
    d.fonts = (await figma.listAvailableFontsAsync()).map((f) => f.fontName.family + " / " + f.fontName.style);
  let bytes = 0;
  if (includeImages)
    for (const id of assets)
      try {
        const img = figma.getImageByHash(id);
        if (!img) throw Error("unavailable");
        const b = await img.getBytesAsync();
        if (b.length > 24 * 1024 * 1024 || (bytes += b.length) > 80 * 1024 * 1024)
          throw Error("image budget exceeded");
        const mime =
          b[0] === 137 ? "image/png" : b[0] === 255 ? "image/jpeg" : b[0] === 71 ? "image/gif" : "image/webp";
        d.assets[id] = { mime, bytes: b.length, data: figma.base64Encode(b) };
      } catch (e) {
        d.warnings.push("Image " + id + ": " + coded(e));
      }
  return checkSnapshot(d);
}
