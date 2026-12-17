// Original local regression fixtures. No user artwork or API credentials.
import { PNG } from "pngjs";
import JSZip from "jszip";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { emptyDoc } from "../dist/figma/model.js";
import { media } from "../dist/figma/files.js";

export function imageBytes(width = 6, height = 4, pixel = 0) {
  const png = new PNG({ width, height });
  png.data.fill(255);
  if (pixel) {
    const i = 4 * (width + 2);
    png.data[i] = 255 - pixel;
  }
  return PNG.sync.write(png);
}
export async function folder(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "xd-figma-"));
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  const roots = process.env.XD_MCP_ALLOWED_ROOTS;
  process.env.XD_MCP_ALLOWED_ROOTS = dir;
  t.after(() => {
    if (roots === undefined) delete process.env.XD_MCP_ALLOWED_ROOTS;
    else process.env.XD_MCP_ALLOWED_ROOTS = roots;
  });
  return (name) => path.join(dir, name);
}
export function fixture() {
  const d = emptyDoc("xd", "design01", "Bridge lesson");
  const pic = media(imageBytes()),
    line = "M 0 0 L 12 12 L 0 12 Z";
  d.assets = { logo: pic, copy: { ...pic } };
  const n = (id, kind, parent, x, y, width, height, extra = {}) =>
    d.nodes.push({ id, kind, name: id, parent, x, y, width, height, ...extra });
  const txt = {
    family: "Inter",
    style: "Regular",
    size: 16,
    lineHeight: 22,
    box: "NONE",
    text: "Open",
    fill: "#202030",
  };
  for (const v of ["off", "on"]) {
    n("def-" + v, "COMPONENT", undefined, 0, 0, 72, 32, {
      symbol: "toggle",
      role: "definition",
      state: v,
      stateName: v,
    });
    n("label-" + v, "TEXT", "def-" + v, 4, 3, 64, 24, { ...txt, text: v });
  }
  for (const mode of ["Light", "Dark"]) {
    const dark = mode === "Dark",
      b = dark ? "dark" : "light",
      ink = dark ? "#EEEEF0" : "#202030";
    n(b, "FRAME", undefined, dark ? 440 : 0, 0, 400, 710, {
      name: "Inbox_" + mode,
      fill: dark ? "#11111F" : "#FFFFFF",
      viewport: 640,
    });
    n(b + "-list", "GROUP", b, 24, 112, 352, 124, { name: "Messages" });
    for (let i = 0; i < 3; i++)
      n(b + "-row" + i, "TEXT", b + "-list", 4, 4 + i * 42, 344, 32, {
        ...txt,
        name: "Row" + i,
        fill: ink,
        text: "Row " + i,
      });
    n(b + "-button", "GROUP", b, 28, 265, 120, 46, { name: "CTA" });
    n(b + "-bg", "RECTANGLE", b + "-button", 0, 0, 120, 46, {
      name: "Button",
      fill: "#4A45AB",
      radii: [9, 10, 11, 12],
      stroke: "#111122",
      strokeWidth: 1.5,
      dashes: [3, 2],
    });
    n(b + "-label", "TEXT", b + "-button", 14, 8, 92, 30, {
      ...txt,
      name: "Action",
      text: "Open 设计",
      fill: ink,
      runs: [
        { start: 0, end: 4, family: "Inter", style: "Bold", size: 17, underline: true, fill: ink },
        { start: 4, end: 7, family: "Inter", style: "Regular", size: 16 },
      ],
    });
    n(b + "-toggle", "INSTANCE", b, 32, 340, 72, 32, {
      main: "def-off",
      symbol: "toggle",
      overrides: { Title: "Open" },
    });
    n(b + "-child", "TEXT", b + "-toggle", 4, 3, 64, 24, { ...txt, ref: "label-off", text: "Custom", fill: ink });
    n(b + "-pic", "RECTANGLE", b, 220, 360, 72, 52, {
      name: "Image",
      asset: dark ? "copy" : "logo",
      crop: [
        [0.8, 0, 0.2],
        [0, 0.8, 0.1],
      ],
      fit: "CROP",
    });
    n(b + "-icon", "VECTOR", b, 25, 450, 12, 12, {
      name: "Arrow",
      fill: ink,
      path: line,
      rule: "EVENODD",
      matrix: [0, 1, -1, 0],
      export: [{ format: "SVG", scale: 1 }],
    });
    n(b + "-oval", "ELLIPSE", b, 27, 480, 15, 24, { opacity: 0.45, fill: "#651EA6", locked: true });
    n(b + "-nav", "RECTANGLE", b, 0, 590, 400, 50, { name: "Nav", fill: ink, fixed: true });
    n(b + "-private", "TEXT", b, 10, 660, 160, 16, { ...txt, visible: false, text: "test@example.invalid" });
  }
  n("sheet", "FRAME", undefined, 880, 0, 380, 540, { name: "Sheet", fill: "#F1F1F1" });
  n("sheet-header", "GROUP", "sheet", 20, 15, 340, 25);
  n("left", "TEXT", "sheet-header", 0, 0, 78, 25, { ...txt });
  n("right", "TEXT", "sheet-header", 260, 0, 80, 25, { ...txt, text: "Close" });
  n("sheet-grid", "GROUP", "sheet", 20, 80, 320, 100, { repeat: true });
  n("grid-item1", "RECTANGLE", "sheet-grid", 0, 0, 80, 90, { fill: "#EEEEFF" });
  n("grid-item2", "RECTANGLE", "sheet-grid", 100, 0, 80, 90, { fill: "#EEEEFF" });
  n("gradient", "RECTANGLE", "sheet", 10, 190, 280, 92, {
    gradient: {
      kind: "LINEAR",
      from: { x: 0, y: 0 },
      to: { x: 1, y: 0 },
      stops: [
        { position: 0, color: "#FE4E86" },
        { position: 1, color: "#B084FF" },
      ],
    },
    effects: [{ kind: "DROP_SHADOW", x: 1, y: 2, radius: 5, color: "#0000004D" }],
    blend: "MULTIPLY",
  });
  n("boolean", "BOOLEAN_OPERATION", "sheet", 10, 300, 80, 65, { booleanOp: "SUBTRACT" });
  n("bool-a", "RECTANGLE", "boolean", 0, 0, 80, 65);
  n("bool-b", "ELLIPSE", "boolean", 20, 13, 20, 25);
  n("mask", "ELLIPSE", "sheet", 135, 305, 45, 45, { mask: true, fill: "#FFFFFF" });
  n("mask-pic", "RECTANGLE", "sheet", 135, 305, 45, 45, { asset: "logo" });
  const wire = (source, to, action, extra = {}) =>
    d.wires.push({ id: "w" + d.wires.length, source, to, action, trigger: "ON_CLICK", ...extra });
  d.starts = ["light", "dark"];
  for (const id of ["light", "dark"]) {
    wire(id + "-button", "sheet", "OVERLAY", {
      position: { x: 12, y: 16 },
      duration: 0.25,
      transition: "dissolve",
    });
    wire(id + "-row0", "sheet", "NAVIGATE", { duration: 0.2, transition: "auto-animate" });
    wire(id + "-row1", id + "-icon", "SCROLL_TO");
    wire(id + "-row2", "sheet", "NAVIGATE", {
      trigger: "AFTER_TIMEOUT",
      delay: 1,
      duration: 0.4,
      transition: "slide-left",
    });
  }
  wire("right", undefined, "CLOSE");
  wire("left", undefined, "BACK");
  wire("def-off", "def-on", "CHANGE_TO");
  wire("sheet", "light", "NAVIGATE", { trigger: "ON_KEY_DOWN", key: [13] });
  wire("sheet-header", "dark", "NAVIGATE", { trigger: "ON_DRAG" });
  wire("gradient", "light", "NAVIGATE", { trigger: "ON_HOVER" });
  return d;
}
export function linked(doc) {
  const t = structuredClone(doc);
  t.origin = "figma";
  t.sourceDocument = doc.id;
  t.id = "DemoKey";
  t.name = "Bridge test";
  const ids = new Map(t.nodes.map((n, i) => [n.id, "1:" + (i + 1)]));
  for (const n of t.nodes) {
    n.source = n.id;
    n.id = ids.get(n.id);
    if (n.parent) n.parent = ids.get(n.parent);
    if (n.main) n.main = ids.get(n.main);
  }
  for (const w of t.wires) {
    w.source = ids.get(w.source);
    if (w.to) w.to = ids.get(w.to);
  }
  t.starts = t.starts.map((n) => ids.get(n));
  return t;
}
export async function makeXD(p) {
  const z = new JSZip();
  z.file("manifest", JSON.stringify({ name: "Document", id: "design01" }));
  const a = {
    type: "artboard",
    id: "light",
    width: 390,
    height: 800,
    name: "Inbox_Light",
    children: [
      {
        type: "text",
        id: "body",
        name: "Heading",
        text: { rawText: "Hello" },
        style: {
          font: { family: "Inter", size: 16 },
          fill: { type: "solid", color: { mode: "RGB", value: { r: 1, g: 0, b: 1 }, alpha: 0.5 } },
        },
      },
      { type: "shape", id: "mark", name: "Logo", shape: { type: "path", path: "M 4 7 h 8 v 4 z" } },
      {
        type: "shape",
        id: "image",
        name: "Avatar",
        shape: { type: "rect", width: 20, height: 20 },
        style: { fill: { type: "pattern", pattern: { meta: { ux: { uid: "img" } } } } },
      },
      {
        type: "group",
        id: "inst",
        name: "State",
        meta: { ux: { symbolId: "sym" } },
        group: { children: [{ type: "syncRef", guid: "ref-1", syncSourceGuid: "label" }] },
      },
    ],
  };
  z.file("artwork.agc", JSON.stringify({ children: [a] }));
  z.file("resources/img", imageBytes());
  z.file(
    "resources/graphics/graphicContent.agc",
    JSON.stringify({
      resources: {
        meta: {
          ux: {
            symbols: [
              {
                type: "group",
                id: "def",
                name: "Toggle",
                meta: { ux: { symbolId: "sym", width: 18, height: 24 } },
                group: { children: [{ id: "label", type: "text", text: { rawText: "X" } }] },
              },
            ],
          },
        },
      },
    })
  );
  z.file(
    "interactions/interactions.json",
    JSON.stringify({
      homeArtboard: "light",
      interactions: {
        body: [
          {
            id: "back",
            triggerEvent: "tap",
            action: "artboard-transition",
            properties: { destinationType: "previous-artboard" },
          },
        ],
      },
    })
  );
  await fs.writeFile(p, await z.generateAsync({ type: "nodebuffer" }));
  return p;
}
