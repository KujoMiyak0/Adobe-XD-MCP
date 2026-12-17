import { layerSummary, loadAnalysisDocument, object, pageInfo, string, walkNodes } from "./xd.js";

type Entity = "artboard" | "layer" | "interaction";
type Action = "added" | "removed" | "modified";
type Options = {
  category?: Entity | "text"; change?: Action; artboardId?: string;
  offset?: number; limit?: number; includeValues?: boolean;
};
type Values = Record<string, string | number | boolean | undefined>;
type Item = {
  category: Entity; id: string; artboardId?: string; name: string;
  scope: string; fields: Values; fallback: boolean;
};
type Change = {
  category: Entity; change: Action; id: string; name: string; artboardId?: string;
  changedFields: string[]; textChanged: boolean; before?: Values; after?: Values;
};

function preview(values: Values, keys: string[]) {
  const output: Values = {};
  for (const key of keys) {
    const value = values[key];
    if (value === undefined) continue;
    output[key] = typeof value === "string" && value.length > 240 ? value.slice(0, 240) + "…" : value;
  }
  return output;
}

async function snapshot(path: string) {
  const doc = await loadAnalysisDocument(path);
  const groups = new Map<string, Item[]>();
  let missingIds = 0, nodes = 0, texts = 0;
  function put(item: Item) {
    if (item.fallback) missingIds++;
    const key = JSON.stringify([item.category, item.fallback, item.id]);
    const bucket = groups.get(key);
    if (bucket) bucket.push(item);
    else groups.set(key, [item]);
  }
  for (const board of doc.artboards) {
    walkNodes(board.node, (node, depth, parent) => {
      const layer = layerSummary(node, depth, nodes++);
      const id = string(node.id, string(node.guid));
      const parentId = string(parent?.id, string(parent?.guid));
      const scope = JSON.stringify([board.id, parentId]);
      const style = object(node.style);
      const shape = object(node.shape);
      const matrix = object(node.transform);
      if (layer.text !== undefined) texts++;
      const fields: Values = {
        name: layer.name, type: layer.type, artboardId: board.id, parentId, syncSourceGuid: layer.syncSourceGuid,
        symbolId: layer.symbolId, stateId: layer.stateId, isMaster: layer.isMaster,
        x: layer.x, y: layer.y, width: layer.width, height: layer.height, shape: string(shape?.type) || undefined,
        text: layer.text, fill: layer.fill, stroke: layer.stroke, fontFamily: layer.fontFamily, fontStyle: layer.fontStyle,
        fontSize: layer.fontSize, styleRunCount: layer.styleRunCount
      };
      function scalar(key: string, value: unknown) {
        if (typeof value === "number" || typeof value === "boolean" || typeof value === "string") fields[key] = value;
      }
      scalar("viewportHeight", node.viewportHeight);
      scalar("opacity", style?.opacity ?? node.opacity);
      scalar("visible", node.visible);
      scalar("locked", node.locked);
      scalar("strokeWidth", object(style?.stroke)?.width);
      for (const key of ["a", "b", "c", "d"]) scalar("transform." + key, matrix?.[key]);
      put({ category: depth === 0 ? "artboard" : "layer",
        id: id || JSON.stringify([scope, layer.type, layer.name]), fallback: !id,
        artboardId: board.id, name: layer.name, scope, fields });
    });
  }
  for (const link of doc.interactions) {
    const { sourceId, action, trigger, destinationType, destinationId, transition, duration, delay,
      easing, preserveScrollPosition, enabled } = link;
    put({
      category: "interaction", id: link.id || JSON.stringify([sourceId, action, trigger]), fallback: !link.id,
      artboardId: link.artboardId, name: link.sourceName, scope: sourceId,
      fields: { sourceId, action, trigger, destinationType, destinationId, transition, duration, delay,
        easing, preserveScrollPosition, enabled }
    });
  }
  return {
    groups, missingIds, boardIds: new Set(doc.artboards.map(board => board.id)),
    info: { documentName: doc.documentName, artboards: doc.artboards.length, layers: nodes - doc.artboards.length,
      text: texts, interactions: doc.interactions.length, hasInteractionData: doc.hasInteractionData }
  };
}

// A sync reference GUID can occur more than once. Never collapse those placements into a single Map value.
function byScope(items: Item[]) {
  const buckets = new Map<string, Item[]>();
  for (const item of items) {
    const group = buckets.get(item.scope);
    if (group) group.push(item);
    else buckets.set(item.scope, [item]);
  }
  return buckets;
}

export async function compareDocuments(beforePath: string, afterPath: string, options: Options = {}) {
  const before = await snapshot(beforePath);
  const after = await snapshot(afterPath);
  const { artboardId, offset = 0, limit = 50 } = options;
  if (artboardId && !before.boardIds.has(artboardId) && !after.boardIds.has(artboardId)) {
    throw new Error("Unknown artboardId in both documents. Check xd_list_artboards.");
  }
  const counts = () => ({ added: 0, removed: 0, modified: 0 });
  const summary = { artboards: counts(), layers: counts(), text: counts(), interactions: counts() };
  const changes: Change[] = [];
  let total = 0, duplicateIdGroups = 0, ordinalGroups = 0;
  function compare(left: Item | undefined, right: Item | undefined) {
    const item = (right ?? left)!;
    if (artboardId && left?.artboardId !== artboardId && right?.artboardId !== artboardId) return;
    const change = !left ? "added" : !right ? "removed" : "modified";
    const a = left?.fields ?? {}, b = right?.fields ?? {};
    const fields = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => a[k] !== b[k]);
    if (change === "modified" && !fields.length) return;
    const hasTextChange = item.category === "layer" && a.text !== b.text;
    const key = item.category === "artboard" ? "artboards" : item.category === "layer" ? "layers" : "interactions";
    summary[key][change]++;
    if (hasTextChange) summary.text[a.text === undefined ? "added" : b.text === undefined ? "removed" : "modified"]++;

    if (options.category === "text" ? !hasTextChange : options.category && options.category !== item.category) return;
    if (options.change && options.change !== change) return;
    if (total++ < offset || changes.length >= limit) return;
    const row: Change = { category: item.category, id: item.id, name: item.name, artboardId: item.artboardId,
      change, changedFields: fields, textChanged: hasTextChange };
    if (options.includeValues !== false) {
      if (left) row.before = preview(a, fields);
      if (right) row.after = preview(b, fields);
    }
    changes.push(row);
  }
  for (const key of new Set([...before.groups.keys(), ...after.groups.keys()])) {
    const older = before.groups.get(key) ?? [], newer = after.groups.get(key) ?? [];
    if (older.length <= 1 && newer.length <= 1) {
      compare(older[0], newer[0]);
      continue;
    }
    duplicateIdGroups++;
    const left = byScope(older), right = byScope(newer);
    for (const scope of new Set([...left.keys(), ...right.keys()])) {
      const a = left.get(scope) ?? [], b = right.get(scope) ?? [];
      if (a.length > 1 || b.length > 1) ordinalGroups++;
      for (let i = 0; i < Math.max(a.length, b.length); i++) compare(a[i], b[i]);
    }
  }
  return {
    before: before.info, after: after.info, summary, artboardId,
    diagnostics: { duplicateIdGroups, ordinalGroups, fallbackKeysBefore: before.missingIds, fallbackKeysAfter: after.missingIds },
    note: "Stable IDs first. Repeated IDs use artboard and parent, then occurrence order. Missing IDs use structural keys. Text is a subset of layer changes. Comparisons cover saved fields, not rendered pixels.",
    total, ...pageInfo(total, offset, changes.length), changes
  };
}
