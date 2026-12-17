// XD UXP module. Only the Apply handler calls run(), inside application.editDocument.
// The exchange format accepts literal geometry and embedded image bytes, never code or file URLs.
var FIELDS = [
  "name",
  "text",
  "x",
  "y",
  "width",
  "height",
  "fill",
  "stroke",
  "strokeWidth",
  "radii",
  "visible",
  "locked",
  "opacity",
  "family",
  "style",
  "size",
  "lineHeight",
  "tracking",
  "asset",
  "note",
];
var TYPES = [
  "FRAME",
  "RECTANGLE",
  "ELLIPSE",
  "GROUP",
  "COMPONENT",
  "COMPONENT_SET",
  "INSTANCE",
  "VECTOR",
  "LINE",
  "BOOLEAN_OPERATION",
  "TEXT",
];
function finite(v) {
  return typeof v === "number" && isFinite(v) && Math.abs(v) <= 10000000;
}
function valid(v) {
  return (
    typeof v === "string" &&
    v.length > 0 &&
    v.length < 1025 &&
    ["constructor", "prototype", "__proto__"].indexOf(v) < 0
  );
}
function hex(v) {
  return typeof v === "string" && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v);
}
function validate(t) {
  if (
    !t ||
    t.format !== "figma-xd/1" ||
    !/^[0-9a-f]{64}$/.test(t.batch) ||
    !Array.isArray(t.nodes) ||
    !Array.isArray(t.changes) ||
    !t.assets ||
    !t.instances ||
    !valid(t.source) ||
    ["boards", "variants", "text", "theme", "properties", "images", "notes"].indexOf(t.mode) < 0
  )
    throw Error("格式错误，请使用 MCP 生成的 XD 回传文件。");
  var create = t.mode === "boards" || t.mode === "variants";
  if (create ? !t.nodes.length || t.changes.length : !t.changes.length || t.nodes.length || !valid(t.target))
    throw Error("没有适用操作，或回传模式冲突。");
  if (t.nodes.length > 30000 || t.changes.length > 10000) throw Error("请按画板分批导出。");
  var depth = Object.create(null),
    chars = 0;
  Object.keys(t.assets).forEach(function (id) {
    var asset = t.assets[id];
    if (
      !valid(id) ||
      !asset ||
      !/^image\/(png|jpeg|gif|webp)$/.test(asset.mime) ||
      typeof asset.data !== "string" ||
      asset.data.length > 33554432 ||
      !/^[a-zA-Z0-9+/]+={0,2}$/.test(asset.data)
    )
      throw Error("图片格式错误。");
    chars += asset.data.length;
    if (chars > 112000000) throw Error("请减少导入的图片。");
  });
  t.nodes.forEach(function (n) {
    if (
      !n ||
      !valid(n.id) ||
      depth[n.id] ||
      TYPES.indexOf(n.kind) < 0 ||
      typeof n.name !== "string" ||
      ![n.x, n.y, n.width, n.height].every(finite) ||
      n.width < 0 ||
      n.height < 0 ||
      (n.parent ? !depth[n.parent] : n.kind !== "FRAME") ||
      (n.fill && !hex(n.fill)) ||
      (n.stroke && !hex(n.stroke)) ||
      (n.asset && (!valid(n.asset) || !t.assets[n.asset]))
    )
      throw Error("节点数据或父层无效 " + (n && n.id));
    if (
      n.path &&
      (typeof n.path !== "string" ||
        n.path.length > 2000000 ||
        !/^[Mm][MmLlHhVvAaZzCcQqSsTt\d+.,eE\s-]*$/.test(n.path))
    )
      throw Error("矢量路径无效。");
    depth[n.id] = n.parent ? depth[n.parent] + 1 : 1;
    if (depth[n.id] > 128) throw Error("图层层级过深。");
  });
  var seen = Object.create(null);
  t.changes.forEach(function (c) {
    if (!valid(c.target) || FIELDS.indexOf(c.field) < 0) throw Error("不支持的回传字段。");
    if (
      (t.mode === "text" && c.field !== "text") ||
      (t.mode === "theme" && c.field !== "fill") ||
      (t.mode === "images" && c.field !== "asset") ||
      (t.mode === "notes" && c.field !== "note")
    )
      throw Error("字段与回传模式不符。");
    var k = c.target + "/" + c.field;
    if (c.field !== "note" && seen[k]) throw Error("重复的修改目标。");
    seen[k] = true;
    var f = c.field,
      v = c.to;
    if (
      ["asset"].indexOf(f) >= 0
        ? !valid(v) || !t.assets[v]
        : ["name", "text", "family", "style", "note"].indexOf(f) >= 0
          ? typeof v !== "string" || v.length > 1000000
          : ["fill", "stroke"].indexOf(f) >= 0
            ? !hex(v)
            : ["visible", "locked"].indexOf(f) >= 0
              ? typeof v !== "boolean"
              : f === "radii"
                ? !Array.isArray(v) || !v.length || !v.every(finite)
                : !finite(v)
    )
      throw Error("字段值无效 " + f);
  });
  return t;
}
function parse(text) {
  if (typeof text !== "string" || text.length > 209715200) throw Error("文件过大。");
  return validate(
    JSON.parse(text, function (key, value) {
      if (["__proto__", "prototype", "constructor"].indexOf(key) >= 0) throw Error("无效的对象键。");
      return value;
    })
  );
}
function describe(t) {
  var roots = t.nodes.filter(function (n) {
    return !n.parent;
  });
  var names = roots.slice(0, 8).map(function (n) {
    return n.name;
  });
  var changes = t.changes.slice(0, 16).map(function (c) {
    return c.target + " · " + c.field + " → " + String(c.to).slice(0, 96);
  });
  return (
    "Figma 回传 · " +
    t.mode +
    "\n新画板 " +
    roots.length +
    " · 节点 " +
    t.nodes.length +
    " · 修改 " +
    t.changes.length +
    " · 图片 " +
    Object.keys(t.assets).length +
    "\n" +
    names.concat(changes).join("\n") +
    (t.changes.length > 16 || roots.length > 8 ? "\n其余项目请核对回传清单。" : "")
  );
}
function color(sg, v) {
  if (!hex(v)) throw Error("颜色格式错误。");
  if (v.length === 7) return new sg.Color(v);
  return new sg.Color({
    r: parseInt(v.slice(1, 3), 16),
    g: parseInt(v.slice(3, 5), 16),
    b: parseInt(v.slice(5, 7), 16),
    a: parseInt(v.slice(7), 16),
  });
}
function current(node, field) {
  if (field === "fill" || field === "stroke") {
    var value = node[field];
    if (!value || typeof value.toHex !== "function" || node[field + "Enabled"] === false) return null;
    return (
      value.toHex(true) + (value.a !== undefined && value.a < 255 ? ("0" + value.a.toString(16)).slice(-2) : "")
    ).toUpperCase();
  }
  if (field === "x" || field === "y") return node.boundsInParent && node.boundsInParent[field];
  if (field === "radii") {
    var r = node.cornerRadii;
    return r ? [r.topLeft, r.topRight, r.bottomRight, r.bottomLeft] : undefined;
  }
  if (field === "tracking") return node.charSpacing / 10;
  var prop =
    { family: "fontFamily", style: "fontStyle", size: "fontSize", lineHeight: "lineSpacing" }[field] || field;
  return node[prop];
}
function same(old, value) {
  if (typeof old === "number" && typeof value === "number") return Math.abs(old - value) <= 0.01;
  if (Array.isArray(value) && Array.isArray(old) && old.length === 1)
    return value.every(function (x) {
      return x === old[0];
    });
  return old === value || JSON.stringify(old) === JSON.stringify(value);
}
function run(t, sg, selection, commands, documentGuid) {
  validate(t);
  if (t.target && t.target !== documentGuid) throw Error("XD 文档编号不匹配，请刷新快照和对象映射。");
  var by = Object.create(null),
    kids = Object.create(null),
    mapping = Object.create(null),
    warnings = [],
    images = Object.create(null);
  var ready = [],
    skipped = 0;
  function image(key) {
    var a = t.assets[key];
    if (!images[key]) images[key] = new sg.ImageFill("data:" + a.mime + ";base64," + a.data);
    return images[key];
  }
  function locate(id) {
    var n = sg.getNodeByGUID(id);
    if (!n) throw Error("找不到目标图层 " + id);
    return n;
  }
  function position(n, x, y) {
    var bounds = n.boundsInParent || { x: 0, y: 0 };
    n.moveInParentCoordinates(x - bounds.x, y - bounds.y);
  }
  function radii(n, r) {
    if (r.length === 4) n.cornerRadii = { topLeft: r[0], topRight: r[1], bottomRight: r[2], bottomLeft: r[3] };
    else n.setAllCornerRadii(r[0]);
  }
  // Validate all existing targets before any mutation. Image fills are not byte-readable in XD.
  t.changes.forEach(function (c) {
    var n = locate(c.target);
    if (c.field === "asset") {
      image(c.to);
      if (n.locked || !("fill" in n)) throw Error("图片层不可编辑 " + c.target);
      warnings.push("请核对原图片及裁剪位置 " + c.target);
    } else if (c.field !== "note") {
      var v = current(n, c.field);
      if (same(c.to, v)) {
        skipped++;
        return;
      }
      if (v === undefined || !same(c.from, v))
        throw Error("目标属性已变化，请重新生成预览 " + c.target + " / " + c.field);
      if (n.locked && c.field !== "locked") throw Error("目标已锁定 " + c.target);
    }
    ready.push({ c: c, n: n });
  });
  t.nodes.forEach(function (n) {
    by[n.id] = n;
    if (n.parent) (kids[n.parent] || (kids[n.parent] = [])).push(n);
    if (n.asset) image(n.asset);
    var id = t.instances[n.id] || (n.main && t.instances[n.main]);
    if (id && n.kind === "INSTANCE") locate(id);
  });
  function style(n, item) {
    n.name = item.name;
    if (item.asset) n.fill = image(item.asset);
    else if (item.fill) n.fill = color(sg, item.fill);
    else if ("fillEnabled" in n && item.kind !== "TEXT") n.fillEnabled = false;
    if (item.stroke) {
      n.stroke = color(sg, item.stroke);
      if (finite(item.strokeWidth)) n.strokeWidth = item.strokeWidth;
    } else if ("strokeEnabled" in n && item.kind !== "LINE") n.strokeEnabled = false;
    if (item.radii && item.radii.length && n.setAllCornerRadii) radii(n, item.radii);
    if (finite(item.opacity)) n.opacity = item.opacity;
    if (item.visible === false) n.visible = false;
    if (item.fixed && "fixedWhenScrolling" in n) n.fixedWhenScrolling = true;
  }
  function applyOverrides(parent, template) {
    var actual = parent.children ? Array.prototype.slice.call(parent.children) : [];
    // SceneNodeList can expose at() without indexed access.
    if (parent.children && typeof parent.children.at === "function" && (!actual.length || !actual[0])) {
      actual = [];
      for (var z = 0; z < parent.children.length; z++) actual.push(parent.children.at(z));
    }
    var parts = kids[template.id] || [];
    parts.forEach(function (item) {
      var matches = actual.filter(function (n) {
        return n.name === item.name;
      });
      if (matches.length !== 1) {
        warnings.push("请手工核对组件子层 " + item.id);
        return;
      }
      var target = matches[0];
      try {
        if (item.kind === "TEXT" && target instanceof sg.Text && typeof item.text === "string") {
          if (typeof target.updateText === "function") target.updateText(item.text);
          else target.text = item.text;
        }
        if (item.asset && "fill" in target) target.fill = image(item.asset);
        else if (item.fill && "fill" in target) target.fill = color(sg, item.fill);
        if (typeof item.visible === "boolean") target.visible = item.visible;
        mapping[item.id] = target.guid;
        if (kids[item.id]) applyOverrides(target, item);
      } catch (e) {
        warnings.push("请手工核对组件覆盖值 " + item.name);
      }
    });
  }
  function drawChildren(items, board, x, y) {
    var result = [],
      masked = [],
      mask = null;
    function finishMask() {
      if (!mask) return;
      if (masked.length && commands.createMaskGroup) {
        if (commands.bringToFront) {
          selection.items = [mask];
          commands.bringToFront();
        }
        selection.items = masked.concat(mask);
        commands.createMaskGroup();
        result.push(selection.items[0]);
      } else {
        warnings.push("请核对蒙版 " + mask.name);
        result.push(mask);
        result = result.concat(masked);
      }
      mask = null;
      masked = [];
    }
    items.forEach(function (child) {
      if (child.mask) finishMask();
      var node = draw(child, board, x, y);
      if (!node) return;
      if (child.mask) mask = node;
      else if (mask) masked.push(node);
      else result.push(node);
    });
    finishMask();
    return result;
  }
  function draw(item, board, px, py) {
    var x = px + item.x,
      y = py + item.y,
      n,
      children = kids[item.id] || [];
    var master = t.instances[item.id] || (item.main && t.instances[item.main]);
    if (master && item.kind === "INSTANCE") {
      var original = locate(master);
      if (!sg.SymbolInstance || !(original instanceof sg.SymbolInstance))
        throw Error("目标不是可复用的 XD 组件实例。");
      selection.items = [original];
      commands.duplicate();
      n = selection.items[0];
      if (!n || n === original) throw Error("复制 XD 组件失败。");
      if (n.parent !== board) {
        n.removeFromParent();
        board.addChild(n);
      }
      n.name = item.name;
      position(n, x, y);
      applyOverrides(n, item);
      warnings.push("已复用组件，请核对实例覆盖项 " + item.name);
    } else if (
      ["GROUP", "FRAME", "COMPONENT", "COMPONENT_SET", "BOOLEAN_OPERATION", "INSTANCE"].indexOf(item.kind) >= 0 &&
      !item.asset
    ) {
      var group = [],
        background;
      if (item.fill || item.stroke) {
        background = new sg.Rectangle();
        background.width = Math.max(0.01, item.width);
        background.height = Math.max(0.01, item.height);
        style(background, item);
        board.addChild(background);
        position(background, x, y);
        group.push(background);
      }
      group = group.concat(drawChildren(children, board, x, y));
      if (!group.length) {
        warnings.push("忽略空组 " + item.id);
        return null;
      }
      n = group[0];
      if (group.length > 1) {
        selection.items = group;
        commands.group();
        n = selection.items[0];
        n.name = item.name;
        if (finite(item.opacity)) n.opacity = item.opacity;
        if (item.visible === false) n.visible = false;
      } else warnings.push("单子层组未额外建组 " + item.id);
    } else {
      if (item.kind === "TEXT" && !item.asset) {
        n = new sg.Text();
        n.text = item.text || "";
        if (item.family) n.fontFamily = item.family;
        if (item.style) n.fontStyle = item.style;
        if (item.size) n.fontSize = item.size;
        if (item.lineHeight) n.lineSpacing = item.lineHeight;
        if (finite(item.tracking)) n.charSpacing = Math.round(item.tracking * 10);
        if (item.box && item.box !== "WIDTH_AND_HEIGHT" && item.width && item.height)
          n.areaBox = { width: item.width, height: item.height };
        if (item.align && sg.Text["ALIGN_" + item.align]) n.textAlign = sg.Text["ALIGN_" + item.align];
      } else if ((item.kind === "VECTOR" || item.kind === "LINE") && !item.asset) {
        n = new sg.Path();
        n.pathData = item.path || "M 0 0 L " + item.width + " " + item.height;
      } else {
        n = item.kind === "ELLIPSE" ? new sg.Ellipse() : new sg.Rectangle();
        n.width = Math.max(0.01, item.width);
        n.height = Math.max(0.01, item.height);
      }
      style(n, item);
      if (item.kind === "TEXT" && item.runs && item.runs.length && !item.asset) {
        var ranges = item.runs.map(function (r) {
          var v = {
            length: r.end - r.start,
            fontFamily: r.family || item.family,
            fontStyle: r.style || item.style,
            fontSize: r.size || item.size,
            underline: !!r.underline,
            strikethrough: !!r.strike,
          };
          if (r.fill) v.fill = color(sg, r.fill);
          if (finite(r.tracking)) v.charSpacing = Math.round(r.tracking * 10);
          return v;
        });
        if (
          ranges.reduce(function (sum, v) {
            return sum + v.length;
          }, 0) === n.text.length
        )
          n.styleRanges = ranges;
        else warnings.push("文字范围需复核 " + item.id);
      }
      board.addChild(n);
      if (item.matrix && typeof n.rotateAround === "function") {
        var angle = (Math.atan2(item.matrix[1], item.matrix[0]) * 180) / Math.PI;
        if (angle) n.rotateAround(angle, { x: 0, y: 0 });
      }
      position(n, x, y);
    }
    mapping[item.id] = n.guid;
    return n;
  }
  t.nodes
    .filter(function (n) {
      return !n.parent;
    })
    .forEach(function (item) {
      var board = new sg.Artboard();
      board.width = Math.max(1, item.width);
      board.height = Math.max(1, item.height);
      style(board, item);
      sg.root.addChild(board, 0);
      position(board, item.x, item.y);
      mapping[item.id] = board.guid;
      drawChildren(kids[item.id] || [], board, 0, 0);
    });
  ready.forEach(function (entry, i) {
    var c = entry.c,
      n = entry.n,
      f = c.field,
      v = c.to;
    if (f === "text") {
      if (typeof n.updateText === "function") n.updateText(v);
      else n.text = v;
    } else if (f === "fill" || f === "stroke") {
      n[f] = color(sg, v);
      n[f + "Enabled"] = true;
    } else if (f === "asset") {
      n.fill = image(v);
      n.fillEnabled = true;
    } else if (f === "radii") radii(n, v);
    else if (f === "x" || f === "y") {
      var b = n.boundsInParent;
      position(n, f === "x" ? v : b.x, f === "y" ? v : b.y);
    } else if (f === "tracking") n.charSpacing = Math.round(v * 10);
    else if (f === "note") {
      var note = new sg.Text(),
        bounds = n.globalBounds || n.boundsInParent;
      note.name = "Figma review " + c.source;
      note.text = "● " + v;
      note.fontSize = 14;
      note.fill = color(sg, "#AE165F");
      sg.root.addChild(note);
      position(note, bounds.x + bounds.width + 12, bounds.y + 20 * i);
      mapping[c.source] = note.guid;
    } else n[{ family: "fontFamily", style: "fontStyle", size: "fontSize", lineHeight: "lineSpacing" }[f] || f] = v;
  });
  t.nodes.forEach(function (item) {
    if (item.locked && mapping[item.id]) {
      var original = sg.getNodeByGUID(mapping[item.id]);
      if (original)
        try {
          original.locked = true;
        } catch (e) {
          warnings.push("请手工锁定 " + item.id);
        }
    }
  });
  return {
    applied: true,
    batch: t.batch,
    operationCount: t.nodes.length + ready.length,
    skipped: skipped,
    created: mapping,
    warnings: warnings,
  };
}
module.exports = { parse: parse, describe: describe, run: run };
