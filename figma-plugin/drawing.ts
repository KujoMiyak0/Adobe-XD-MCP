import { bound, coded, hexPattern, type Item, type Package, type Settings } from "../src/figma/model.js";

export type Container = PageNode | FrameNode | ComponentNode | SectionNode | ComponentSetNode;
export const minSide = (x: number) => bound(x || 0.01, 0.01, 100000);
export function rgba(hex: string): RGBA {
  if (!hexPattern.test(hex)) throw Error("Expected a 6 or 8 digit hex colour.");
  const ch = (i: number) => parseInt(hex.slice(i, i + 2), 16) / 255;
  return { r: ch(1), g: ch(3), b: ch(5), a: hex.length === 9 ? ch(7) : 1 };
}
export function solid(hex: string): SolidPaint {
  const { r, g, b, a } = rgba(hex);
  return { type: "SOLID", color: { r, g, b }, opacity: a };
}
export function effectList(n: Item): Effect[] {
  return (n.effects ?? []).map((f): Effect => {
    if (f.kind === "LAYER_BLUR" || f.kind === "BACKGROUND_BLUR")
      return { type: f.kind, blurType: "NORMAL", radius: Math.max(f.radius, 0), visible: true };
    const props = {
      visible: true,
      color: rgba(f.color ?? "#00000033"),
      offset: { x: f.x, y: f.y },
      radius: Math.max(f.radius, 0),
      spread: f.spread ?? 0,
      blendMode: "NORMAL" as const,
    };
    return f.kind === "DROP_SHADOW"
      ? { ...props, type: "DROP_SHADOW", showShadowBehindNode: false }
      : { ...props, type: "INNER_SHADOW" };
  });
}
export function gradient(g: NonNullable<Item["gradient"]>): GradientPaint {
  const dx = g.to.x - g.from.x,
    dy = g.to.y - g.from.y,
    z = dx * dx + dy * dy;
  if (!g.transform && z < 1e-12) throw Error("Degenerate gradient direction.");
  const a = dx / z,
    b = dy / z;
  const transform: Transform = (g.transform as Transform) ?? [
    [a, b, -a * g.from.x - b * g.from.y],
    [-b, a, 0.5 + b * g.from.x - a * g.from.y],
  ];
  return {
    type: g.kind === "RADIAL" ? "GRADIENT_RADIAL" : g.kind === "ANGULAR" ? "GRADIENT_ANGULAR" : "GRADIENT_LINEAR",
    gradientTransform: transform,
    gradientStops: g.stops.map((s) => ({ position: bound(s.position, 0, 1), color: rgba(s.color) })),
  };
}
export function applyLayout(node: SceneNode, item: Item, spec: Settings, lookup: Map<string, SceneNode>) {
  const plan = spec.layouts?.[item.id] ?? item.layout;
  if (!plan || spec.keepAbsolute?.includes(item.id) || !("layoutMode" in node) || node.type === "INSTANCE") return;
  const fixed = (plan.excluded ?? []).flatMap((id) => {
    const child = lookup.get(id);
    return child && child.parent?.id === node.id ? [{ child, x: child.x, y: child.y }] : [];
  });
  const { x, y, width, height } = node;
  node.layoutMode = plan.axis;
  [node.paddingTop, node.paddingRight, node.paddingBottom, node.paddingLeft] = plan.pad;
  node.itemSpacing = plan.gap;
  node.primaryAxisAlignItems = plan.distribute ? "SPACE_BETWEEN" : "MIN";
  if (plan.wrap && plan.axis === "HORIZONTAL") node.layoutWrap = "WRAP";
  node.primaryAxisSizingMode = plan.hug ? "AUTO" : "FIXED";
  node.counterAxisSizingMode = plan.hug ? "AUTO" : "FIXED";
  // Enabling SPACE_BETWEEN can shrink a fixed frame to the sum of its children.
  if (!plan.hug) {
    if (node.width !== width || node.height !== height) node.resizeWithoutConstraints(width, height);
    if (node.x !== x) node.x = x;
    if (node.y !== y) node.y = y;
  }
  for (const { child, x, y } of fixed) {
    if ("layoutPositioning" in child) {
      child.layoutPositioning = "ABSOLUTE";
      child.x = x;
      child.y = y;
      if (plan.hug && "constraints" in child) child.constraints = { horizontal: "STRETCH", vertical: "STRETCH" };
    }
  }
  if (plan.hug)
    for (const child of node.children)
      if (child.type === "TEXT" && child.layoutPositioning !== "ABSOLUTE")
        child.textAutoResize = "WIDTH_AND_HEIGHT";
}
export function applyGeometry(node: SceneNode, n: Item, settings: Settings) {
  if (node.type === "LINE") node.resize(minSide(n.width), 0);
  if ("resize" in node && node.type !== "GROUP" && node.type !== "BOOLEAN_OPERATION" && node.type !== "LINE") {
    node.resize(minSide(n.width), minSide(n.viewport ?? n.height));
  }
  const [a, b, c, d] = n.matrix ?? [1, 0, 0, 1];
  if ("relativeTransform" in node && n.matrix)
    node.relativeTransform = [
      [a, c, n.x],
      [b, d, n.y],
    ];
  else {
    node.x = n.x;
    node.y = n.y;
  }
  const cst = settings.constraints?.[n.id] ?? n.constraints;
  if (cst && "constraints" in node && node.parent?.type !== "PAGE") {
    const align = (t: string): ConstraintType =>
      (
        ({
          LEFT: "MIN",
          TOP: "MIN",
          RIGHT: "MAX",
          BOTTOM: "MAX",
          LEFT_RIGHT: "STRETCH",
          TOP_BOTTOM: "STRETCH",
          CENTER: "CENTER",
          STRETCH: "STRETCH",
          SCALE: "SCALE",
          MAX: "MAX",
          MIN: "MIN",
        }) as Record<string, ConstraintType>
      )[t] ?? "MIN";
    node.constraints = { horizontal: align(cst[0]), vertical: align(cst[1]) };
  }
}
export function setRadii(node: SceneNode, r: number[]) {
  if ("topLeftRadius" in node && r.length === 4) {
    [node.topLeftRadius, node.topRightRadius, node.bottomRightRadius, node.bottomLeftRadius] = r;
  } else if ("cornerRadius" in node && r.length && node.type !== "SECTION" && node.type !== "SHAPE_WITH_TEXT")
    (node as CornerMixin).cornerRadius = r[0];
}
export function session(p: Package, warnings: string[]) {
  const hashes = new Map<string, string>(),
    loaded = new Map<string, Promise<FontName>>(),
    s = p.settings;
  function image(id: string, mode?: string, crop?: number[][]): ImagePaint {
    const file = p.document.assets[id];
    if (!file?.data) throw Error("Missing image data " + id);
    const content = file.digest ?? id;
    let hash = hashes.get(content);
    if (!hash) {
      hash = figma.createImage(figma.base64Decode(file.data)).hash;
      hashes.set(content, hash);
    }
    const scaleMode = crop ? "CROP" : mode === "FIT" ? "FIT" : mode === "TILE" ? "TILE" : "FILL";
    return { type: "IMAGE", imageHash: hash, scaleMode, ...(crop ? { imageTransform: crop as Transform } : {}) };
  }
  function load(family: string, style = "Regular") {
    const key = family + " / " + style;
    if (!loaded.has(key)) {
      const actual = s.fontMap?.[key] ?? s.fontMap?.[family] ?? family;
      loaded.set(
        key,
        (async () => {
          const desired = { family: actual, style };
          try {
            await figma.loadFontAsync(desired);
            return desired;
          } catch (e) {
            if (!s.fallbackFont)
              throw Error("Font unavailable: " + key + ". Supply fontMap or an explicit fallbackFont.");
            const backup = { family: s.fallbackFont, style: "Regular" };
            await figma.loadFontAsync(backup);
            warnings.push("Font substitution: " + key + " → " + backup.family);
            return backup;
          }
        })()
      );
    }
    return loaded.get(key)!;
  }
  async function preload(nodes: Item[]) {
    const required = new Map<string, [string, string]>();
    for (const n of nodes)
      if (n.kind === "TEXT" && !n.fallback) {
        for (const r of [n, ...(n.runs ?? [])]) {
          const family = r.family ?? n.family ?? s.fallbackFont ?? "Inter",
            style = r.style ?? n.style ?? "Regular";
          required.set(family + "\n" + style, [family, style]);
        }
        if (s.chineseFont && /[\u3400-\u9fff]/.test(n.text ?? ""))
          required.set(s.chineseFont, [s.chineseFont, n.style ?? "Regular"]);
      }
    for (const [f, v] of required.values()) await load(f, v);
  }
  async function text(node: TextNode, n: Item) {
    const family = n.family ?? s.fallbackFont ?? "Inter",
      style = n.style ?? "Regular";
    if (node.characters) await loadExistingFonts(node);
    node.fontName = await load(family, style);
    node.fontSize = n.size ?? 14;
    node.characters = n.text ?? "";
    if (n.lineHeight && n.lineHeight > 0) node.lineHeight = { unit: "PIXELS", value: n.lineHeight };
    if (n.tracking !== undefined) node.letterSpacing = { unit: "PERCENT", value: n.tracking };
    if (n.align && ["LEFT", "RIGHT", "CENTER", "JUSTIFIED"].includes(n.align))
      node.textAlignHorizontal = n.align as TextNode["textAlignHorizontal"];
    node.textAutoResize =
      n.box === "HEIGHT"
        ? "HEIGHT"
        : n.box === "NONE"
          ? "NONE"
          : n.box === "TRUNCATE"
            ? "TRUNCATE"
            : "WIDTH_AND_HEIGHT";
    for (const r of n.runs ?? []) {
      const start = bound(r.start, 0, node.characters.length),
        end = bound(r.end, 0, node.characters.length);
      if (end <= start) continue;
      const broken = (i: number) =>
        i > 0 &&
        i < node.characters.length &&
        (/[\uDC00-\uDFFF\u0300-\u036F\uFE00-\uFE0F\u200D]/.test(node.characters[i]) ||
          node.characters[i - 1] === "\u200D");
      if (broken(start) || broken(end)) {
        warnings.push("Inspect grapheme boundary " + n.id + " [" + start + ", " + end + "]. Applied base style.");
        continue;
      }
      node.setRangeFontName(start, end, await load(r.family ?? family, r.style ?? style));
      if (r.size) node.setRangeFontSize(start, end, r.size);
      if (r.fill) node.setRangeFills(start, end, [solid(r.fill)]);
      if (r.tracking !== undefined) node.setRangeLetterSpacing(start, end, { unit: "PERCENT", value: r.tracking });
      if (r.underline || r.strike)
        node.setRangeTextDecoration(start, end, r.underline ? "UNDERLINE" : "STRIKETHROUGH");
    }
    if (s.chineseFont) {
      const re = /[\u3400-\u9fff\uf900-\ufaff]+/g;
      let m;
      while ((m = re.exec(node.characters)))
        node.setRangeFontName(m.index, m.index + m[0].length, await load(s.chineseFont, style));
    }
  }
  function paint(node: SceneNode, n: Item) {
    const attempt = (kind: string, fn: () => void) => {
      try {
        fn();
      } catch (e) {
        warnings.push(n.id + " " + kind + ": " + coded(e));
      }
    };
    node.name = n.name;
    if ("fills" in node)
      attempt("fill", () => {
        const fallback = n.fallback;
        if (fallback) node.fills = [image(fallback, "FIT")];
        else if (n.asset) node.fills = [image(n.asset, n.fit, n.crop)];
        else if (n.gradient) node.fills = [gradient(n.gradient)];
        else if (n.fill) node.fills = [solid(n.fill)];
        else if (node.type !== "TEXT" && node.type !== "INSTANCE") node.fills = [];
      });
    if (n.fallback) return;
    if ("strokes" in node && node.type !== "INSTANCE") {
      node.strokes = n.stroke ? [solid(n.stroke)] : [];
      if (n.strokeWidth !== undefined) node.strokeWeight = Math.max(0, n.strokeWidth);
      if (n.alignStroke && ["CENTER", "INSIDE", "OUTSIDE"].includes(n.alignStroke))
        node.strokeAlign = n.alignStroke as "CENTER" | "INSIDE" | "OUTSIDE";
      if ("dashPattern" in node && n.dashes) node.dashPattern = n.dashes;
      if ("strokeCap" in node && n.cap && ["ROUND", "SQUARE", "NONE"].includes(n.cap))
        node.strokeCap = n.cap as StrokeCap;
      if ("strokeJoin" in node && n.join && ["ROUND", "BEVEL", "MITER"].includes(n.join))
        node.strokeJoin = n.join as StrokeJoin;
    }
    if (n.radii) attempt("radii", () => setRadii(node, n.radii!));
    if (n.effects && "effects" in node)
      attempt("effects", () => {
        node.effects = effectList(n);
      });
    if (n.blend && "blendMode" in node)
      attempt("blend", () => {
        node.blendMode = n.blend as BlendMode;
      });
    if (n.mask && "isMask" in node) node.isMask = true;
    if (n.export && "exportSettings" in node)
      attempt("export", () => {
        const additions: ExportSettings[] = n.export!.map((e) =>
          e.format === "SVG"
            ? { format: "SVG", suffix: e.suffix ?? "" }
            : e.format === "PDF"
              ? { format: "PDF", suffix: e.suffix ?? "" }
              : {
                  format: e.format === "JPG" ? "JPG" : "PNG",
                  suffix: e.suffix ?? "",
                  constraint: { type: "SCALE", value: e.scale },
                }
        );
        const old = node.exportSettings;
        node.exportSettings = [
          ...old,
          ...additions.filter((x) => !old.some((y) => JSON.stringify(y) === JSON.stringify(x))),
        ];
      });
  }
  return { image, load, preload, text, paint, hashes };
}
export async function loadExistingFonts(node: TextNode) {
  const faces = node.characters.length
    ? node.getRangeAllFontNames(0, node.characters.length)
    : node.fontName === figma.mixed
      ? []
      : [node.fontName];
  for (const f of faces) await figma.loadFontAsync(f);
}
