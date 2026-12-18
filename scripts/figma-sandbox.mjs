// Deterministic Figma Plugin API test double. It simulates data and edit calls, not text metrics,
// rendering, permissions, constraint solving or Figma's prototype player.
import fs from "node:fs";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { PNG } from "pngjs";

const code = fs.readFileSync(new URL("../figma-plugin/code.js", import.meta.url), "utf8");
const html = fs.readFileSync(new URL("../figma-plugin/ui.html", import.meta.url), "utf8");
export function sandbox(opts = {}) {
  let count = 0,
    commits = 0,
    page;
  const byId = new Map(),
    images = new Map(),
    collections = [],
    variables = [],
    textStyles = [],
    effectStyles = [],
    messages = [],
    fonts = [],
    called = new Set();
  const id = () => "9:" + ++count;
  const mixed = Symbol("mixed");
  class Scene {
    constructor(type, name = type) {
      this.type = type;
      this.name = name;
      this.id = id();
      byId.set(this.id, this);
      this.parent = null;
      this.removed = false;
      this.data = {};
      this.shared = {};
      this.visible = true;
      this.locked = false;
      this.x = 0;
      this.y = 0;
      this.width = 100;
      this.height = 100;
      this.opacity = 1;
      this.fills = [];
      this.strokes = [];
      this.strokeWeight = 1;
      this.strokeAlign = "CENTER";
      this.dashPattern = [];
      this.blendMode = "NORMAL";
      this.effects = [];
      this.exportSettings = [];
      this.isMask = false;
      this.constraints = { horizontal: "MIN", vertical: "MIN" };
      this.reactions = [];
      this.componentPropertyReferences = {};
      this.boundVariables = {};
      this.modes = {};
      this.ranges = [];
      if (
        [
          "FRAME",
          "COMPONENT",
          "DOCUMENT",
          "PAGE",
          "GROUP",
          "SECTION",
          "INSTANCE",
          "COMPONENT_SET",
          "BOOLEAN_OPERATION",
        ].includes(type)
      )
        this.children = [];
      if (["FRAME", "COMPONENT", "INSTANCE", "COMPONENT_SET"].includes(type)) {
        this.overlayPositionType = opts.overlayPositionType ?? "CENTER";
        this.layoutMode = "NONE";
        this.layoutWrap = "NO_WRAP";
        this.clipsContent = false;
        this.numberOfFixedChildren = 0;
        this.overflowDirection = "NONE";
        this.primaryAxisSizingMode = "FIXED";
        this.counterAxisSizingMode = "FIXED";
        this.itemSpacing = 0;
        this.paddingLeft = 0;
        this.paddingTop = 0;
        this.paddingBottom = 0;
        this.paddingRight = 0;
      }
      if (["FRAME", "COMPONENT", "RECTANGLE", "INSTANCE"].includes(type)) {
        this.topLeftRadius = 0;
        this.topRightRadius = 0;
        this.bottomLeftRadius = 0;
        this.bottomRightRadius = 0;
      }
      if (type === "PAGE") {
        this.selection = [];
        this.flowStartingPoints = [];
      }
      if (type === "COMPONENT") {
        this.key = "key" + this.id;
        this.definitions = {};
      }
      if (type === "INSTANCE") this.componentProperties = {};
      if (type === "TEXT") {
        this.characters = "";
        this.fontName = { family: "Inter", style: "Regular" };
        this.fontSize = 12;
        this.textAlignHorizontal = "LEFT";
        this.textAutoResize = "WIDTH_AND_HEIGHT";
        this.lineHeight = { unit: "AUTO" };
        this.letterSpacing = { unit: "PERCENT", value: 0 };
        this.hasMissingFont = false;
      }
      if (type === "LINE") {
        this.height = 0;
        this.strokeCap = "NONE";
      }
      if (type === "VECTOR") {
        this.vectorPaths = [];
        this.strokeCap = "NONE";
        this.strokeJoin = "MITER";
      }
      if (type === "DOCUMENT") this.name = opts.name ?? "Bridge test";
      this.layoutPositioning = "AUTO";
    }
    get cornerRadius() {
      return this.topLeftRadius ?? 0;
    }
    set cornerRadius(v) {
      this.topLeftRadius = this.topRightRadius = this.bottomLeftRadius = this.bottomRightRadius = v;
    }
    set primaryAxisAlignItems(value) {
      this.alignment = value;
      if (opts.shrinkOnDistribute && value === "SPACE_BETWEEN" && this.layoutMode === "HORIZONTAL") {
        const width = this.children.reduce((sum, n) => sum + n.width, 0);
        this.x += (this.width - width) / 2;
        this.width = width;
      }
    }
    get primaryAxisAlignItems() {
      return this.alignment;
    }
    get relativeTransform() {
      return [
        [this.m?.[0] ?? 1, this.m?.[2] ?? 0, this.x],
        [this.m?.[1] ?? 0, this.m?.[3] ?? 1, this.y],
      ];
    }
    set relativeTransform(m) {
      this.m = [m[0][0], m[1][0], m[0][1], m[1][1]];
      this.x = m[0][2];
      this.y = m[1][2];
    }
    resize(w, h) {
      if (w <= 0 || (this.type === "LINE" ? h !== 0 : h <= 0) || !Number.isFinite(w + h)) throw Error("bad resize");
      this.width = w;
      this.height = h;
    }
    resizeWithoutConstraints(w, h) {
      this.resize(w, h);
    }
    appendChild(n) {
      if (this.type === "INSTANCE" && !this.building) throw Error("instance is immutable");
      if (n.parent) {
        const i = n.parent.children.indexOf(n);
        if (i !== -1) n.parent.children.splice(i, 1);
      }
      this.children.push(n);
      n.parent = this;
    }
    remove() {
      if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
      this.parent = null;
      this.removed = true;
      byId.delete(this.id);
    }
    setSharedPluginData(ns, k, v) {
      this.shared[ns + "." + k] = v;
    }
    getSharedPluginData(ns, k) {
      return this.shared[ns + "." + k] ?? "";
    }
    setPluginData(k, v) {
      if (!figma.pluginId) throw Error("Cannot set private plugin data in a plugin without an ID.");
      this.data[k] = v;
    }
    getPluginData(k) {
      if (!figma.pluginId) throw Error("Cannot get private plugin data in a plugin without an ID.");
      return this.data[k] ?? "";
    }
    findAll(fn = () => true) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children ?? []) {
          if (fn(c)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    copy(type = this.type) {
      const d = new Scene(type);
      for (const [k, v] of Object.entries(this))
        if (!["parent", "children", "id", "master", "building", "removed", "type", "selection"].includes(k))
          d[k] = typeof v === "symbol" ? v : structuredClone(v);
      d.master = this.master;
      d.building = true;
      for (const child of this.children ?? []) d.appendChild(child.copy());
      d.building = false;
      return d;
    }
    clone() {
      const c = this.copy();
      this.parent?.appendChild(c);
      return c;
    }
    createInstance() {
      if (this.type !== "COMPONENT") throw Error("Not a component");
      const instance = this.copy("INSTANCE");
      instance.master = this;
      for (const [key, prop] of Object.entries(this.definitions))
        instance.componentProperties[key] = { type: prop.type, value: prop.defaultValue };
      page.appendChild(instance);
      return instance;
    }
    async getMainComponentAsync() {
      return this.master ?? null;
    }
    get componentPropertyDefinitions() {
      if (this.parent?.type === "COMPONENT_SET") throw Error("Read property definitions on the component set");
      return this.definitions;
    }
    setProperties(o) {
      for (const [name, value] of Object.entries(o)) {
        if (!Object.hasOwn(this.componentProperties, name)) throw Error("No such property: " + name);
        this.componentProperties[name].value = value;
      }
    }
    addComponentProperty(n, type, d) {
      const key = n + "#" + this.id;
      this.componentPropertyDefinitions[key] = { type, defaultValue: d };
      return key;
    }
    setBoundVariable(f, v) {
      this.boundVariables[f] = { type: "VARIABLE_ALIAS", id: v.id };
    }
    get resolvedVariableModes() {
      return { ...this.parent?.resolvedVariableModes, ...this.modes };
    }
    setExplicitVariableModeForCollection(c, m) {
      this.modes[c.id] = m;
    }
    async setTextStyleIdAsync(v) {
      this.textStyleId = v;
    }
    async setEffectStyleIdAsync(v) {
      this.effectStyleId = v;
    }
    async setReactionsAsync(reactions) {
      if (opts.rejectReactions) throw Error("blocked reaction");
      for (const r of reactions)
        for (const a of r.actions ?? []) {
          if (a.type === "NODE" && !byId.get(a.destinationId)) throw Error("missing destination");
          if (a.overlayRelativePosition && byId.get(a.destinationId)?.overlayPositionType !== "MANUAL")
            throw Error("Overlay coordinates require MANUAL mode");
          if (opts.dragNeedsTransition && r.trigger.type === "ON_DRAG" && !a.transition)
            throw Error("Reaction at index 0 was invalid");
          if (a.type === "NODE" && a.navigation === "CHANGE_TO" && byId.get(a.destinationId).type !== "COMPONENT")
            throw Error("not a variant");
        }
      this.reactions = reactions;
      called.add("setReactionsAsync");
    }
    async loadAsync() {}
    getRangeAllFontNames() {
      return [this.fontName];
    }
    r(f, start, end, v) {
      if (start < 0 || end > this.characters.length || start >= end) throw Error("bad text range");
      this.ranges.push({ f, start, end, v });
    }
    setRangeFontName(a, b, v) {
      this.r("fontName", a, b, v);
    }
    setRangeFontSize(a, b, v) {
      this.r("fontSize", a, b, v);
    }
    setRangeFills(a, b, v) {
      this.r("fills", a, b, v);
    }
    setRangeTextDecoration(a, b, v) {
      this.r("textDecoration", a, b, v);
    }
    setRangeLetterSpacing(a, b, v) {
      this.r("letterSpacing", a, b, v);
    }
    getStyledTextSegments() {
      if (!this.characters) return [];
      const edges = [
        ...new Set([
          0,
          this.characters.length,
          ...this.ranges.flatMap((r) => [r.start, r.end]).filter((i) => i < this.characters.length),
        ]),
      ].sort((a, b) => a - b);
      return edges.slice(0, -1).map((start, i) => {
        const end = edges[i + 1],
          v = {
            start,
            end,
            fontName: this.fontName,
            fontSize: this.fontSize,
            fills: this.fills,
            lineHeight: this.lineHeight,
            letterSpacing: this.letterSpacing,
            textDecoration: "NONE",
          };
        for (const r of this.ranges) if (start >= r.start && end <= r.end) v[r.f] = r.v;
        return v;
      });
    }
    async exportAsync() {
      return new Uint8Array(PNG.sync.write(new PNG({ width: 2, height: 2 })));
    }
  }
  const root = new Scene("DOCUMENT");
  function create(type) {
    const n = new Scene(type);
    called.add(type);
    page.appendChild(n);
    return n;
  }
  function group(children, parent, type = "GROUP") {
    if (!children.length) throw Error("Empty group");
    const old = children[0].parent,
      dx = old === parent ? 0 : old.x,
      dy = old === parent ? 0 : old.y;
    const g = new Scene(type);
    parent.appendChild(g);
    // Compute the axis-aligned extent from transformed rectangle corners independently of the XD parser.
    const corners = children.flatMap((n) => {
      const [[a, c, x], [b, d, y]] = n.relativeTransform;
      return [
        [0, 0],
        [0, n.height],
        [n.width, 0],
        [n.width, n.height],
      ].map(([u, v]) => [x + a * u + c * v, y + b * u + d * v]);
    });
    const xs = corners.map((p) => p[0]),
      ys = corners.map((p) => p[1]);
    const x = Math.min(...xs),
      y = Math.min(...ys);
    g.x = x + dx;
    g.y = y + dy;
    g.width = Math.max(...xs) - x;
    g.height = Math.max(...ys) - y;
    for (const c of children.slice()) {
      // Groups and booleans share their containing frame's coordinates.
      c.x += type === "COMPONENT_SET" ? -x : dx;
      c.y += type === "COMPONENT_SET" ? -y : dy;
      g.appendChild(c);
    }
    return g;
  }
  const figma = {
    pluginId: opts.noId ? undefined : "test-plugin",
    mixed,
    root,
    ui: {
      postMessage(data) {
        messages.push(data);
      },
    },
    showUI(value, options) {
      if (!value.includes("导入与更新")) throw Error("Missing UI");
      this.window = options;
    },
    createPage() {
      const n = new Scene("PAGE");
      root.appendChild(n);
      return n;
    },
    async loadAllPagesAsync() {},
    get currentPage() {
      return page;
    },
    async setCurrentPageAsync(v) {
      page = v;
    },
    async getNodeByIdAsync(k) {
      return byId.get(k) ?? null;
    },
    viewport: {
      scrollAndZoomIntoView(roots) {
        if (!roots.length) throw Error("empty viewport");
      },
    },
    commitUndo() {
      commits++;
    },
    async loadFontAsync(face) {
      if (opts.missing?.includes(face.family)) throw Error("font missing");
      fonts.push(face);
    },
    async listAvailableFontsAsync() {
      return [
        { fontName: { family: "Inter", style: "Regular" } },
        { fontName: { family: "Demo CJK", style: "Regular" } },
      ];
    },
    async importComponentByKeyAsync(key) {
      const n = [...byId.values()].find((n) => n.type === "COMPONENT" && n.key === key);
      if (!n) throw Error("unknown library key");
      return n;
    },
    combineAsVariants(children, parent) {
      if (children.some((n) => n.type !== "COMPONENT")) throw Error("invalid variant");
      const set = group(children, parent, "COMPONENT_SET");
      set.definitions = Object.assign({}, ...children.map((n) => n.definitions));
      return set;
    },
    createTextStyle() {
      const v = { id: id() };
      textStyles.push(v);
      return v;
    },
    createEffectStyle() {
      const v = { id: id() };
      effectStyles.push(v);
      return v;
    },
    async getLocalTextStylesAsync() {
      return textStyles.slice();
    },
    async getLocalEffectStylesAsync() {
      return effectStyles.slice();
    },
    base64Encode(bytes) {
      return Buffer.from(bytes).toString("base64");
    },
    base64Decode(str) {
      return Buffer.from(str, "base64");
    },
    createImage(bytes) {
      const hash = createHash("sha256").update(bytes).digest("hex");
      images.set(hash, bytes);
      return { hash };
    },
    getImageByHash(hash) {
      return images.has(hash) ? { getBytesAsync: async () => images.get(hash) } : null;
    },
    group,
    variables: {
      createVariableCollection(name) {
        const c = {
          id: id(),
          name,
          modes: [],
          remove() {
            collections.splice(collections.indexOf(this), 1);
          },
          renameMode(k, n) {
            this.modes.find((m) => m.modeId === k).name = n;
          },
          addMode(name) {
            if (opts.singleMode && this.modes.length) throw Error("Only one mode");
            const k = id();
            this.modes.push({ modeId: k, name });
            return k;
          },
        };
        c.defaultModeId = c.addMode("Mode 1");
        collections.push(c);
        return c;
      },
      createVariable(name, c, type) {
        const v = {
          id: id(),
          name,
          variableCollectionId: c.id,
          resolvedType: type,
          valuesByMode: {},
          setValueForMode(k, v) {
            this.valuesByMode[k] = v;
          },
        };
        variables.push(v);
        return v;
      },
      createVariableAlias(v) {
        return { type: "VARIABLE_ALIAS", id: v.id };
      },
      setBoundVariableForPaint(p, f, v) {
        return { ...p, boundVariables: { [f]: { type: "VARIABLE_ALIAS", id: v.id } } };
      },
      async getVariableByIdAsync(id) {
        return variables.find((v) => v.id === id) ?? null;
      },
      async getVariableCollectionByIdAsync(id) {
        return collections.find((c) => c.id === id) ?? null;
      },
    },
  };
  for (const type of ["Frame", "Component", "Text", "Section", "Rectangle", "Vector", "Line", "Ellipse"])
    figma["create" + type] = () => create(type.toUpperCase());
  for (const fn of ["subtract", "intersect", "exclude", "union"])
    figma[fn] = (children, parent) => {
      called.add(fn);
      return group(children, parent, "BOOLEAN_OPERATION");
    };
  page = figma.createPage();
  page.name = "Initial";
  vm.runInNewContext(code, { figma, __html__: html }, { timeout: 5000, filename: "figma-plugin/code.js" });
  async function send(request) {
    messages.length = 0;
    await figma.ui.onmessage(request);
    const last = messages.at(-1);
    if (!last) throw Error("Plugin failed to reply");
    return JSON.parse(JSON.stringify(last));
  }
  async function run(pkg, key) {
    const preview = await send({ type: "preview", json: JSON.stringify(pkg) });
    if (preview.type !== "preview") throw Error(preview.message);
    const result = await send({ type: "apply", batch: preview.preview.batch, key });
    if (result.type === "error") throw Error(result.message);
    return result.result;
  }
  return {
    send,
    run,
    figma,
    called,
    messages,
    variables,
    collections,
    fonts,
    images,
    textStyles,
    effectStyles,
    byId,
    get commits() {
      return commits;
    },
  };
}
