import { coded, indexDoc, type Package } from "../src/figma/model.js";
import { localBounds, setLocalPosition } from "./coordinates.js";
import { loadExistingFonts, minSide, type session } from "./drawing.js";
export async function makeSamples(
  pkg: Package,
  nodes: Map<string, SceneNode>,
  draw: ReturnType<typeof session>,
  warnings: string[],
  home: PageNode
) {
  const s = pkg.settings,
    ix = indexDoc(pkg.document),
    issues: { frame: string; layer: string; kind: string }[] = [];
  if (!(s.review || s.overview || s.compareLayout || s.stressWidths?.length || s.stressScale || s.stressText))
    return { created: 0, issues };
  const review = figma.createPage();
  review.name = "XD · QA · " + pkg.batch.slice(0, 8);
  await figma.setCurrentPageAsync(review);
  review.setSharedPluginData("xd_mcp", "role", "samples");
  let y = 0,
    created = 0;
  const font = await draw.load("Inter", "Regular");
  function caption(text: string, x: number, y: number) {
    const label = figma.createText();
    label.fontName = font;
    label.fontSize = 15;
    label.characters = text;
    label.x = x;
    label.y = y;
    label.name = "XD QA · " + text.slice(0, 72);
    label.locked = true;
  }
  function scan(root: SceneNode) {
    if (!("findAll" in root)) return;
    const items = root.findAll((n) => n.visible);
    for (const n of items) {
      const p = n.parent;
      if (!p || !("width" in p) || !("height" in p)) continue;
      const box = localBounds(n);
      if (box.left < -0.5 || box.top < -0.5 || box.right > p.width + 0.5 || box.bottom > p.height + 0.5)
        issues.push({ frame: root.id, layer: n.id, kind: "bounds" });
      if (n.type === "TEXT" && n.hasMissingFont) issues.push({ frame: root.id, layer: n.id, kind: "missing-font" });
      if ("children" in p && n.type === "TEXT") {
        const prior = p.children[p.children.indexOf(n) - 1];
        if (prior?.type !== "TEXT") continue;
        const other = localBounds(prior);
        if (
          other.right > box.left + 1 &&
          other.bottom > box.top + 1 &&
          box.right > other.left + 1 &&
          box.bottom > other.top + 1
        )
          issues.push({ frame: root.id, layer: n.id, kind: "text-overlap" });
      }
    }
  }
  const make = (original: SceneNode, x: number, y: number, name: string) => {
    const copy = original.type === "COMPONENT" ? original.createInstance() : original.clone();
    review.appendChild(copy);
    copy.locked = false;
    copy.name = name;
    copy.x = x;
    copy.y = y;
    copy.setSharedPluginData("xd_mcp", "role", "sample");
    created++;
    return copy;
  };
  if (s.overview)
    for (const def of ix.roots.filter((n) => n.role === "definition")) {
      const node = nodes.get(def.id);
      if (node?.type !== "COMPONENT") continue;
      try {
        const sample = make(node, 0, y + 34, def.name);
        const owner = node.parent?.type === "COMPONENT_SET" ? node.parent : node;
        caption(
          def.name +
            " / " +
            (def.stateName ?? "Default") +
            " · " +
            Object.keys(owner.componentPropertyDefinitions ?? {}).join(" / "),
          0,
          y
        );
        y += sample.height + 100;
      } catch (e) {
        warnings.push("Component sheet " + def.id + " · " + coded(e));
      }
    }
  if (s.review || s.compareLayout || s.stressWidths?.length || s.stressText || s.stressScale)
    for (const board of ix.boards) {
      const node = nodes.get(board.id);
      if (!node) continue;
      let x = 0,
        max = node.height;
      try {
        caption(board.name + " · " + board.id, 0, y);
        const preview = s.previews?.[board.id];
        if (preview) {
          const img = figma.createRectangle();
          img.name = "XD reference";
          img.resize(minSide(board.width), minSide(board.height));
          img.fills = [draw.image(preview, "FIT")];
          img.x = 0;
          img.y = y + 75;
          x += img.width + 70;
          max = Math.max(max, img.height);
          caption("XD", 0, y + 32);
        }
        if (s.compareLayout) {
          const flat = make(node, x, y + 75, "Original coordinates");
          if ("findAll" in flat) {
            for (const n of [flat, ...flat.findAll(() => true)]) {
              if ("layoutMode" in n && n.type !== "INSTANCE") n.layoutMode = "NONE";
              const src = ix.by.get(n.getSharedPluginData("xd_mcp", "source"));
              if (src && n !== flat && n.parent?.type !== "INSTANCE") {
                setLocalPosition(n, src.x, src.y);
                if ("resize" in n && n.type !== "GROUP")
                  n.resize(minSide(src.width), n.type === "LINE" ? 0 : minSide(src.height));
              }
            }
          }
          caption("Fixed coordinates", x, y + 32);
          x += flat.width + 70;
          max = Math.max(max, flat.height);
        }
        if (s.review || s.compareLayout) {
          const check = make(node, x, y + 75, "Figma");
          caption("Figma", x, y + 32);
          scan(check);
          x += check.width + 70;
          const notes = pkg.reviewNotes?.filter((r) => ix.board.get(r.source) === board.id) ?? [];
          for (const [i, c] of notes.slice(0, 24).entries())
            caption(c.source + " · " + c.message, x, y + 75 + 25 * i);
          if (notes.length) {
            x += 940;
            max = Math.max(max, notes.length * 25);
          }
        }
        for (const width of s.stressWidths?.length
          ? s.stressWidths
          : s.stressScale || s.stressText
            ? [board.width]
            : []) {
          const v = make(node, x, y + 75, board.name + " / " + width);
          if ("resize" in v) v.resize(minSide(width), minSide(v.height));
          if ("findAll" in v)
            for (const text of v.findAll((n) => n.type === "TEXT")) {
              if (text.type !== "TEXT") continue;
              await loadExistingFonts(text);
              if (s.stressText) text.characters = s.stressText;
              if (s.stressScale && text.fontSize !== figma.mixed) text.fontSize *= s.stressScale;
            }
          caption(width + " px · " + (s.stressScale ?? 1) + "x", x, y + 32);
          scan(v);
          x += width + 70;
          max = Math.max(max, v.height);
        }
      } catch (e) {
        warnings.push("QA " + board.id + " · " + coded(e));
      }
      y += max + 150;
    }
  await figma.setCurrentPageAsync(home);
  return { page: review.id, created, issues };
}
