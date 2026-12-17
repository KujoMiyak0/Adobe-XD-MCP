const BRIDGE_URL = "http://127.0.0.1:18743";
const BRIDGE_TOKEN = "xd-mcp-local-bridge-v1";
const POLL_INTERVAL_MS = 1200;

let panel;
let polling = false;
let pending = [];
let applying = false;
let visible = false;
let pollInFlight = false;
let receipt = null;
let reporting = false;
let feedback = "";
let previewId = null;
let localReturnReceipt = null;
let readingReturn = false;
let connectionError = "";

function bridgeFetch(path, options) {
  options = options || {};
  options.headers = Object.assign({}, options.headers || {}, {
    Authorization: "Bearer " + BRIDGE_TOKEN,
    "Content-Type": "application/json"
  });
  return fetch(BRIDGE_URL + path, options);
}

function documentInfo() {
  const doc = require("application").activeDocument;
  return { name: doc && doc.name || "", guid: doc && doc.guid || "" };
}

function sameDocument(command) {
  return !command.documentGuid || command.documentGuid === documentInfo().guid;
}

function errorText(error) {
  return error && error.message ? error.message : String(error);
}

function render() {
  if (!panel) return;
  const connection = panel.querySelector("#connection");
  const docName = panel.querySelector("#document");
  const queueCount = panel.querySelector("#queue-count");
  const queueList = panel.querySelector("#queue-list");
  const applyButton = panel.querySelector("#apply-next");
  const active = documentInfo();
  const mismatch = pending.length && !sameDocument(pending[0]);
  connection.textContent = polling ? "桥接已连接" : connectionError || "正在连接本机 MCP…";
  docName.textContent = active.name ? "当前文档：" + active.name : "当前没有打开的文档";
  panel.querySelector("#feedback").textContent = mismatch ? "文档已切换，不能在此文档应用。请切回原文档或忽略这组修改。" : feedback;
  queueCount.textContent = pending.length ? "本组操作：" + operationsOf(pending[0].operation).length : "待应用修改：0";
  applyButton.disabled = !pending.length || applying || !!mismatch || (!polling && !pending[0].local);
  panel.querySelector("#open-figma").disabled = !!pending.length || applying || readingReturn || !!receipt;
  panel.querySelector("#save-figma").disabled = !localReturnReceipt || applying;
  panel.querySelector("#dismiss-next").disabled = !pending.length || applying;
  const currentId = pending.length ? pending[0].id : null;
  if (previewId === currentId) return;
  previewId = currentId;
  queueList.innerHTML = "";
  if (pending.length) {
    const operations = operationsOf(pending[0].operation);
    operations.forEach(function (operation, index) {
      const row = document.createElement("div");
      row.className = "command";
      row.textContent = (index + 1) + ". " + describe(operation);
      queueList.appendChild(row);
    });
  } else {
    queueList.textContent = "没有待应用的修改。";
  }
}

function operationsOf(operation) {
  return operation && operation.type === "batch" ? operation.operations : [operation];
}

