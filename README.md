# Adobe XD MCP · v0.1

**简体中文** | [English](README.en.md)

> **仅验证 Windows**：其他操作系统尚未验证。

本仓库发布版本：**v0.1**（包版本 `0.1.0`）。这是整理后的首次 GitHub 发布，保留现有功能。

- 168 个 MCP 工具：145 个 XD 核心方法、10 个明确列出的构造函数、13 个辅助工具。
- 支持读取已保存的 XD、连接当前 XD 文档、排队编辑、原生接口调用和 Windows 前台窗口截图。
- XD 面板中的操作需要用户点击“应用这组修改”；接口可用性仍受 XD 版本、权限和编辑上下文限制。
- 核心接口与 Adobe 官方文档逐项核对一致；不表示 UXP 平台全部接口已封装或全部方法已通过运行测试。

### 已测试环境

| 项目 | 已验证版本 / 环境 |
|---|---|
| 操作系统 | Windows（其他操作系统尚未验证） |
| Adobe XD | **57.0.12.14** |
| Node.js | **24.20.0**（本次 v0.1 构建与自动测试环境） |

在 Adobe XD 57.0.12.14 中，已验证桥接连接、代表性原生接口调用和可编辑界面制作；145 个核心方法通过运行时可调用性检查，**不表示每个方法的全部行为都已逐一执行验证**。本次 v0.1 构建及 23 项自动测试通过。

插件 manifest 声明的最低宿主版本为 XD 21.0，这只是加载门槛，**不代表 XD 21 或其他未测试版本已通过兼容验证**。

### 中文快速开始

准备 Node.js 24 或更新版本、Git、Adobe XD 和本地 MCP 客户端。仓库处于私有状态时，需要具有访问权限。

```powershell
git clone https://github.com/KujoMiyak0/Adobe-XD-MCP.git
cd Adobe-XD-MCP
npm ci
npm run build
```

