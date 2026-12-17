import { checkSnapshot, indexDoc, type Item, type Snapshot } from "./model.js";
import { fingerprint } from "./files.js";

export type Scope = {
  boards?: string[];
  paths?: string[];
  ids?: string[];
  pages?: string[];
  sections?: string[];
  follow?: number;
  exclude?: string[];
  excludeHidden?: boolean;
  excludeAssets?: string[];
  includeComments?: boolean;
  includeDefinitions?: boolean;
  allStates?: boolean;
  entries?: string[];
};
export function select(doc: Snapshot, options: Scope = {}) {
  const idx = indexDoc(doc),
    selected = new Set<string>(),
    excluded = new Set(options.exclude ?? []);
  function pick(items: Item[], label: string) {
    if (!items.length) throw Error("Unknown selection: " + label);
    if (items.length > 1) throw Error("Ambiguous selection. Use the exact node ID: " + label);
    selected.add(items[0].id);
  }
  for (const q of options.boards ?? [])
    pick(
      idx.boards.filter((n) => n.id === q || n.name === q),
      q
    );
  for (const id of options.ids ?? []) pick(idx.by.has(id) ? [idx.by.get(id)!] : [], id);
  for (const p of options.paths ?? [])
    pick(
      doc.nodes.filter((n) => idx.path(n.id) === p),
      p
    );
  const pageIds = new Set(
    (options.pages ?? []).flatMap((s) => [s, ...(doc.pages ?? []).filter((p) => p.name === s).map((p) => p.id)])
  );
  if (pageIds.size || options.sections?.length) {
    for (const n of idx.roots)
      if (pageIds.has(n.page ?? "") || options.sections?.includes(n.section ?? "")) selected.add(n.id);
    if (!selected.size) throw Error("Page or section selection returned no roots.");
  }
  const requested = [...selected],
    follow = options.follow ?? 0;
  if (!selected.size) for (const n of idx.roots) selected.add(n.id);
  for (const id of excluded) if (!idx.by.has(id)) throw Error("Unknown excluded layer " + id);
  for (const n of doc.nodes)
    if ((n.parent && excluded.has(n.parent)) || (options.excludeHidden && n.visible === false)) excluded.add(n.id);
  const keep = new Set<string>(),
    added = new Set<string>(),
    visited = new Set<string>();
  const outgoing = new Map<string, string[]>(),
    symbols = new Map<string, string[]>();
  for (const w of doc.wires)
    if (w.to && w.enabled !== false) {
      const list = outgoing.get(w.source) ?? [];
      list.push(w.to);
      outgoing.set(w.source, list);
    }
  for (const n of idx.roots)
    if (n.symbol && n.role === "definition") {
      const list = symbols.get(n.symbol) ?? [];
      list.push(n.id);
      symbols.set(n.symbol, list);
    }
  const todo = [...selected].map((id) => ({ id, distance: 0 }));
  for (let j = 0; j < todo.length; j++) {
    const { id, distance } = todo[j];
    if (visited.has(id) || !idx.by.has(id)) continue;
    visited.add(id);
    const add = (target: string, level: number) => {
      if (visited.has(target) || selected.has(target) || added.has(target)) return;
      added.add(target);
      todo.push({ id: target, distance: level });
    };
    for (const n of idx.branch(id)) {
      if (
        excluded.has(n.id) ||
        (n.parent && excluded.has(n.parent)) ||
        (options.excludeHidden && n.visible === false)
      ) {
        excluded.add(n.id);
        continue;
      }
      keep.add(n.id);
      if (options.includeDefinitions !== false && n.main && idx.by.has(n.main)) add(n.main, distance);
      if (options.includeDefinitions !== false && n.symbol && options.allStates !== false)
        for (const def of symbols.get(n.symbol) ?? []) add(def, distance);
      if (distance < follow)
        for (const to of outgoing.get(n.id) ?? []) {
          const b = idx.board.get(to);
          if (b) add(b, distance + 1);
        }
    }
  }
  const blocked = new Set(options.excludeAssets),
    used = new Set<string>();
  const privateDigests = new Set([...blocked].map((id) => doc.assets[id]?.digest).filter(Boolean));
  for (const [id, v] of Object.entries(doc.assets)) if (v.digest && privateDigests.has(v.digest)) blocked.add(id);
  const nodes: Item[] = [];
  for (const it of doc.nodes) {
    if (!keep.has(it.id)) continue;
    const n = { ...it };
    if (n.parent && !keep.has(n.parent)) delete n.parent;
    if (n.asset && blocked.has(n.asset)) {
      delete n.asset;
      n.note = "Image excluded";
    }
    if (n.fallback && blocked.has(n.fallback)) {
      delete n.fallback;
      n.note = "Fallback excluded";
    }
    if (n.fallback && doc.assets[n.fallback]) used.add(n.fallback);
    if (n.asset) used.add(n.asset);
    nodes.push(n);
  }
  if (!nodes.length) throw Error("Empty selection after exclusions.");
  const wires = doc.wires
    .filter((w) => keep.has(w.source))
    .map((w) => (w.to && !keep.has(w.to) ? { ...w, reason: "Destination outside selection" } : w));
  const entries = options.entries ?? doc.starts.filter((x) => keep.has(x));
  if (entries.some((id) => !keep.has(id))) throw Error("Entry is outside selection.");
  const clipped = nodes.length !== doc.nodes.length;
  const view: Snapshot = {
    ...doc,
    nodes,
    wires,
    starts: entries,
    selection: requested,
    partial: doc.partial || clipped,
    comments: options.includeComments ? doc.comments?.filter((c) => !c.node || keep.has(c.node)) : undefined,
    assets: Object.fromEntries(Object.entries(doc.assets).filter(([id]) => used.has(id))),
  };
  if (clipped) {
    const refs = new Set(
      view.nodes.flatMap((n) => [n.variable, ...Object.values(n.bindings ?? {})]).filter(Boolean)
    );
    const vars = new Map(doc.variables?.map((v) => [v.id, v]));
    for (const id of refs)
      if (id)
        for (const value of Object.values(vars.get(id)?.values ?? {}))
          if (value && typeof value === "object") refs.add(value.alias);
    view.variables = doc.variables?.filter((v) => refs.has(v.id));
    view.pages = doc.pages?.filter((p) => nodes.some((n) => n.page === p.id));
  }
  return {
    view: checkSnapshot(view),
    requested,
    added: [...added].filter((id) => keep.has(id)),
    omitted: doc.nodes.length - nodes.length,
    external: wires.filter((w) => w.reason).map((w) => w.id),
  };
}
export function countBy<T>(items: T[], fn: (t: T) => string) {
  const res: Record<string, number> = Object.create(null);
  for (const i of items) {
    const k = fn(i);
    res[k] = (res[k] ?? 0) + 1;
  }
  return res;
}
export function inspect(doc: Snapshot, batchSize = 1800, byteLimit = 6 * 1024 * 1024) {
  const idx = indexDoc(doc),
    links = countBy(doc.wires, (w) => idx.board.get(w.source) ?? "");
  const risks: { id: string; kind: string }[] = [],
    assets = new Map<string, string[]>(),
    fonts = new Set<string>();
  const entries = idx.roots.map((b) => {
    const subtree = idx.branch(b.id),
      types = countBy(subtree, (n) => n.kind),
      pics = new Set<string>(),
      deps = new Set<string>();
    let estimate = 0,
      bytes = 0;
    const before = risks.length;
    for (const n of subtree) {
      bytes += Buffer.byteLength(JSON.stringify(n)) + 1;
      if (n.estimate) estimate++;
      for (const face of [n, ...(n.runs ?? [])]) {
        const family = face.family ?? n.family;
        if (family) fonts.add(family + " / " + (face.style ?? n.style ?? "Regular"));
      }
      if (n.main) deps.add(n.main);
      if (n.asset) {
        pics.add(n.asset);
        const list = assets.get(n.asset) ?? [];
        list.push(n.id);
        assets.set(n.asset, list);
      }
      const add = (kind: string) => risks.push({ id: n.id, kind });
      if (n.visible === false) add("hidden");
      if (
        n.text &&
        /[\w.+-]+@[\w.-]+\.\w{2,}|(?:\+?\d[\d \-]{8,}\d)|(?:secret|password|token|密钥|密码)\s*[=:：]/i.test(n.text)
      )
        add("possible-private-text");
      if (n.asset && !doc.assets[n.asset]) add("missing-image");
      if (n.asset && (n.crop || n.fit === "CROP")) add("uncropped-original");
      if (n.mask || n.clip) add("mask-or-clip");
      if (n.repeat) add("repeat-grid");
      if (n.note) add("unresolved");
      if (n.gradient || n.effects?.length || (n.blend && !["NORMAL", "PASS_THROUGH"].includes(n.blend)))
        add("render-compare");
      if (n.kind === "INSTANCE" && !n.main) add("missing-component");
      if (n.text !== undefined && !n.family) add("missing-font-family");
    }
    return {
      id: b.id,
      name: b.name,
      role: b.role,
      page: b.page,
      section: b.section,
      width: b.width,
      height: b.height,
      types,
      nodes: subtree.length,
      images: [...pics],
      wires: links[b.id] ?? 0,
      risks: risks.length - before,
      estimatedTextBoxes: estimate,
      dependencies: [...deps],
      jsonBytes: bytes,
      fixed: subtree.filter((n) => n.fixed).length,
    };
  });
  const batches: {
    id: string;
    roots: string[];
    images: string[];
    nodes: number;
    bytes: number;
    oversize: boolean;
    dependencies: string[];
  }[] = [];
  let current: (typeof batches)[number] | undefined;
  for (const e of entries) {
    const cost = (a: string[]) =>
      e.jsonBytes +
      e.images
        .filter((k) => !a.includes(k))
        .reduce((s, k) => s + Math.ceil(((doc.assets[k]?.bytes ?? 0) * 4) / 3), 0);
    if (!current || current.nodes + e.nodes > batchSize || current.bytes + cost(current.images) > byteLimit) {
      current = {
        id: "part-" + (batches.length + 1),
        roots: [],
        images: [],
        nodes: 0,
        bytes: 0,
        oversize: false,
        dependencies: [],
      };
      batches.push(current);
    }
    current.bytes += cost(current.images);
    current.nodes += e.nodes;
    current.roots.push(e.id);
    current.dependencies.push(...e.dependencies);
    current.images = [...new Set([...current.images, ...e.images])];
    current.oversize = current.nodes > batchSize || current.bytes > byteLimit;
  }
  for (const b of batches) b.dependencies = [...new Set(b.dependencies)].filter((id) => !b.roots.includes(id));
  const boards = entries.filter((b) => !b.role),
    rank = (fn: (n: (typeof boards)[number]) => number) => [...boards].sort((a, b) => fn(b) - fn(a))[0];
  const overlay = doc.wires.find((w) => w.action === "OVERLAY");
  const pair = boards.find(
    (i) => /_Light$/i.test(i.name) && boards.some((b) => b.name === i.name.replace(/_Light$/i, "_Dark"))
  );
  const pilot = {
    dense: rank((b) => b.types.TEXT ?? 0)?.id,
    long: rank((b) => b.height)?.id,
    light: pair?.id,
    dark: pair ? boards.find((b) => b.name === pair.name.replace(/_Light$/i, "_Dark"))?.id : undefined,
    overlay: overlay ? idx.board.get(overlay.source) : undefined,
  };
  const images = [...assets].map(([id, usedBy]) => ({
    id,
    usedBy,
    present: !!doc.assets[id],
    included: !!doc.assets[id]?.data,
    bytes: doc.assets[id]?.bytes ?? 0,
    digest: doc.assets[id]?.digest,
    mime: doc.assets[id]?.mime,
  }));
  const warnings = doc.warnings.concat(
    doc.wires
      .filter((w) => !idx.by.has(w.source) || (w.to && !idx.by.has(w.to)))
      .map((w) => "Unresolved link " + w.id)
  );
  return {
    summary: {
      id: doc.id,
      name: doc.name,
      origin: doc.origin,
      version: doc.version,
      nodes: doc.nodes.length,
      boards: idx.boards.length,
      definitions: entries.length - boards.length,
      types: countBy(doc.nodes, (n) => n.kind),
      fonts: [...fonts],
      images: images.length,
      assetBytes: images.reduce((s, v) => s + v.bytes, 0),
      wires: doc.wires.length,
      starts: doc.starts,
      partial: !!doc.partial,
      comments: doc.comments?.length ?? 0,
      warningCount: warnings.length,
      risks: countBy(risks, (r) => r.kind),
      batches: batches.length,
      pilot,
      expandedRefs: doc.expandedRefs ?? 0,
    },
    entries,
    risks,
    images,
    batches,
    warnings,
  };
}
export function handoff(doc: Snapshot, strategy = "editable") {
  const missing = Object.entries(doc.assets)
    .filter(([, a]) => !a.data)
    .map(([k]) => k);
  return {
    strategy,
    document: doc.id,
    sourceVersion: doc.version,
    identity: fingerprint(doc.nodes.map((n) => [n.id, n.name, n.parent])),
    local: [
      "Inspect scope and hidden layers",
      "Open the local bridge plugin in an editable Figma sandbox file",
      "Preview package and confirm import",
      "Export mapping and snapshot for comparison",
    ],
    remote: [
      "Requires a separate supported remote Figma MCP connection and file edit access",
      "Upload newly approved images separately",
      "This local server never sends the package to remote MCP",
    ],
    missingImages: missing,
    external: doc.wires.filter((w) => w.reason).length,
    review: doc.nodes.filter((n) => n.mask || n.effects?.length || n.note || n.repeat).map((n) => n.id),
    guidance:
      strategy === "visual"
        ? "Prefer provided PNG fallbacks for unsupported layers."
        : strategy === "reuse"
          ? "Match approved library components before local reconstruction."
          : "Keep native text and vector objects where supported.",
  };
}