function describe(operation) {
  if (operation.type === "figma_import") {
    try { const api = require("./figma-return"); return api.describe(api.parse(operation.transfer)); }
    catch (e) { return "无效回传文件 " + errorText(e); }
  }
  if (operation.type === "create_artboard") return "新建画板 " + operation.name + "（" + operation.width + " × " + operation.height + "）";
  if (operation.type === "create_line") return "新增线段 " + operation.stroke + "，宽度 " + operation.strokeWidth;
  if (operation.type === "set_layer_properties") {
    const labels = { opacity: "不透明度", visible: "可见", locked: "锁定", fixedWhenScrolling: "固定滚动", markedForExport: "标记导出" };
    return "图层 " + operation.targetGuid + " · " + Object.keys(labels).filter(function (key) {
      return operation[key] !== undefined;
    }).map(function (key) {
      return labels[key] + " " + (key === "opacity" ? Math.round(operation.opacity * 100) + "%" : operation[key] ? "是" : "否");
    }).join("，");
  }
  if (operation.type === "set_selection") return "设置选区 " + operation.targetGuids.length + " 个图层";
  if (operation.type === "set_viewport_height") return "画板 " + operation.targetGuid + " 的视口高度改为 " + (operation.viewportHeight === null ? "不滚动" : operation.viewportHeight);
  if (operation.type === "set_position") return "定位图层 " + operation.targetGuid + " 到 (" + operation.x + ", " + operation.y + ")";
  if (operation.type === "official_api") return "官方 API 调用：" + operation.label + "\n" + JSON.stringify(operation.program);
  if (operation.type === "set_text_style") return "设置文字样式：" + operation.targetGuid;
  if (operation.type === "set_corner_radius") return "设置矩形圆角：" + operation.radius;
  if (operation.type === "set_fill_enabled") return (operation.enabled ? "启用" : "关闭") + "填充：" + operation.targetGuid;
  if (operation.type === "rename_node") return "重命名图层为：" + operation.name;
  if (operation.type === "group_nodes") return "分组 " + operation.targetGuids.length + " 个图层";
  if (operation.type === "duplicate_artboard") return "复制画板：" + operation.targetGuid;
  if (operation.type === "set_fill") return "将图层 " + operation.targetGuid + " 的填充色设为 " + operation.color;
  if (operation.type === "set_text") return "将图层 " + operation.targetGuid + " 的文字替换为：“" + operation.text + "”";
  if (operation.type === "move_node") return "移动图层 " + operation.targetGuid + "：水平 " + operation.dx + "，垂直 " + operation.dy;
  if (operation.type === "resize_node") return "调整图层 " + operation.targetGuid + " 尺寸为 " + operation.width + " × " + operation.height;
  if (operation.type === "set_stroke") return "调整图层 " + operation.targetGuid + " 描边：" + [operation.color ? "颜色 " + operation.color : "", operation.width !== undefined ? "宽度 " + operation.width : "", operation.enabled !== undefined ? (operation.enabled ? "启用" : "关闭") : ""].filter(Boolean).join("，");
  if (operation.type === "create_rectangle" || operation.type === "create_ellipse") return "新增" + (operation.type === "create_rectangle" ? "矩形" : "椭圆") + (operation.name ? "“" + operation.name + "”" : "") + "（" + operation.width + " × " + operation.height + "）";
  if (operation.type === "create_text") return "新增文字“" + operation.text + "”";
  if (operation.type === "delete_node") return "删除图层 " + operation.targetGuid;
  if (operation.type === "resize_artboard") return "调整画板 " + operation.targetGuid + " 为 " + operation.width + " × " + operation.height;
  if (operation.type === "arrange") return "对 " + operation.targetGuids.length + " 个图层执行 " + operation.action;
  return "未知操作";
}

async function reportReceipt() {
  if (!receipt || reporting) return;
  reporting = true;
  try {
    const response = await bridgeFetch("/v1/complete", { method: "POST", body: JSON.stringify(receipt) });
    if (!response.ok && response.status !== 400 && response.status !== 404) throw new Error("HTTP " + response.status);
    if (!response.ok) feedback = "桥接未找到原任务。请核对文档，切勿重复应用。";
    else if (receipt.error) feedback = "执行失败，需核对文档：" + receipt.error;
    else feedback = receipt.dismissed ? "已忽略这组修改。" : "已执行。请核对结果并在 XD 中保存。";
    receipt = null;
  } catch (error) {
    feedback = "结果尚未送达。正在重试回报，不会重复执行操作。";
  } finally {
    reporting = false;
    render();
  }
}

function finish(command, outcome) {
  if (pending[0] !== command) return;
  pending.shift();
  applying = false;
  if (command.operation.type === "figma_import" && outcome.result) localReturnReceipt = outcome.result;
  if (command.local) {
    feedback = outcome.error ? "执行失败，请核对文档 " + outcome.error :
      outcome.dismissed ? "已取消。" : "已处理，请核对效果并保存回执。";
    render();
    return;
  }
  receipt = Object.assign({ id: command.id }, outcome);
  return reportReceipt();
}

function dismissNext() {
  if (pending.length && !applying) return finish(pending[0], { dismissed: true });
}

