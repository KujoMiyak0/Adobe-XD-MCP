const BRIDGE_URL = "http://127.0.0.1:18743";
const BRIDGE_TOKEN = "xd-mcp-local-bridge-v1";
const POLL_INTERVAL_MS = 1200;
const MAX_LAYERS = 500;

let panel;
let documentRoot;
let polling = false;
let pending = [];
let applying = false;

function bridgeFetch(path, options) {
  options = options || {};
  options.headers = Object.assign({}, options.headers || {}, {
    Authorization: "Bearer " + BRIDGE_TOKEN,
    "Content-Type": "application/json"
  });
  return fetch(BRIDGE_URL + path, options);
}

function nodeSummary(node, depth, layers) {
  if (!node || layers.length >= MAX_LAYERS || depth > 32) return;
  const bounds = node.boundsInParent || node.bounds || {};
  const item = {
    guid: typeof node.guid === "string" ? node.guid : "",
    name: typeof node.name === "string" ? node.name.slice(0, 300) : "",
    type: node.constructor && node.constructor.name ? node.constructor.name : "Unknown",
    depth: depth,
    x: Number.isFinite(bounds.x) ? bounds.x : 0,
    y: Number.isFinite(bounds.y) ? bounds.y : 0,
    width: Number.isFinite(bounds.width) ? bounds.width : 0,
    height: Number.isFinite(bounds.height) ? bounds.height : 0
  };
  if (typeof node.text === "string") item.text = node.text.slice(0, 200);
  if (node.constructor && node.constructor.name === "Text") {
    item.fontFamily = node.fontFamily; item.fontStyle = node.fontStyle;
    item.fontSize = node.fontSize; item.lineSpacing = node.lineSpacing;
  }
  if (typeof node.fillEnabled === "boolean") item.fillEnabled = node.fillEnabled;
  if (node.constructor && node.constructor.name === "Rectangle" && node.cornerRadii) item.cornerRadii = node.cornerRadii;
  if (node.fill && typeof node.fill.toHex === "function") item.fill = node.fill.toHex(true);
  if (node.stroke && typeof node.stroke.toHex === "function") item.stroke = node.stroke.toHex(true);
  if (typeof node.strokeWidth === "number") item.strokeWidth = node.strokeWidth;
  layers.push(item);
  if (node.children && typeof node.children.forEach === "function") {
    node.children.forEach(function (child) { nodeSummary(child, depth + 1, layers); });
  }
}

function currentState() {
  const app = require("application");
  let root = documentRoot;
  if (!root) root = require("scenegraph").root;
  const layers = [];
  if (root && root.children && typeof root.children.forEach === "function") {
    root.children.forEach(function (child) { nodeSummary(child, 0, layers); });
  }
  const doc = app.activeDocument || {};
  return {
    document: { name: doc.name || "", guid: doc.guid || "" },
    layers: layers,
    updatedAt: new Date().toISOString()
  };
}

function render() {
  if (!panel) return;
  const connection = panel.querySelector("#connection");
  const docName = panel.querySelector("#document");
  const queueCount = panel.querySelector("#queue-count");
  const queueList = panel.querySelector("#queue-list");
  const applyButton = panel.querySelector("#apply-next");
  const state = currentState();
  connection.textContent = polling ? "桥接已连接" : "正在连接本机 MCP…";
  docName.textContent = state.document.name ? "当前文档：" + state.document.name : "当前没有打开的文档";
  queueCount.textContent = "待应用修改：" + pending.length;
  queueList.innerHTML = "";
  if (pending.length) {
    const operations = operationsOf(pending[0].operation);
    operations.slice(0, 20).forEach(function (operation) {
      const row = document.createElement("div");
      row.className = "command";
      row.textContent = describe(operation);
      queueList.appendChild(row);
    });
    if (operations.length > 20) {
      const more = document.createElement("div");
      more.className = "muted";
      more.textContent = "还有 " + (operations.length - 20) + " 项修改";
      queueList.appendChild(more);
    }
  } else {
    queueList.textContent = "没有待应用的修改。";
  }
  applyButton.disabled = pending.length === 0 || applying;
}

function operationsOf(operation) {
  return operation && operation.type === "batch" ? operation.operations : [operation];
}

