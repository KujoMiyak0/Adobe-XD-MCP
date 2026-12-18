# Adobe XD MCP

**简体中文** | [English](README.en.md)

## v0.1.1 支持 XD → Figma 可编辑转换

把本地 `.xd` 画板转换为 Figma Frame，保留图层结构、可编辑文字、形状、图片和支持的原型连线。你可以先转换一张画板，在 Figma 中继续编辑，再预览要回传给 XD 的修改。

[下载完整工具包](https://github.com/KujoMiyak0/Adobe-XD-MCP/releases/download/v0.1.1/Adobe-XD-MCP-v0.1.1.zip) · [下载 Figma 插件与示例](https://github.com/KujoMiyak0/Adobe-XD-MCP/releases/download/v0.1.1/XD-to-Figma-Plugin-v0.1.1.zip) · [更新日志](CHANGELOG.md)

**已修复 Figma 插件卡在“正在处理”的问题。** 早期 v0.1.1 用户请关闭插件，在原插件目录同时替换 `code.js` 和 `ui.html`，保留已配置的 `manifest.json`，再重新打开插件。

1. 配置 MCP 后，用 `xd_figma_inspect` 检查画板，用 `xd_figma_package` 生成 JSON 迁移包。读取已保存的文件时可关闭 XD。
2. 在 Figma 桌面端导入 `figma-plugin/manifest.json`，打开空白设计文件并运行插件。
3. 在“导入与更新”中选择 JSON 包，预览后点击“确认应用”。检查字体、蒙版和原型播放，再保存导入回执。

[插件快速开始](figma-plugin/README.md) · [双向迁移指南](docs/figma-bridge.md) · [130 项功能索引](docs/figma-features.md)

### XD 文件分析与编辑

- 通过 [XD 工具](docs/xd-workflows.md)比较两个版本、检查原型路径、核对字体与颜色，或在打开的 XD 文档中编辑图层。
- 共 **198 个 MCP 工具**，包含 145 个 XD 核心方法、10 个构造函数、22 个辅助工具及 21 个 XD 与 Figma 联动工具。
- 可以直接查询选区、画板、图层、资源和交互。编辑、回传和通用原生调用需要在 XD 面板确认。回传到 XD 的原型连线需按清单手工补齐。

### 已测试环境

| 项目 | 已验证版本 / 环境 |
|---|---|
| 操作系统 | Windows（其他操作系统尚未验证） |
| Adobe XD | **57.0.12.14**（此前验证的桥接与原生调用） |
| Figma 桌面端 | **126.13.5**（导入、回执、快照和原型播放） |
| Node.js | **24.20.0**（v0.1.1 构建与自动化测试） |

**125 项自动化测试全部通过。** 在 Windows 版 Figma 中实测了两组合成样本，并用 MCP 核对导出的快照和回执。

| 样本 | 画板 | 匹配的源对象 | 写入的原型连线 |
|---|---:|---:|---:|
| 本地 `.xd` 经 MCP 转换 | 2 | 18/18 | 2/2 |
| 随包示例 `demo-package.json` | 3 | 47/47 | 14/14 |

实测了页面跳转、返回、拖拽和弹层开关。示例文件仅允许一种变量模式，插件保留了原色。两处弹层使用默认居中位置，拖拽跳转使用 300 毫秒智能动画。请按回执复核效果。本轮未在 XD 编辑器中实测回写。此前已对 145 个 XD 核心方法做过可调用性检查。

XD 插件声明最低加载版本为 21.0。其他 XD 版本和操作系统的兼容性尚未验证。

### 中文快速开始

准备 Node.js 24 或更新版本及本地 MCP 客户端。使用完整发布包时，解压后进入 `Adobe-XD-MCP`，运行 `npm ci`。如需从源码构建，请使用 Git 执行以下命令。

```powershell
git clone https://github.com/KujoMiyak0/Adobe-XD-MCP.git
cd Adobe-XD-MCP
npm ci
npm run build
```

1. 配置 MCP 客户端，让 `node` 启动本项目的 `dist/index.js`。将 `XD_MCP_ALLOWED_ROOTS` 设为允许读写的设计目录。
2. 如果只需将已保存的 XD 文件转入 Figma，继续按[插件快速开始](figma-plugin/README.md)操作即可。
3. 如需实时编辑或回传到 XD，在 XD 的“插件 → 开发 → 显示开发文件夹”中创建 `Adobe XD MCP Bridge` 目录，复制完整的 `plugin/` 内容，包括 `live-read.js` 和 `figma-return.js`。
4. 升级时先停止旧的本地桥接进程，再重连 MCP、重新加载开发插件并打开 XD MCP Bridge 面板。打开文档后，`xd_live_status` 应返回 `connected: true` 和 `supportsLiveQueries: true`。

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
npm ci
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

Use [the XD ↔ Figma guide](docs/figma-bridge.md) for the 21 additional workflows, local plugin bundle, approval steps and known limitations. Search the feature index with `xd_figma_features`.

Saved-file tools:

- `xd_inspect_document`: document name, artboards, dimensions, element counts, and colors.
- `xd_list_artboards`: artboard names, positions, dimensions, and element counts.
- `xd_extract_colors`: unique fill and stroke colors.
- `xd_list_layers`: names, types, positions, sizes, text, and basic colors.
- `xd_extract_text`: search and page through text layers, including those in groups. Returns available font details.
- `xd_audit_prototype`: trace paths from one or more start boards and flag links or screens for review.
- `xd_compare_documents`: compare artboards, layers, explicit text and prototype links between two saved files.
- `xd_audit_styles`: inventory font families, sizes and solid paints. Check them against optional style allowlists.
- `xd_list_components`: component definitions, state IDs, artboard placements and usage counts.
- `xd_list_interactions`: saved prototype links, transition counts and unresolved source or destination IDs.

Windows screen capture:

- `xd_capture_window`: capture visible pixels within the foreground XD window as a PNG. XD must be in the foreground and entirely on the desktop. Always-on-top windows can appear in the capture. This does not change or save the XD document. The helper builds with the Windows .NET Framework C# compiler during `npm run build`.
Live-document tools:

- `xd_live_status`: whether the XD panel is connected and which document it has open.
- `xd_live_get_document`: paged layers with an optional subtree, text/name filter and depth limit.
- `xd_live_get_selection`: current selection, focused artboard, insertion parent and edit context.
- `xd_live_list_artboards`: live artboard bounds and viewport heights.
- `xd_live_list_assets`: color and gradient assets and character styles.
- `xd_live_list_interactions`: native prototype links and starting artboards for flows.
- `xd_live_queue_edit`: queue one operation for the open XD document.
- `xd_live_queue_batch`: queue 1 to 100 operations for preview and application as one XD edit batch.
- `xd_live_edit_status`: retrieve queued, delivered, completed, failed or dismissed status. Check `result.created` for GUIDs from creation operations.

The live read tools use a fixed set of read-only requests. Editing and general native API calls require an Apply click. For document-sensitive operations, pass `expectedDocumentGuid` from `xd_live_status.document.guid`. See [examples and compatibility notes](docs/xd-workflows.md).

Supported live operations include:

- `create_artboard`, `set_viewport_height`, `create_line`, `set_position`, `set_selection` and `set_layer_properties`.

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

## Individual XD core tools

All 145 method entries counted from the bundled core reference now have separate `xd_api_<owner>_<member>` tools. Ten documented constructors have `xd_api_<class>_new` tools. The 22 supporting tools and 21 XD ↔ Figma tools bring the total to 198. The 145 count deduplicates documented overload headings, and does not include UXP platform methods or properties.

These tools preserve native signatures through positional `args`. Module methods target their official module automatically; instance methods require `target` as `$node`, `$handle`, or a `$ref` created in `setup`. `setup` can create native values or callbacks before the method runs. The full source signatures, parameter tables and official URLs are retained in `data/core-api-methods.json`. Regenerate with `python scripts/generate-core-api.py --docs <AdobeDocs/uxp-xd checkout>` at the revision used by the reference index.

Native object results return a `$handle` descriptor; scalars return their native JSON value. Use that descriptor as a later target or argument. References belong to the active document GUID and plugin session. They cannot be reused for a different document. Refresh references after reopening a document or reloading the plugin. The registry keeps 512 objects and expires the oldest when full. Return specific JSON with `returns` referencing `$ref:result` when a handle is not needed.

For example, queue `xd_api_color_new` with `args:["#123456"]`. After applying, `xd_live_edit_status` returns `value:{$handle:...}`. Pass it to `xd_api_color_to_hex` with `args:[true]`. For `xd_api_rectangle_set_all_corner_radii`, use `target:{$node:"<GUID>"}` and `args:[8]`.

`application.editDocument` always defaults to panel context so it is not nested in another edit transaction. Synchronous setup retains the original UI event call stack; top-level asynchronous calls still await promises. Wrappers do not bypass native edit context, version, file access or selection rules. Existence checks and routing tests do not constitute an end-to-end test of every native method, especially export/import, clipboard and deletion APIs.

Runtime correction: AdobeDocs labels `Matrix3D.newFrom` as an instance method; XD 57.0.12.14 exposes it as `scenegraph.Matrix3D.newFrom`. The generated wrapper uses that verified static location. Its real invocation preserved the source Matrix translation values (7, 9).