async function answerRead(request) {
  const body = { id: request.id, documentGuid: documentInfo().guid };
  try {
    if (!body.documentGuid || request.documentGuid !== body.documentGuid) throw new Error("读取时文档已切换。");
    const query = request.query;
    const result = require("./live-read").readLive(query, require("scenegraph"),
      query.type === "interactions" ? require("interactions") : null,
      query.type === "assets" ? require("assets") : null);
    body.result = Object.assign({ connected: true, document: documentInfo() }, result);
    if (JSON.stringify(body).length > 340000) throw new Error("结果过大，请调小 limit 后分页读取。");
  } catch (error) {
    delete body.result;
    body.error = errorText(error);
  }
  const response = await bridgeFetch("/v1/read-result", { method: "POST", body: JSON.stringify(body) });
  if (!response.ok && response.status !== 400) throw new Error("read " + response.status);
}

async function poll() {
  if (pollInFlight) return;
  pollInFlight = true;
  try {
    if (receipt) await reportReceipt();
    if (!visible) return;
    const active = documentInfo();
    const state = { protocol: 2, document: active };
    const stateResponse = await bridgeFetch("/v1/state", { method: "POST", body: JSON.stringify(state) });
    if (!stateResponse.ok) throw new Error("state " + stateResponse.status);
    const busy = pending.length || applying || readingReturn || receipt || !active.guid;
    const path = "/v1/poll?protocol=2&documentGuid=" + encodeURIComponent(active.guid) + "&busy=" + (busy ? "1" : "0");
    const response = await bridgeFetch(path);
    if (!response.ok) throw new Error("poll " + response.status);
    const result = await response.json();
    polling = true;
    connectionError = "";
    if (result.command && !pending.some(function (item) { return item.id === result.command.id; })) {
      result.command.documentGuid = result.command.documentGuid || active.guid;
      pending.push(result.command);
    }
    if (result.read) await answerRead(result.read);
  } catch (error) {
    polling = false;
    connectionError = "连接失败，请核对本机桥接服务和端口。" + errorText(error);
  } finally {
    pollInFlight = false;
    render();
  }
}

function resolveNode(scenegraph, guid) {
  const node = scenegraph.getNodeByGUID(guid);
  if (!node) throw new Error("找不到图层 " + guid + "；请刷新文档后重新提交修改。");
  return node;
}

