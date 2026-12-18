import { checkSnapshot, coded, indexDoc, type Item, type Package } from "../src/figma/model.js";
import { applyGeometry, applyLayout, minSide, session, solid, type Container } from "./drawing.js";
import { styleSystem, wireUp } from "./behaviors.js";
import { applyPatch } from "./patch.js";
import { localKey } from "./snapshot.js";
import { makeSamples } from "./samples.js";
import { ensureLocalKey, readCheckpoint, writeCheckpoint } from "./document-data.js";

type BridgeHost = { post: (data: unknown) => void };
export function inspectPackage(pkg: Package) {
  if (pkg?.format !== "xd-figma-package/1" || !/^[a-f0-9]{64}$/.test(pkg.batch) || !pkg.settings)
    throw Error("Expected an XD MCP package with a batch ID.");
  const d = checkSnapshot(pkg.document),
    updates = pkg.updates;
  if (updates && (!Array.isArray(updates) || updates.length > 10000 || d.nodes.length))
    throw Error("Invalid update payload.");
  if (!updates && !d.nodes.length) throw Error("No layers to import.");
  const known = new Set(d.nodes.map((n) => n.id));
  if (d.wires.some((w) => !known.has(w.source)) || d.starts.some((id) => !known.has(id)))
    throw Error("Unknown wire source or entry in package.");
  if (pkg.settings.recovery && Object.keys(pkg.settings.recovery.roots).some((id) => known.has(id)))
    throw Error("A retry cannot include completed boards.");
  for (const n of d.nodes)
    if (n.path && (!/^[Mm][MmLlHhVvAaZzCcQqSsTt\d+.,eE\s-]*$/.test(n.path) || n.path.length > 2000000))
      throw Error("Invalid path data: " + n.id);
  return {
    name: d.name,
    document: d.id,
    batch: pkg.batch,
    target: pkg.target,
    placement: pkg.settings.placement ?? "new-page",
    roots: d.nodes.filter((n) => !n.parent && n.role !== "definition").length,
    nodes: d.nodes.length,
    wires: d.wires.length,
    assets: Object.keys(d.assets).length,
    variables: pkg.settings.themes?.length ?? 0,
    changes: updates?.length ?? 0,
    example: updates?.slice(0, 12),
    warnings: [...d.warnings, ...(pkg.settings.riskNotes ?? [])].slice(0, 12),
  };
}
function mark(node: SceneNode, n: Item, pkg: Package) {
  for (const [k, v] of Object.entries({
    document: pkg.document.id,
    source: n.id,
    symbol: n.symbol,
    state: n.state,
    role: n.role,
    ref: n.ref,
    fallback: n.fallback,
    batch: pkg.batch,
  })) {
    if (v) node.setSharedPluginData("xd_mcp", k, v);
  }
}
function newShape(n: Item): SceneNode {
  if (n.fallback) return figma.createRectangle();
  switch (n.kind) {
    case "TEXT":
      return figma.createText();
    case "ELLIPSE":
      return figma.createEllipse();
    case "COMPONENT":
      return figma.createComponent();
    case "LINE":
      return figma.createLine();
    case "VECTOR": {
      if (!n.path) throw Error("Missing vector geometry.");
      const v = figma.createVector();
      try {
        v.vectorPaths = [{ windingRule: n.rule === "EVENODD" ? "EVENODD" : "NONZERO", data: n.path }];
        return v;
      } catch (err) {
        v.remove();
        throw err;
      }
    }
    case "RECTANGLE":
      return figma.createRectangle();
    case "FRAME":
    case "INSTANCE":
    case "GROUP":
    case "BOOLEAN_OPERATION":
    case "COMPONENT_SET":
      return figma.createFrame();
    default:
      throw Error("Unsupported layer kind " + n.kind);
  }
}
function asContainer(n: SceneNode): n is FrameNode | ComponentNode {
  return n.type === "FRAME" || n.type === "COMPONENT";
}
function ancestors(n: SceneNode) {
  let p: BaseNode | null = n;
  while (p && p.type !== "PAGE") p = p.parent;
  return p?.type === "PAGE" ? p : undefined;
}
export async function runImport(pkg: Package, host: BridgeHost, key?: string) {
  inspectPackage(pkg);
  if (pkg.updates) return applyPatch(pkg, key);
  const s = pkg.settings,
    doc = pkg.document,
    ix = indexDoc(doc);
  const warnings = [...doc.warnings, ...(s.riskNotes ?? [])],
    nodes = new Map<string, SceneNode>(),
    masters = new Map<string, ComponentNode>();
  const draw = session(pkg, warnings);
  const completed: string[] = [],
    failures: { id: string; reason: string }[] = [],
    reused: string[] = [],
    omitted: string[] = [];
  const importedRefs = new Map<string, SceneNode>();
  if (s.recovery) {
    const rec = s.recovery;
    if (localKey(key) !== rec.fileKey) throw Error("Retry needs the original Figma document.");
    const checkpoint = readCheckpoint(rec.batch);
    if (!checkpoint || JSON.parse(checkpoint).state !== "partial")
      throw Error("Missing original partial checkpoint.");
    for (const [id, ref] of Object.entries({ ...rec.roots, ...rec.references })) {
      const node = await figma.getNodeByIdAsync(ref);
      if (
        !node ||
        node.removed ||
        node.type === "DOCUMENT" ||
        node.type === "PAGE" ||
        node.getSharedPluginData("xd_mcp", "source") !== id ||
        node.getSharedPluginData("xd_mcp", "document") !== doc.id ||
        node.getSharedPluginData("xd_mcp", "batch") !== rec.batch
      )
        throw Error("Completed root or linked node changed. Export a new snapshot before retrying: " + id);
      if (node.type === "COMPONENT") masters.set(id, node);
      importedRefs.set(id, node);
    }
  }
  const selection = figma.currentPage.selection;
  const target = s.placement === "selection" ? selection[0] : undefined;
  if (s.placement === "selection" && (selection.length !== 1 || !target || !asContainer(target)))
    throw Error("Select exactly one editable frame or component as the import container.");
  await draw.preload(doc.nodes);
  // Never use an arbitrary path, URL or JS from the package. Checkpoints refer only to plugin-owned roots.
  const previous = readCheckpoint(pkg.batch);
  if (previous) {
    const prev = JSON.parse(previous) as { page: string; state: string; roots: string[] };
    const pg = await figma.getNodeByIdAsync(prev.page);
    if (!pg || pg.type !== "PAGE")
      throw Error("Prior import page was removed. Verify the target before reimporting this batch.");
    if (prev.state === "done") {
      for (const id of prev.roots) {
        const node = await figma.getNodeByIdAsync(id);
        if (!node || node.removed || node.getSharedPluginData("xd_mcp", "batch") !== pkg.batch)
          throw Error("A prior root changed. Export a new snapshot before retrying.");
      }
      return { status: "already-imported", batch: pkg.batch, roots: prev.roots, created: 0 };
    }
    throw Error(
      "An incomplete import exists. Use the exported receipt to select only missing roots for a new batch."
    );
  }
  const original = figma.currentPage;
  const main = target ? original : figma.createPage();
  if (!target) {
    main.name = "XD · " + doc.name + " · " + pkg.batch.slice(0, 8);
    await figma.setCurrentPageAsync(main);
  }
  ensureLocalKey(key);
  const rootIds: string[] = [];
  function checkpoint(state: string) {
    const stamp = JSON.stringify({ page: main.id, state, roots: rootIds });
    if (stamp.length > 85000) throw Error("Too many roots for a single checkpoint. Import smaller batches.");
    writeCheckpoint(pkg.batch, stamp);
  }
  checkpoint("started");
  const pages = new Map<string, PageNode>(),
    sections = new Map<string, SectionNode>(),
    properties = new Map<string, string>();
  const rootOrder = new Map<string, number>();
  const first = ix.boards[0];
  const offset = s.offset ?? (target && first ? { x: -first.x, y: -first.y } : { x: 0, y: 0 });
  const flowName = new Map<string, string>();
  if (s.pages === "flow") {
    const outgoing = new Map<string, string[]>();
    for (const w of doc.wires) {
      const a = ix.board.get(w.source),
        b = ix.board.get(w.to ?? "");
      if (a && b && w.enabled !== false) {
        const list = outgoing.get(a) ?? [];
        list.push(b);
        outgoing.set(a, list);
      }
    }
    const q = doc.starts.slice();
    for (const id of q) flowName.set(id, ix.by.get(id)?.name ?? id);
    for (let i = 0; i < q.length; i++)
      for (const to of outgoing.get(q[i]) ?? [])
        if (!flowName.has(to)) {
          flowName.set(to, flowName.get(q[i])!);
          q.push(to);
        }
  }
  async function destination(n: Item): Promise<Container> {
    if (target && asContainer(target)) return target;
    const name =
      s.pages === "flow" ? (flowName.get(n.id) ?? "Other") : (n.section ?? n.name.split(s.splitBy || "_")[0]);
    if (s.pages === "prefix" || s.pages === "flow") {
      let p = pages.get(name);
      if (!p) {
        p = figma.createPage();
        p.name = "XD · " + name;
        pages.set(name, p);
        await p.loadAsync();
      }
      return p;
    }
    if (s.pages === "section") {
      let sec = sections.get(name);
      if (!sec) {
        sec = figma.createSection();
        main.appendChild(sec);
        sec.name = name;
        sections.set(name, sec);
        const peers = ix.boards.filter((b) => (b.section ?? b.name.split(s.splitBy || "_")[0]) === name);
        const x = Math.min(...peers.map((q) => q.x)) - 48,
          y = Math.min(...peers.map((q) => q.y)) - 48;
        sec.x = x + offset.x;
        sec.y = y + offset.y;
        sec.resizeWithoutConstraints(
          minSide(Math.max(...peers.map((q) => q.x + q.width)) - x + 48),
          minSide(Math.max(...peers.map((q) => q.y + q.height)) - y + 48)
        );
      }
      return sec;
    }
    return main;
  }
  async function bindInstanceChildren(root: InstanceNode, n: Item) {
    const children = root.findAll(() => true),
      map = new Map<string, SceneNode>();
    for (const child of children) {
      const key = child.getSharedPluginData("xd_mcp", "source");
      if (key) map.set(key, child);
    }
    const branch = ix.branch(n.id).slice(1);
    for (const [i, child] of branch.entries()) {
      const node =
        (child.ref ? map.get(child.ref) : undefined) ??
        (children.length === branch.length ? children[i] : undefined);
      if (!node) {
        warnings.push("Unmapped instance child " + child.id);
        continue;
      }
      nodes.set(child.id, node);
      try {
        if (node.type === "TEXT" && node.characters !== child.text) await draw.text(node, child);
        if (child.fill && "fills" in node && !child.asset && !child.gradient) node.fills = [solid(child.fill)];
        if (child.visible !== undefined) node.visible = child.visible;
        if (child.asset && "fills" in node) node.fills = [draw.image(child.asset, child.fit, child.crop)];
        mark(node, child, pkg);
      } catch (e) {
        warnings.push("Instance child " + child.id + " · " + coded(e));
      }
    }
  }
  const building = new Set<string>();
  async function master(n: Item) {
    if (masters.has(n.id)) return masters.get(n.id)!;
    if (building.has(n.id)) throw Error("Circular component dependency " + n.id);
    building.add(n.id);
    try {
      const i = rootOrder.get(n.id) ?? 0;
      const node = await create(
        { ...n, x: (first?.x ?? 0) - 3000 - (i % 3) * 750, y: (first?.y ?? 0) + Math.floor(i / 3) * 1100 },
        main
      );
      if (node.type !== "COMPONENT") throw Error("Cannot create master " + n.id);
      masters.set(n.id, node);
      return node;
    } finally {
      building.delete(n.id);
    }
  }
  async function create(item: Item, parent: Container): Promise<SceneNode> {
    let node: SceneNode | undefined;
    let n = item;
    if (n.kind === "INSTANCE" && !n.fallback && s.components !== false) {
      try {
        const key = s.library?.[n.id] ?? s.library?.[n.main ?? ""] ?? s.library?.[n.symbol ?? ""];
        const def = n.main ? ix.by.get(n.main) : undefined;
        const src = key
          ? await figma.importComponentByKeyAsync(key)
          : def?.role === "definition"
            ? await master(def)
            : masters.get(n.main ?? "");
        if (src) {
          node = src.createInstance();
          reused.push(n.id);
        } else warnings.push("Expanded instance without an available main component " + n.id);
      } catch (e) {
        warnings.push("Component " + n.id + " expanded · " + coded(e));
      }
    }
    try {
      try {
        node ??= newShape(n);
      } catch (e) {
        const fallback = s.fallbacks?.[n.id];
        if (!fallback) throw e;
        n = { ...n, fallback };
        node = figma.createRectangle();
        warnings.push("Local bitmap substitute " + n.id);
      }
      parent.appendChild(node);
      nodes.set(n.id, node);
      draw.paint(node, n);
      applyGeometry(node, n, s);
      if (node.type === "TEXT") await draw.text(node, n);
      if (node.type === "FRAME" || node.type === "COMPONENT") {
        node.clipsContent = !!(n.viewport || n.clip || n.kind === "FRAME");
        if (n.viewport && n.viewport < n.height) node.overflowDirection = "VERTICAL";
      }
      if (node.type === "INSTANCE") {
        if (n.overrides)
          try {
            // Figma appends a unique #id to non-variant properties. Never guess between duplicate names.
            const keys = Object.keys(node.componentProperties);
            const resolved: [string, string | boolean][] = [];
            for (const [name, value] of Object.entries(n.overrides)) {
              const candidates = keys.includes(name)
                ? [name]
                : keys.filter((k) => k.replace(/#[0-9:]+$/, "") === name.replace(/#[0-9:]+$/, ""));
              if (candidates.length === 1) resolved.push([candidates[0], value]);
              else warnings.push("Override " + n.id + " · No unique component property for " + name);
            }
            if (resolved.length) node.setProperties(Object.fromEntries(resolved));
          } catch (e) {
            warnings.push("Override " + n.id + " · " + coded(e));
          }
        await bindInstanceChildren(node, n);
      } else if (!n.fallback && asContainer(node)) {
        const children = ix.kids.get(n.id) ?? [];
        const fixed = children.filter((c) => c.fixed),
          normal = children.filter((c) => !c.fixed);
        for (const c of [...normal, ...fixed]) await create(c, node);
        if (fixed.length) node.numberOfFixedChildren = fixed.length;
        const bool = n.booleanOp;
        if (bool && node.children.length >= 2) {
          const fn =
            bool === "SUBTRACT"
              ? figma.subtract
              : bool === "INTERSECT"
                ? figma.intersect
                : bool === "EXCLUDE"
                  ? figma.exclude
                  : figma.union;
          const result = fn.call(figma, node.children.slice(), node);
          result.name = n.name + " · " + bool;
        }
        if (
          n.kind === "GROUP" &&
          node.children.length &&
          !s.layouts?.[n.id] &&
          !n.layout &&
          !n.clip &&
          !n.matrix &&
          !n.mask &&
          !n.fill &&
          !n.effects?.length &&
          !bool &&
          !fixed.length
        ) {
          const tmp = node,
            real = figma.group([...node.children], parent);
          tmp.remove();
          real.name = n.name;
          node = real;
          nodes.set(n.id, node);
        }
        applyLayout(node, n, s, nodes);
      } else if (n.fallback) {
        omitted.push(
          ...ix
            .branch(n.id)
            .slice(1)
            .map((x) => x.id)
        );
      }
      if ("opacity" in node && n.opacity !== undefined) node.opacity = boundOpacity(n.opacity);
      node.visible = n.visible !== false;
      node.locked = n.locked === true;
      mark(node, n, pkg);
      const prop = s.props?.[n.id];
      if (prop && "componentPropertyReferences" in node) {
        let ancestor: BaseNode | null = node.parent;
        while (ancestor && ancestor.type !== "COMPONENT") ancestor = ancestor.parent;
        if (ancestor?.type === "COMPONENT") {
          const init =
            prop.kind === "TEXT"
              ? (n.text ?? "")
              : prop.kind === "BOOLEAN"
                ? n.visible !== false
                : (masters.get(n.main ?? "")?.id ?? "");
          const field = prop.kind === "TEXT" ? "characters" : prop.kind === "BOOLEAN" ? "visible" : "mainComponent";
          const id = ancestor.addComponentProperty(prop.name, prop.kind, init);
          node.componentPropertyReferences = { ...node.componentPropertyReferences, [field]: id };
          properties.set(n.id, id);
        }
      }
      return node;
    } catch (e) {
      if (node && !node.removed)
        try {
          node.remove();
        } catch {
          /* Host constraints may require manual undo. */
        }
      for (const child of ix.branch(n.id)) nodes.delete(child.id);
      throw Error(n.id + " · " + coded(e));
    }
  }

  const defs = ix.roots.filter((n) => n.role === "definition");
  const variantGroups = new Map<string, ComponentNode[]>();
  if (s.components !== false) {
    for (const [i, n] of defs.entries()) rootOrder.set(n.id, i);
    for (const n of defs)
      try {
        const obj = await master(n);
        const name = Object.entries(s.sets ?? {}).find(([, ids]) => ids.includes(n.id))?.[0] ?? n.symbol;
        if (name) {
          const a = variantGroups.get(name) ?? [];
          a.push(obj);
          variantGroups.set(name, a);
        }
      } catch (e) {
        failures.push({ id: n.id, reason: coded(e) });
      }
    let sequence = 0;
    for (const [k, variants] of variantGroups) {
      if (variants.length < 2) continue;
      try {
        const label = variants[0].name;
        let y = first?.y ?? 0;
        const names = new Set<string>();
        for (const v of variants) {
          const meta = ix.by.get(v.getSharedPluginData("xd_mcp", "source"));
          const stem = (meta?.stateName ?? v.name).replace(/[=,]/g, "-");
          const value = names.has(stem) ? stem + " " + names.size : stem;
          names.add(value);
          v.name = "State=" + value;
          v.x = (first?.x ?? 0) - 6000 - sequence * 850;
          v.y = y;
          y += v.height + 40;
        }
        const combined = figma.combineAsVariants(variants, main);
        combined.name = s.sets?.[k] ? k : label;
        sequence++;
      } catch (e) {
        warnings.push("Variant set " + k + " · " + coded(e));
      }
    }
  }
  for (const [i, n] of ix.boards.entries()) {
    try {
      const parent = await destination(n);
      let x = n.x + offset.x,
        y = n.y + offset.y;
      if (parent.type === "SECTION") {
        x -= parent.x;
        y -= parent.y;
      }
      const created = await create({ ...n, x, y }, parent);
      completed.push(n.id);
      rootIds.push(created.id);
    } catch (e) {
      failures.push({ id: n.id, reason: coded(e) });
    }
    if ((i + 1) % 8 === 0 || i + 1 === ix.boards.length) {
      checkpoint("progress");
      host.post({ type: "progress", total: ix.boards.length, done: i + 1, failures: failures.length });
    }
  }
  const style = await styleSystem(pkg, nodes, warnings);
  const links = s.interactions === false ? null : await wireUp(pkg, new Map([...importedRefs, ...nodes]), warnings);
  const samples = await makeSamples(pkg, nodes, draw, warnings, main);
  for (const [id, n] of nodes)
    if (n.removed) {
      nodes.delete(id);
      warnings.push("Removed during import: " + id);
    }
  const mapping = Object.fromEntries([...nodes].map(([id, n]) => [id, n.id]));
  const firstRoot = ix.boards.map((n) => nodes.get(n.id)).find((n) => n && !n.removed);
  const view = firstRoot ? ancestors(firstRoot) : undefined;
  if (view && firstRoot) {
    await figma.setCurrentPageAsync(view);
    figma.viewport.scrollAndZoomIntoView([firstRoot]);
  }
  checkpoint(failures.length ? "partial" : "done");
  return {
    status: failures.length ? "partial" : warnings.length ? "review" : "imported",
    batch: pkg.batch,
    source: doc.id,
    fileKey: localKey(key),
    mapping,
    completed,
    failures,
    skippedByRaster: omitted,
    reused: reused.length,
    images: draw.hashes.size,
    properties: Object.fromEntries(properties),
    warnings,
    style,
    links,
    samples,
    remaining: ix.boards.filter((n) => !nodes.has(n.id)).map((n) => n.id),
  };
}
const boundOpacity = (n: number) => Math.min(1, Math.max(n, 0));
