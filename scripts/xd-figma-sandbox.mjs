// Pure in-memory XD tests. No document, desktop session or bridge is opened.
import fs from "node:fs";
import vm from "node:vm";
export function returnHost(file = new URL("../plugin/figma-return.js", import.meta.url)) {
  const mod = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(file, "utf8"),
    { module: mod },
    { timeout: 2000, filename: "figma-return.js" }
  );
  const api = mod.exports,
    byId = new Map(),
    selection = { items: [] },
    calls = [];
  let next = 0;
  class Color {
    constructor(v) {
      if (typeof v === "string") {
        this.value = v;
        this.a = 255;
      } else {
        this.value = "#" + [v.r, v.g, v.b].map((x) => x.toString(16).padStart(2, "0")).join("");
        this.a = v.a;
      }
    }
    toHex() {
      return this.value;
    }
  }
  class ImageFill {
    constructor(data) {
      if (!data.startsWith("data:image/")) throw Error("External URI");
      this.data = data;
    }
  }
  class Scene {
    constructor() {
      this.guid = "xd-" + ++next;
      byId.set(this.guid, this);
      this.children = [];
      this.name = "";
      this.x = 0;
      this.y = 0;
      this.width = 10;
      this.height = 10;
      this.opacity = 1;
      this.locked = false;
      this.visible = true;
      this.fill = null;
      this.fillEnabled = true;
      this.stroke = null;
      this.strokeEnabled = true;
      this.fixedWhenScrolling = false;
    }
    get boundsInParent() {
      return { x: this.x, y: this.y, width: this.width, height: this.height };
    }
    get globalBounds() {
      const b = this.boundsInParent;
      for (let p = this.parent; p; p = p.parent) {
        b.x += p.x;
        b.y += p.y;
      }
      return b;
    }
    moveInParentCoordinates(x, y) {
      this.x += x;
      this.y += y;
    }
    addChild(n, pos = this.children.length) {
      if (n.parent) throw Error("Already placed");
      this.children.splice(pos, 0, n);
      n.parent = this;
    }
    removeFromParent() {
      if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
      this.parent = null;
    }
    rotateAround(deg) {
      this.rotation = deg;
    }
    duplicate() {
      const d = new this.constructor();
      for (const key of Object.keys(this)) if (!["guid", "children", "parent"].includes(key)) d[key] = this[key];
      for (const v of this.children) d.addChild(v.duplicate());
      return d;
    }
  }
  class Text extends Scene {
    static ALIGN_LEFT = "left";
    static ALIGN_CENTER = "center";
    constructor() {
      super();
      this.text = "";
      this.fontFamily = "Inter";
      this.fontStyle = "Regular";
      this.fontSize = 16;
      this.charSpacing = 0;
    }
    updateText(t) {
      calls.push("updateText");
      this.text = t;
    }
  }
  class Artboard extends Scene {}
  class SymbolInstance extends Scene {}
  class Group extends Scene {}
  class Rectangle extends Scene {
    constructor() {
      super();
      this.setAllCornerRadii(0);
    }
    setAllCornerRadii(v) {
      this.cornerRadii = { topLeft: v, topRight: v, bottomRight: v, bottomLeft: v };
    }
  }
  class Path extends Scene {}
  class Ellipse extends Scene {}
  const root = new Scene();
  const sg = {
    root,
    Color,
    ImageFill,
    Rectangle,
    Ellipse,
    Artboard,
    Path,
    Text,
    Group,
    SymbolInstance,
    getNodeByGUID: (id) => byId.get(id),
  };
  function group(mask = false) {
    const items = selection.items,
      p = items[0].parent;
    if (items.length < 2 || !p || items.some((n) => n.parent !== p)) throw Error("Grouping requires siblings.");
    const g = new Group();
    g.mask = mask;
    for (const n of items) {
      n.removeFromParent();
      g.addChild(n);
    }
    p.addChild(g);
    selection.items = [g];
    calls.push(mask ? "createMaskGroup" : "group");
  }
  const commands = {
    group: () => group(),
    createMaskGroup: () => group(true),
    bringToFront() {
      calls.push("front");
    },
    duplicate() {
      const t = selection.items[0],
        dup = t.duplicate();
      t.parent.addChild(dup);
      selection.items = [dup];
      calls.push("duplicate");
    },
  };
  function install(id, node, parent = root) {
    byId.delete(node.guid);
    node.guid = id;
    byId.set(id, node);
    parent.addChild(node);
    return node;
  }
  function apply(transfer, document = "design01") {
    return api.run(api.parse(JSON.stringify(transfer)), sg, selection, commands, document);
  }
  return { apply, sg, byId, install, api, selection, commands, calls };
}