function validateOperation(operation, scenegraph, selection) {
  if (operation.type === "create_artboard") {
    if (!scenegraph.Artboard || !scenegraph.root) throw new Error("当前环境不支持新建画板。");
    if (selection.editContext && selection.editContext !== scenegraph.root) throw new Error("请先退出组内编辑，再新建画板。");
    if (operation.viewportHeight > operation.height) throw new Error("视口高度不能超过画板高度。");
    return;
  }
  if (operation.type === "set_selection") {
    const targets = operation.targetGuids.map(function (id) { return resolveNode(scenegraph, id); });
    const boards = targets.filter(function (node) { return node.constructor.name === "Artboard"; });
    if (boards.length && boards.length !== targets.length) throw new Error("不能混选画板和普通图层。");
    targets.forEach(function (node, index) {
      if (node.locked) throw new Error("不能选择锁定的图层。");
      if (targets.indexOf(node) !== index) throw new Error("选区中存在重复图层。");
      for (let parent = node.parent; parent; parent = parent.parent) {
        if (targets.indexOf(parent) >= 0) throw new Error("不能同时选择父图层和其子图层。");
      }
    });
    return;
  }
  if (operation.type === "official_api") {
    if (!operation.program || !Array.isArray(operation.program.steps)) throw new Error("API 调用格式无效。");
    return;
  }
  if (operation.type === "create_line" || operation.type === "create_rectangle" || operation.type === "create_ellipse" || operation.type === "create_text") {
    const parent = operation.parentGuid ? resolveNode(scenegraph, operation.parentGuid) : selection.insertionParent;
    if (!parent || typeof parent.addChild !== "function") throw new Error("指定的插入位置不能包含图层。");
    return;
  }
  if (operation.type === "group_nodes") {
    if (operation.targetGuids.length < 2) throw new Error("分组至少需要两个图层。");
    operation.targetGuids.forEach(function (guid) { resolveNode(scenegraph, guid); });
    return;
  }
  if (operation.type === "arrange") {
    const minimum = operation.action.indexOf("align") === 0 || operation.action.indexOf("distribute") === 0 ? 2 : 1;
    if (operation.targetGuids.length < minimum) throw new Error(operation.action + " 至少需要选择 " + minimum + " 个图层。");
    operation.targetGuids.forEach(function (guid) { resolveNode(scenegraph, guid); });
    return;
  }
  const node = resolveNode(scenegraph, operation.targetGuid);
  if (operation.type === "set_layer_properties") {
    if (node.constructor.name === "RootNode") throw new Error("不能修改文档根节点的图层属性。");
    if (node.constructor.name === "Artboard" && (operation.locked !== undefined || operation.visible !== undefined || operation.opacity !== undefined)) {
      throw new Error("画板不支持改动锁定、可见性或不透明度。");
    }
    if (operation.fixedWhenScrolling !== undefined && (!node.parent || node.parent.constructor.name !== "Artboard")) {
      throw new Error("只有画板的直接子图层支持固定滚动位置。");
    }
    ["opacity", "visible", "locked", "markedForExport", "fixedWhenScrolling"].forEach(function (key) {
      if (operation[key] !== undefined && typeof node[key] !== typeof operation[key]) throw new Error("此图层不支持 " + key);
    });
  }
  if (operation.type === "set_viewport_height" && (node.constructor.name !== "Artboard" || operation.viewportHeight > node.height)) {
    throw new Error("仅可修改画板的视口，视口高度不能超过画板高度。");
  }
  if (operation.type === "set_position" && (!node.boundsInParent || typeof node.moveInParentCoordinates !== "function")) throw new Error("目标图层不支持定位。");
  if (operation.type === "set_text_style" && node.constructor.name !== "Text") throw new Error("目标图层不是文字图层。");
  if (operation.type === "set_corner_radius" && node.constructor.name !== "Rectangle") throw new Error("目标图层不是矩形。");
  if (operation.type === "set_fill_enabled" && typeof node.fillEnabled !== "boolean") throw new Error("目标图层不支持填充开关。");
  if (operation.type === "duplicate_artboard" && node.constructor.name !== "Artboard") throw new Error("目标图层不是画板。");
  if (operation.type === "set_text" && node.constructor.name !== "Text") throw new Error("目标图层不是文字图层。");
  if (operation.type === "resize_artboard" && node.constructor.name !== "Artboard") throw new Error("目标图层不是画板。");
  if (operation.type === "move_node" && typeof node.moveInParentCoordinates !== "function") throw new Error("目标图层不支持移动。");
  if (operation.type === "resize_node" && (node.constructor.name === "Artboard" || typeof node.resize !== "function")) throw new Error("目标图层不支持此尺寸调整；画板请使用 resize_artboard。");
  if (operation.type === "set_stroke" && typeof node.strokeWidth !== "number") throw new Error("目标图层不支持描边。");
  if (operation.type === "delete_node") {
    if (node.constructor.name === "RootNode" || typeof node.removeFromParent !== "function") throw new Error("不能删除此节点。");
    if (node.constructor.name === "Artboard") {
      const root = scenegraph.root;
      let artboardCount = 0;
      root.children.forEach(function (child) { if (child.constructor.name === "Artboard") artboardCount++; });
      if (artboardCount <= 1) throw new Error("不能删除文档中的最后一个画板。");
    }
  }
}

