// The automatic read path only returns plain data from the listed XD properties.
// Keep editDocument, commands, arbitrary API programs and native handles out of it.
function kind(node) {
  return node && node.constructor && node.constructor.name || "Unknown";
}

function guid(node) {
  return node && typeof node.guid === "string" ? node.guid : null;
}

function artboardOf(node) {
  let current = node;
  while (current && kind(current) !== "Artboard") current = current.parent;
  return current;
}

function summary(node, depth, board) {
  const bounds = node.boundsInParent || node.bounds || {};
  const item = {
    guid: guid(node), name: String(node.name || "").slice(0, 300), type: kind(node),
    depth: depth, parentGuid: guid(node.parent), artboardGuid: guid(board),
    x: Number.isFinite(bounds.x) ? bounds.x : 0, y: Number.isFinite(bounds.y) ? bounds.y : 0,
    width: Number.isFinite(bounds.width) ? bounds.width : 0, height: Number.isFinite(bounds.height) ? bounds.height : 0
  };
  ["visible", "locked", "markedForExport", "fixedWhenScrolling", "fillEnabled", "strokeEnabled"].forEach(function (key) {
    if (typeof node[key] === "boolean") item[key] = node[key];
  });
  ["opacity", "rotation", "strokeWidth"].forEach(function (key) {
    if (Number.isFinite(node[key])) item[key] = node[key];
  });
  if (item.type === "Artboard") item.viewportHeight = node.viewportHeight;
  if (typeof node.symbolId === "string") item.symbolId = node.symbolId;
  if (typeof node.isMaster === "boolean") item.isMaster = node.isMaster;
  if (typeof node.text === "string") {
    item.text = node.text.slice(0, 200);
    if (node.text.length > 200) item.textTruncated = true;
    item.fontFamily = node.fontFamily; item.fontStyle = node.fontStyle;
    item.fontSize = node.fontSize; item.lineSpacing = node.lineSpacing;
  }
  if (item.type === "Rectangle" && node.cornerRadii) item.cornerRadii = node.cornerRadii;
  if (node.fill && typeof node.fill.toHex === "function") item.fill = node.fill.toHex(true);
  if (node.stroke && typeof node.stroke.toHex === "function") item.stroke = node.stroke.toHex(true);
  return item;
}

function readLive(query, scenegraph, interactions, assets) {
  const offset = query.offset || 0;
  const limit = Math.min(query.limit || 100, 500);
  const term = (query.query || "").toLowerCase();
  const output = [];
  let total = 0;
  function page() {
    const more = offset + output.length < total;
    return { total: total, offset: offset, returned: output.length, hasMore: more, nextOffset: more ? offset + output.length : null };
  }
  function include(node, depth, board) {
    if (term && ![node.guid, node.name, node.text].some(function (value) {
      return typeof value === "string" && value.toLowerCase().indexOf(term) >= 0;
    })) return;
    if (total++ >= offset && output.length < limit) output.push(summary(node, depth, board));
  }

  if (query.type === "selection") {
    const selection = scenegraph.selection;
    selection.items.forEach(function (node) { include(node, 0, artboardOf(node)); });
    return Object.assign(page(), {
      items: output,
      includingLockedCount: (selection.itemsIncludingLocked || selection.items).length,
      editContextGuid: guid(selection.editContext), insertionParentGuid: guid(selection.insertionParent),
      focusedArtboardGuid: guid(selection.focusedArtboard)
    });
  }
  if (query.type === "artboards") {
    scenegraph.root.children.forEach(function (node) {
      if (kind(node) === "Artboard") include(node, 0, node);
    });
    return Object.assign(page(), { artboards: output });
  }
  if (query.type === "assets") {
    if (!assets) throw new Error("当前 XD 未提供文档资源库。");
    function hex(color) {
      return color && typeof color.toHex === "function" ? color.toHex(true) : null;
    }
    function add(entry) {
      if (term && ![entry.name, entry.color, entry.fontFamily, entry.fill].some(function (v) {
        return typeof v === "string" && v.toLowerCase().indexOf(term) >= 0;
      })) return;
      if (total++ >= offset && output.length < limit) output.push(entry);
    }
    if (query.kind !== "characterStyles") {
      assets.colors.get().forEach(function (asset) {
        if (asset.colorStops) {
          add({ type: "gradient", name: asset.name, gradientType: asset.gradientType,
            colorStops: asset.colorStops.map(function (c) { return { stop: c.stop, color: hex(c.color) }; }) });
        } else add({ type: "color", name: asset.name, color: hex(asset.color) });
      });
    }
    if (query.kind !== "colors") {
      assets.characterStyles.get().forEach(function (asset) {
        const style = asset.style;
        add({ type: "characterStyle", name: asset.name, fontFamily: style.fontFamily, fontStyle: style.fontStyle,
          fontSize: style.fontSize, fill: hex(style.fill), charSpacing: style.charSpacing, lineSpacing: style.lineSpacing,
          underline: style.underline, strikethrough: style.strikethrough, textTransform: style.textTransform, textScript: style.textScript });
      });
    }
    return Object.assign(page(), { assets: output });
  }
  if (query.type === "layers") {
    const maxDepth = query.maxDepth === undefined ? 32 : query.maxDepth;
    let depthLimited = false;
    function visit(node, depth, board) {
      if (kind(node) === "Artboard") board = node;
      include(node, depth, board);
      if (!node.children) return;
      if (depth >= maxDepth) {
        if (node.children.length) depthLimited = true;
        return;
      }
      node.children.forEach(function (child) { visit(child, depth + 1, board); });
    }
    if (query.rootGuid) {
      const root = scenegraph.getNodeByGUID(query.rootGuid);
      if (!root) throw new Error("找不到指定图层。请刷新文档并核对 GUID。");
      visit(root, 0, artboardOf(root));
    } else {
      scenegraph.root.children.forEach(function (node) { visit(node, 0, null); });
    }
    return Object.assign(page(), { layers: output, depthLimited: depthLimited });
  }
  if (query.type === "interactions") {
    const all = interactions && interactions.allInteractions;
    if (!Array.isArray(all)) throw new Error("当前 XD 版本没有提供 allInteractions，请改用已保存文件检查。");
    all.forEach(function (group) {
      const node = group.triggerNode;
      const board = artboardOf(node);
      if (query.sourceGuid && guid(node) !== query.sourceGuid) return;
      if (query.artboardGuid && guid(board) !== query.artboardGuid) return;
      group.interactions.forEach(function (link) {
        const action = link.action || {};
        const target = action.destination;
        if (query.destinationGuid && guid(target) !== query.destinationGuid) return;
        if (query.action && action.type !== query.action) return;
        if (total++ < offset || output.length >= limit) return;
        output.push({
          sourceGuid: guid(node), sourceName: node && node.name, artboardGuid: guid(board),
          trigger: link.trigger && link.trigger.type, action: action.type,
          destinationGuid: guid(target), destinationName: target && target.name,
          transition: action.transition && action.transition.type
        });
      });
    });
    const flows = interactions.flows;
    return Object.assign(page(), {
      interactions: output,
      flows: Array.isArray(flows) ? flows.slice(0, 100).map(function (flow) {
        return { name: flow.name, homeArtboardGuid: guid(flow.homeArtboard) };
      }) : null,
      flowCount: Array.isArray(flows) ? flows.length : null
    });
  }
  throw new Error("不支持此只读查询。");
}

module.exports = { readLive: readLive };