也可解压 [v0.1 发布压缩包](https://github.com/KujoMiyak0/Adobe-XD-MCP/releases/tag/v0.1)，进入其中的 `Adobe-XD-MCP` 文件夹，再运行 `npm ci` 和 `npm run build`。

1. 安装 Node.js 24 或更新版本，在项目目录运行 `npm ci`、`npm run build`。
2. 在 XD 的“插件 → 开发 → 显示开发文件夹”中创建 `Adobe XD MCP Bridge` 文件夹，将本项目 `plugin/` 内文件复制进去。
3. 在 XD 重新加载插件，打开“XD MCP Bridge”面板并保持打开。
4. 在 MCP 客户端配置 `node` 启动本项目的 `dist/index.js`，路径改为你的实际安装路径。
5. 如需读取本地 XD 文件，设置 `XD_MCP_ALLOWED_ROOTS` 为允许访问的设计文件目录。

客户端配置示例见下方 [Configure the MCP server](#configure-the-mcp-server)。请将示例中的项目路径和设计目录改为本机实际路径。若客户端无法找到 `node`，将 `command` 改为 Node.js 可执行文件的完整路径；配置后重载 MCP 连接。

打开 XD 文档并保持桥接面板打开，让 AI 先调用 `xd_live_status` 检查连接，再读取文档、提交修改。收到任务后在面板点击“应用这组修改”，通过 `xd_live_edit_status` 检查执行结果，最后在 XD 中保存。

发布 ZIP 包含源码、编译文件和插件；不包含 `node_modules`，首次使用仍需 `npm ci`。Windows 截图依赖系统 .NET Framework 编译器；其他系统不提供该截图功能。

第三方文档索引来自 AdobeDocs/uxp-xd，相关许可证保留于 `data/AdobeDocs-LICENSE`。本项目与 Adobe 官方没有隶属关系。


A local MCP server that reads saved `.xd` files and connects to the currently open Adobe XD document through a development plugin panel.

## Requirements

- Node.js 24 or newer
- Tested Adobe XD version: **57.0.12.14** on Windows. The plugin manifest declares XD 21.0 as its minimum host version; compatibility with other versions has not been verified.
- Codex or another local stdio MCP host

## Build

```powershell
npm install
npm run build
```

## Install the XD panel

The panel files are in `plugin/`. In Adobe XD, choose **Plugins > Development > Show Develop Folder**, then copy the `plugin` folder contents into a folder named `Adobe XD MCP Bridge` there. Reload development plugins, then choose **Plugins > XD MCP Bridge**. Keep the panel open while using live tools.

Use **Show Develop Folder** in XD to find the development plugin directory on your own machine.

The plugin connects only to `127.0.0.1:18743`; its manifest declares loopback network access. A shared background bridge binds to loopback and requires a bearer token. Multiple MCP instances use that same bridge, so they do not compete for the port. The background process continues after MCP clients exit; after changing bridge code or its token, stop the `dist/live-host.js` process so the next client starts the new version. The default token is local to this development build; set `XD_MCP_BRIDGE_TOKEN` for both the MCP process and `plugin/main.js` if you need a different value.

## Configure the MCP server

Use a local stdio MCP entry pointed at `dist/index.js`. The server starts the loopback bridge on port `18743` by default; override it with `XD_MCP_BRIDGE_PORT` if needed. Keep the bridge port consistent with `plugin/main.js`.

Example Codex configuration:

```toml
[mcp_servers.adobe_xd]
command = "node"
args = ["C:/Tools/Adobe-XD-MCP/dist/index.js"]
startup_timeout_sec = 20

[mcp_servers.adobe_xd.env]
XD_MCP_ALLOWED_ROOTS = "C:\\Designs"
XD_MCP_BRIDGE_PORT = "18743"
```

Restart or reload the MCP connection after building a new version.

## MCP tools

Saved-file tools:

- `xd_inspect_document`: document name, artboards, dimensions, element counts, and colors.
- `xd_list_artboards`: artboard names, positions, dimensions, and element counts.
- `xd_extract_colors`: unique fill and stroke colors.
- `xd_list_layers`: names, types, positions, sizes, text, and basic colors.
- `xd_extract_text`: text from text layers.

Windows screen capture:

- `xd_capture_window`: capture visible pixels within the foreground XD window as a PNG. XD must be in the foreground and entirely on the desktop. Always-on-top windows can appear in the capture. This does not change or save the XD document. The helper builds with the Windows .NET Framework C# compiler during `npm run build`.
Live-document tools:

- `xd_live_status`: whether the XD panel is connected and which document it has open.
- `xd_live_get_document`: a live snapshot of the document and layer tree, including basic fill and stroke values.
- `xd_live_queue_edit`: queue one operation for the open XD document.
- `xd_live_queue_batch`: queue 1 to 100 operations for preview and application as one XD edit batch.
- `xd_live_edit_status`: check whether a queued change is waiting, completed, or failed.

Supported live operations include:

- Change fill, text, and stroke color/width/enabled state.
- `set_text_style`: set font family, style, size, or line spacing on a text layer.
- `set_corner_radius`: set all rectangle corners; `set_fill_enabled` toggles an existing fill without deleting it.
- `rename_node`, `group_nodes` (selects its targets), and `duplicate_artboard` (selects the duplicate).
- Rectangle creation accepts `radius` and `fillEnabled`; text creation accepts `fontFamily`, `fontStyle`, and `lineSpacing`. New shapes without a fill are transparent.
- Move or resize a layer; resize an artboard.
- Create rectangles, ellipses, and text; delete a layer or an artboard (the final artboard is protected).
- Align and distribute multiple selected layers; bring layers forward/front or send them backward/back.

Example batch request:

```json
{
  "operations": [
    { "type": "move_node", "targetGuid": "layer-guid-1", "dx": 12, "dy": 0 },
    { "type": "set_stroke", "targetGuid": "layer-guid-2", "color": "#3366FF", "width": 2 },
    { "type": "arrange", "targetGuids": ["layer-guid-1", "layer-guid-2"], "action": "alignLeft" }
  ]
}
```

The XD Bridge panel previews a queued batch. The user must click **Apply this batch** before it changes the document; changes in a batch run in one XD edit transaction. XD's arrange commands operate on the selected nodes and may update selection. Group resizing can invoke XD responsive resizing, so the resulting child positions or sizes may differ from a simple geometric scale.

## File access and format limits

Set `XD_MCP_ALLOWED_ROOTS` to one or more allowed folders, separated by `;` on Windows or `:` on macOS/Linux. Saved-file parsing supports the legacy `manifest` + `artwork.agc` layout and XD 57's per-artboard `graphicContent.agc` layout. Adobe does not provide a compatibility guarantee for the internal `.xd` container format, so unsupported layouts return an error instead of being modified.

## References

- [Adobe XD panel quick start](https://developer.adobe.com/xd/uxp/develop/tutorials/quick-start-panel/)
- [Adobe XD `application.editDocument()` API](https://developer.adobe.com/xd/uxp/develop/reference/application)
- [Adobe XD scenegraph API](https://developer.adobe.com/xd/uxp/develop/reference/scenegraph/)
- [Adobe XD SceneNode API](https://developer.adobe.com/xd/uxp/develop/reference/scene-node)
- [Adobe XD commands API](https://developer.adobe.com/xd/uxp/develop/reference/commands)
- [Adobe XD GraphicNode API](https://developer.adobe.com/xd/uxp/develop/reference/graphic-node)
- [Adobe XD Artboard API](https://developer.adobe.com/xd/uxp/develop/reference/artboard)


## Native official API access

`xd_official_api_reference` searches 432 bundled Adobe XD/UXP reference pages and returns official links and source revision. Index coverage is not a runtime support guarantee.

`xd_live_queue_api_program` queues structured native calls without eval or Function. A program contains `steps` and optional `returns`. Steps support `get`, `set`, `call`, `construct`, `inspect`, and `callback`; `saveAs` saves native objects for later steps. Paths are arrays, so native method receivers are preserved.

Values may reference `{$module:"scenegraph"}`, `{$node:"guid"}`, `{$ref:"savedName"}`, or `{$global:"selection"}` (also root/document/window). Add `path:[...]` to address nested properties. Each step has `action`, `target`, `path`, `args`, or `value` as applicable. Callback steps have `steps` and optional `returns`; callback arguments are available as `{$ref:"arguments",path:[0]}`. Top-level calls await promises. Callback steps run synchronously and may return a final promise, but cannot await intermediate promises. Introspection lists property descriptors without invoking getters.

Use `context:"edit"` for `application.editDocument` and `context:"panel"` outside an edit batch. Both require the XD Apply button. Panel context is not read-only. No native permissions, version checks, edit contexts, or startup/manifest requirements are bypassed. Files, exports, networking and dialogs keep native behavior and are not necessarily covered by Undo. Return JSON properties/GUIDs rather than native objects; results are limited to 262144 characters. Up to 200 top-level steps are supported.

Example program (panel context):

```json
{"steps":[{"action":"get","target":{"$module":"application"},"path":["version"],"saveAs":"version"},{"action":"inspect","target":{"$module":"scenegraph"},"saveAs":"members"}],"returns":{"version":{"$ref":"version"},"members":{"$ref":"members"}}}
```

This is a general native SDK entry point, not a separately typed wrapper and exhaustive live test for every official member. Plugin lifecycle registration still belongs in startup/manifest code. Arbitrary JavaScript strings are deliberately not an execution format: XD 57 rejected code generation during the real runtime test. Reload development plugins after installation and refresh the Codex MCP connection to discover the new tools.

## Individual XD core tools (v0.1)

All 145 method entries counted from the bundled core reference now have separate `xd_api_<owner>_<member>` tools. Ten documented constructors have `xd_api_<class>_new` tools. Together with the 13 existing tools, the server exposes 168 tools. The 145 count deduplicates documented overload headings, and does not include UXP platform methods or properties.

These tools preserve native signatures through positional `args`. Module methods target their official module automatically; instance methods require `target` as `$node`, `$handle`, or a `$ref` created in `setup`. `setup` can create native values or callbacks before the method runs. The full source signatures, parameter tables and official URLs are retained in `data/core-api-methods.json`. Regenerate with `python scripts/generate-core-api.py --docs <AdobeDocs/uxp-xd checkout>` at the revision used by the reference index.

Native object results return a `$handle` descriptor; scalars return their native JSON value. Use that descriptor as a later target or argument. References belong to the loaded plugin instance and are invalid after a plugin reload or document close. The registry keeps 512 objects and expires the oldest when full. Return specific JSON with `returns` referencing `$ref:result` when a handle is not needed.

For example, queue `xd_api_color_new` with `args:["#123456"]`. After applying, `xd_live_edit_status` returns `value:{$handle:...}`. Pass it to `xd_api_color_to_hex` with `args:[true]`. For `xd_api_rectangle_set_all_corner_radii`, use `target:{$node:"<GUID>"}` and `args:[8]`.

`application.editDocument` always defaults to panel context so it is not nested in another edit transaction. Synchronous setup retains the original UI event call stack; top-level asynchronous calls still await promises. Wrappers do not bypass native edit context, version, file access or selection rules. Existence checks and routing tests do not constitute an end-to-end test of every native method, especially export/import, clipboard and deletion APIs.

Runtime correction: AdobeDocs labels `Matrix3D.newFrom` as an instance method; XD 57.0.12.14 exposes it as `scenegraph.Matrix3D.newFrom`. The generated wrapper uses that verified static location. Its real invocation preserved the source Matrix translation values (7, 9).