function executeOperation(operation, selection, scenegraph, commands) {
  const { Color, Rectangle, Ellipse, Text } = scenegraph;
  if (operation.type === "create_artboard") {
    const board = new scenegraph.Artboard();
    board.name = operation.name;
    board.width = operation.width;
    board.height = operation.height;
    if (operation.fill) board.fill = new Color(operation.fill);
    if (operation.viewportHeight !== undefined) board.viewportHeight = operation.viewportHeight;
    scenegraph.root.addChild(board, 0);
    board.moveInParentCoordinates(operation.x, operation.y);
    return board;
  }
  if (operation.type === "set_selection") {
    selection.items = operation.targetGuids.map(function (id) { return resolveNode(scenegraph, id); });
    return;
  }
  if (operation.type === "create_line" || operation.type === "create_rectangle" || operation.type === "create_ellipse" || operation.type === "create_text") {
    const parent = operation.parentGuid ? resolveNode(scenegraph, operation.parentGuid) : selection.insertionParent;
    if (operation.type === "create_line") {
      const line = new scenegraph.Line();
      if (operation.name) line.name = operation.name;
      line.setStartEnd(operation.startX, operation.startY, operation.endX, operation.endY);
      line.stroke = new Color(operation.stroke);
      line.strokeWidth = operation.strokeWidth;
      parent.addChild(line);
      return line;
    }
    let node;
    if (operation.type === "create_rectangle") node = new Rectangle();
    else if (operation.type === "create_ellipse") node = new Ellipse();
    else node = new Text();
    if (operation.name) node.name = operation.name;
    if (operation.type === "create_text") {
      node.text = operation.text;
      node.fontSize = operation.fontSize;
      if (operation.fontFamily !== undefined) node.fontFamily = operation.fontFamily;
      if (operation.fontStyle !== undefined) node.fontStyle = operation.fontStyle;
      if (operation.lineSpacing !== undefined) node.lineSpacing = operation.lineSpacing;
      if (operation.color) node.fill = new Color(operation.color);
    } else {
      node.width = operation.width;
      node.height = operation.height;
      if (operation.fill) node.fill = new Color(operation.fill);
      if (operation.stroke) node.stroke = new Color(operation.stroke);
      if (operation.strokeWidth !== undefined) node.strokeWidth = operation.strokeWidth;
      if (operation.fillEnabled !== undefined) node.fillEnabled = operation.fillEnabled;
      if (operation.type === "create_rectangle" && operation.radius !== undefined) node.setAllCornerRadii(operation.radius);
    }
    parent.addChild(node);
    node.moveInParentCoordinates(operation.x, operation.y);
    return node;
  }
  if (operation.type === "group_nodes") {
    selection.items = operation.targetGuids.map(function (guid) { return resolveNode(scenegraph, guid); });
    commands.group();
    if (operation.name && selection.items[0]) selection.items[0].name = operation.name;
    return selection.items[0];
  }
  if (operation.type === "duplicate_artboard") {
    selection.items = [resolveNode(scenegraph, operation.targetGuid)];
    commands.duplicate();
    return selection.items[0];
  }
  if (operation.type === "arrange") {
    selection.items = operation.targetGuids.map(function (guid) { return resolveNode(scenegraph, guid); });
    const method = commands[operation.action];
    if (typeof method !== "function") throw new Error("XD 不支持布局命令：" + operation.action);
    method();
    return;
  }

  const node = resolveNode(scenegraph, operation.targetGuid);
  if (operation.type === "set_layer_properties") {
    ["opacity", "visible", "markedForExport", "fixedWhenScrolling", "locked"].forEach(function (key) {
      if (operation[key] !== undefined) node[key] = operation[key];
    });
  } else if (operation.type === "set_viewport_height") {
    node.viewportHeight = operation.viewportHeight;
  } else if (operation.type === "set_position") {
    const bounds = node.boundsInParent;
    node.moveInParentCoordinates(operation.x - bounds.x, operation.y - bounds.y);
  } else if (operation.type === "set_text_style") {
    if (operation.fontFamily !== undefined) node.fontFamily = operation.fontFamily;
    if (operation.fontStyle !== undefined) node.fontStyle = operation.fontStyle;
    if (operation.fontSize !== undefined) node.fontSize = operation.fontSize;
    if (operation.lineSpacing !== undefined) node.lineSpacing = operation.lineSpacing;
  } else if (operation.type === "set_corner_radius") {
    node.setAllCornerRadii(operation.radius);
  } else if (operation.type === "set_fill_enabled") {
    node.fillEnabled = operation.enabled;
  } else if (operation.type === "rename_node") {
    node.name = operation.name;
  } else if (operation.type === "set_fill") {
    node.fill = new Color(operation.color);
  } else if (operation.type === "set_text") {
    if (typeof node.updateText === "function") node.updateText(operation.text);
    else node.text = operation.text;
  } else if (operation.type === "move_node") {
    node.moveInParentCoordinates(operation.dx, operation.dy);
  } else if (operation.type === "resize_node") {
    node.resize(operation.width, operation.height);
  } else if (operation.type === "set_stroke") {
    if (operation.color !== undefined) node.stroke = new Color(operation.color);
    if (operation.width !== undefined) node.strokeWidth = operation.width;
    if (operation.enabled !== undefined) node.strokeEnabled = operation.enabled;
  } else if (operation.type === "delete_node") {
    node.removeFromParent();
  } else if (operation.type === "resize_artboard") {
    node.width = operation.width;
    node.height = operation.height;
  } else {
    throw new Error("不支持的修改类型。");
  }
}