function describe(operation) {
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

async function poll() {
  try {
    const state = currentState();
    const stateResponse = await bridgeFetch("/v1/state", { method: "POST", body: JSON.stringify(state) });
    if (!stateResponse.ok) throw new Error("state " + stateResponse.status);
    const response = await bridgeFetch("/v1/poll");
    if (!response.ok) throw new Error("poll " + response.status);
    const result = await response.json();
    polling = true;
    if (result.command && !pending.some(function (item) { return item.id === result.command.id; })) {
      pending.push(result.command);
    }
  } catch (error) {
    polling = false;
  }
  render();
}

function resolveNode(scenegraph, guid) {
  const node = scenegraph.getNodeByGUID(guid);
  if (!node) throw new Error("找不到图层 " + guid + "；请刷新文档后重新提交修改。");
  return node;
}

function validateOperation(operation, scenegraph, selection) {
  if (operation.type === "official_api") {
    if (!operation.program || !Array.isArray(operation.program.steps)) throw new Error("API 调用格式无效。");
    return;
  }
  if (operation.type === "create_rectangle" || operation.type === "create_ellipse" || operation.type === "create_text") {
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
  if (operation.type === "create_rectangle" || operation.type === "create_ellipse" || operation.type === "create_text") {
    const parent = operation.parentGuid ? resolveNode(scenegraph, operation.parentGuid) : selection.insertionParent;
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
    return;
  }
  if (operation.type === "duplicate_artboard") {
    selection.items = [resolveNode(scenegraph, operation.targetGuid)];
    commands.duplicate();
    return;
  }
  if (operation.type === "arrange") {
    selection.items = operation.targetGuids.map(function (guid) { return resolveNode(scenegraph, guid); });
    const method = commands[operation.action];
    if (typeof method !== "function") throw new Error("XD 不支持布局命令：" + operation.action);
    method();
    return;
  }

  const node = resolveNode(scenegraph, operation.targetGuid);
  if (operation.type === "set_text_style") {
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

function applyNext() {
  if (!pending.length || applying) return;
  const command = pending[0];
  if (command.operation.type === "official_api") {
    applying = true;
    render();
    const op = command.operation;
    let execution;
    let scriptValue;
    let scriptExecution;
    try {
      const invoke = function (selection, root) {
        return scriptExecution = require("./official-api").runAPIProgram(op.program, { require: require, selection: selection, root: root, document: document, window: window }).then(function (value) { scriptValue = value; return value; });
      };
      if (op.context === "edit") execution = require("application").editDocument({ editLabel: op.label }, invoke);
      else execution = invoke(require("scenegraph").selection, documentRoot || require("scenegraph").root);
    } catch (error) { execution = Promise.reject(error); }
    Promise.all([execution, scriptExecution]).then(function () {
      return bridgeFetch("/v1/complete", { method: "POST", body: JSON.stringify({ id: command.id, result: { applied: true, value: scriptValue === undefined ? null : scriptValue } }) });
    }, function (error) {
      return bridgeFetch("/v1/complete", { method: "POST", body: JSON.stringify({ id: command.id, error: error && error.message ? error.message : String(error) }) });
    }).then(function () { pending.shift(); applying = false; render(); }, function () { applying = false; render(); });
    return;
  }
  const operations = operationsOf(command.operation);
  const { editDocument } = require("application");
  const scenegraph = require("scenegraph");
  const commands = require("commands");
  applying = true;
  render();
  try {
    operations.forEach(function (operation) { validateOperation(operation, scenegraph, scenegraph.selection); });
    editDocument({ editLabel: "Apply " + operations.length + " MCP edit" + (operations.length === 1 ? "" : "s") }, function (selection) {
      operations.forEach(function (operation) { executeOperation(operation, selection, scenegraph, commands); });
    });
    pending.shift();
    bridgeFetch("/v1/complete", { method: "POST", body: JSON.stringify({ id: command.id, result: { applied: true, operationCount: operations.length } }) });
  } catch (error) {
    pending.shift();
    bridgeFetch("/v1/complete", { method: "POST", body: JSON.stringify({ id: command.id, error: error && error.message ? error.message : String(error) }) });
  }
  applying = false;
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
      button { margin-top: 10px; }
    </style>
    <div class="root">
      <div id="connection" class="status">正在连接本机 MCP…</div>
      <div id="document" class="muted"></div>
      <div id="queue-count" class="muted"></div>
      <div id="queue-list" class="command">没有待应用的修改。</div>
      <button id="apply-next" uxp-variant="cta">应用这组修改</button>
      <div class="muted">修改会先在这里预览；点击按钮后整组写入 XD，并作为一次撤销操作。</div>
      <hr />
      <button id="draw-reference" uxp-variant="primary">绘制参考首页（新画板）</button>
      <div id="reference-result" class="muted">419 × 932，包含独立文字、形状、图标及参考图素材。</div>
    </div>`;
  panel.querySelector("#apply-next").addEventListener("click", applyNext);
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
  if (!polling) poll();
}

function update(selection, root) {
  documentRoot = root || documentRoot;
  render();
}

function hide() {}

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

setInterval(poll, POLL_INTERVAL_MS);