function validateBatch(operations, scenegraph) {
  const removed = [];
  operations.forEach(function (operation) {
    validateOperation(operation, scenegraph, scenegraph.selection);
    if (operation.type === "delete_node") {
      if (removed.indexOf(operation.targetGuid) >= 0) throw new Error("同一批次不能重复删除同一图层。");
      removed.push(operation.targetGuid);
    }
  });
  if (removed.length) {
    let boards = 0;
    let preserved = 0;
    scenegraph.root.children.forEach(function (node) {
      if (node.constructor.name === "Artboard") {
        boards++;
        if (removed.indexOf(node.guid) < 0) preserved++;
      }
    });
    if (boards && !preserved) throw new Error("不能一次删除全部画板。");
  }
}

function applyNext() {
  if (!pending.length || applying || receipt) return;
  const command = pending[0];
  if (!sameDocument(command)) {
    feedback = "只允许在原文档中操作。";
    render();
    return;
  }
  applying = true;
  feedback = "正在执行…";
  render();
  const op = command.operation;
  // XD requires editDocument to be called directly on the click handler's stack.
  // The callback can return a Promise even when the host itself returns undefined.
  let execution;
  let scriptExecution;
  let value;
  try {
    const app = require("application");
    const scenegraph = require("scenegraph");
    if (op.type === "figma_import") {
      const api = require("./figma-return");
      const transfer = api.parse(op.transfer);
      if (!command.documentGuid || !sameDocument(command)) throw new Error("请重新选择目标文档。");
      execution = app.editDocument({ editLabel: "Figma 回传" }, function (selection) {
        if (!sameDocument(command)) throw new Error("文档已切换。");
        value = api.run(transfer, scenegraph, selection, require("commands"), command.documentGuid);
      });
    } else if (op.type === "official_api") {
      const invoke = function (selection, root) {
        scriptExecution = require("./official-api").runAPIProgram(op.program, {
          require: require, selection: selection, root: root, document: document, window: window,
          documentGuid: command.documentGuid
        }).then(function (result) {
          value = { applied: true, value: result === undefined ? null : result };
        });
        return scriptExecution;
      };
      execution = op.context === "edit" ? app.editDocument({ editLabel: op.label }, invoke) :
        invoke(scenegraph.selection, scenegraph.root);
    } else {
      const operations = operationsOf(op);
      const commands = require("commands");
      validateBatch(operations, scenegraph);
      execution = app.editDocument({ editLabel: "XD MCP · " + operations.length + " 项修改" }, function (selection) {
        if (!sameDocument(command)) throw new Error("文档已切换，操作已中止。");
        const created = [];
        operations.forEach(function (operation, index) {
          const node = executeOperation(operation, selection, scenegraph, commands);
          if (node && node.guid) created.push({ index: index, guid: node.guid, type: node.constructor.name });
        });
        value = { applied: true, operationCount: operations.length, created: created };
      });
    }
  } catch (error) {
    return finish(command, { error: errorText(error) });
  }
  return Promise.all([execution, scriptExecution]).then(function () {
    if (!value) return finish(command, { error: "XD 未调用编辑回调，请核对文档。" });
    return finish(command, { result: value });
  }, function (error) {
    return finish(command, { error: errorText(error) });
  });
}

async function openReturn() {
  if (pending.length || readingReturn || applying || receipt) { feedback = "请先处理当前队列。"; render(); return; }
  const active = documentInfo().guid;
  if (!active) { feedback = "请先打开测试文档。"; render(); return; }
  readingReturn = true;
  try {
    const picker = require("uxp").storage.localFileSystem;
    const file = await picker.getFileForOpening({ types: ["json"] });
    if (!file) return;
    const text = await file.read();
    const t = require("./figma-return").parse(text);
    if (active !== documentInfo().guid || t.target && t.target !== active) throw new Error("请切换到原定目标文档。");
    if (pending.length || applying || receipt) throw new Error("请先处理新到达的队列。");
    pending.push({ local: true, id: "file-" + t.batch, documentGuid: active, operation: { type: "figma_import", transfer: text } });
    feedback = "文件已读取，核对后点击应用。";
  } catch (e) { feedback = errorText(e); }
  finally { readingReturn = false; render(); }
}

async function saveReturnReceipt() {
  if (!localReturnReceipt) { feedback = "还没有 Figma 回传结果。"; render(); return; }
  try {
    const file = await require("uxp").storage.localFileSystem.getFileForSaving("figma-xd-receipt.json", { types: ["json"] });
    if (file) { await file.write(JSON.stringify(localReturnReceipt, null, 2)); feedback = "回执已保存。"; }
  } catch (e) { feedback = errorText(e); }
  render();
}

function create() {
  panel = document.createElement("div");
  panel.innerHTML = `
    <style>
      .root { padding: 12px; font: 12px sans-serif; color: #e5e5e5; }
      .status { padding: 8px; background: #292929; border-radius: 4px; }
      .muted { color: #aaa; margin-top: 8px; }
      .command { margin: 8px 0; padding: 8px; background: #333; overflow-wrap: anywhere; }
      #queue-list { max-height: 280px; overflow-y: auto; }
      button { margin-top: 10px; }
    </style>
    <div class="root">
      <div id="connection" class="status">正在连接本机 MCP…</div>
      <div id="document" class="muted"></div>
      <div id="queue-count" class="muted"></div>
      <div id="queue-list" class="command">没有待应用的修改。</div>
      <button id="apply-next" uxp-variant="cta">应用这组修改</button>
      <button id="dismiss-next">忽略这组修改</button>
      <div id="feedback" class="muted"></div>
      <button id="open-figma">预览 Figma 回传文件</button>
      <button id="save-figma">保存回传回执</button>
      <div class="muted">请先核对文档和操作。文件导出、剪贴板和部分原生操作无法通过 XD 撤销。</div>
      <hr />
      <button id="draw-reference" uxp-variant="primary">绘制参考首页（新画板）</button>
      <div id="reference-result" class="muted">419 × 932，包含独立文字、形状、图标及参考图素材。</div>
    </div>`;
  panel.querySelector("#open-figma").addEventListener("click", openReturn);
  panel.querySelector("#save-figma").addEventListener("click", saveReturnReceipt);
  panel.querySelector("#apply-next").addEventListener("click", applyNext);
  panel.querySelector("#dismiss-next").addEventListener("click", dismissNext);
  panel.querySelector("#draw-reference").addEventListener("click", function () {
    const message = panel.querySelector("#reference-result");
    try {
      let result;
      require("application").editDocument({ editLabel: "绘制爱奇艺参考首页" }, function (selection, root) {
        result = require("./reference-home").drawReferenceHomepage(selection, root);
      });
      message.textContent = "已创建：" + result.name + "，共 " + result.layerCount + " 个图层。";
      poll();
    } catch (error) {
      message.textContent = "绘制失败：" + (error && error.message ? error.message : String(error));
    }
  });
  return panel;
}

function show(event) {
  if (!panel) event.node.appendChild(create());
  visible = true;
  poll();
}

function update() {
  render();
}

function hide() { visible = false; polling = false; }

module.exports = {
  commands: {
    drawReferenceHomepage: function (selection, root) {
      return require("./reference-home").drawReferenceHomepage(selection, root);
    }
  },
  panels: {
    xdMcpBridge: { show: show, update: update, hide: hide }
  }
};

setInterval(function () { if (visible || receipt) poll(); }, POLL_INTERVAL_MS);
