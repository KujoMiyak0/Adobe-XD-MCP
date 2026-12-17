# XD MCP 使用指南

本指南适用于 v0.1.1。使用源码时请运行 `npm ci` 和 `npm run build`。升级时请同步更新 XD 面板脚本和本地桥接服务。要将 XD 画板转换为可编辑的 Figma 图层，请参阅[迁移指南](figma-bridge.md)。

## 从任务找到工具

| 目标 | 工具 | 关键参数和结果 |
|---|---|---|
| 原型流程体检 | `xd_audit_prototype` | 指定一个或多个起点，检查可达性、无出口和无法解析的连线，可返回最短路径 |
| 两版文件对比 | `xd_compare_documents` | 按画板、图层、文字或交互筛选新增、移除和修改 |
| 设计规范检查 | `xd_audit_styles` | 统计字体、字号和纯色，按自定义规范筛选并定位到画板和图层 |
| 确认当前文档 | `xd_live_status` | 查看 `connected`、`document.guid`、`supportsLiveQueries` 和 `pending` |
| 查找指定图层 | `xd_live_get_document` | 按 `rootGuid` 限定子树，传入 `query`、`maxDepth`、`offset`、`limit` |
| 查看选区和编辑范围 | `xd_live_get_selection` | 选中图层、插入父节点、编辑上下文、当前焦点画板 |
| 列出画板 | `xd_live_list_artboards` | 按名称或 GUID 筛选，查看位置、尺寸和视口高度 |
| 检查设计资源 | `xd_live_list_assets` | `kind` 可选 `colors`、`characterStyles` 或 `all`，支持颜色、资源名和字体搜索 |
| 查看交互和流程起点 | `xd_live_list_interactions` | 按 `sourceGuid`、`artboardGuid`、`destinationGuid`、`action` 筛选 |
| 统计保存文件的组件 | `xd_list_components` | 组件定义、状态、主组件和实例数量、使用该组件的画板数 |
| 查找保存文件的连线 | `xd_list_interactions` | 按来源、目标或动作筛选，`issuesOnly` 仅列出无法解析的引用 |
| 定位 API 说明 | `xd_official_api_reference` | 可搜 `SceneNode.opacity` 或 `xd_api_color_to_hex`，后者同时返回方法签名和使用上下文 |

## 先读取，再排队

1. 在 XD 打开目标文档，显示 XD MCP Bridge 面板。调用 `xd_live_status` 确认文档名称和 GUID。旧面板可能只返回截断的图层快照。
2. 在调用实时工具时把刚读到的 `document.guid` 传入 `expectedDocumentGuid`。对实时查询，`nextOffset` 为下一页起点，值为 `null` 时已到末页。每页上限 500 条。当前文档改变后请重新读取。图层文字预览超过 200 字符时会带 `textTruncated`，深度不足时会带 `depthLimited`。
3. 确认实际要修改的图层 GUID。用 `xd_live_queue_edit` 或 `xd_live_queue_batch` 提交。下面的占位符需换成真实 GUID。位置是相对父节点的外框左上角，透明度范围为 0 至 1。

```json
{
  "expectedDocumentGuid": "document-guid",
  "operations": [
    { "type": "set_position", "targetGuid": "button-guid", "x": 24, "y": 164 },
    { "type": "set_layer_properties", "targetGuid": "button-guid", "opacity": 0.9, "visible": true, "markedForExport": true },
    { "type": "set_selection", "targetGuids": ["button-guid"] }
  ]
}
```

4. 在 XD 面板中预览本组操作，可选“应用这组修改”或“忽略这组修改”。批次最多 100 项。只有编辑和通用原生 API 程序需要手动确认。单纯查选区、画板、图层、资源和交互无需点击。
5. 用 `xd_live_edit_status` 查询返回的 `id`。状态依次可能为 `queued`、`delivered`，最终为 `completed`、`failed` 或 `dismissed`。切换文档会取消尚未送达的旧文档任务。已送到面板的任务只能在原文档执行，也可忽略。回报失败时面板会重试传送结果，不会为此再次执行编辑。桥接服务或插件重启后如果任务状态不明，请先核对文档。
6. 创建操作返回的 `result.created` 包含操作下标及新节点 GUID。后续操作需要使用新对象时，先应用创建批次，再引用返回的 GUID。核对修改后的图层，最后在 XD 内保存。完成状态只表示调用已经结束。

### 新建可滚动画板

将下列参数传给 `xd_live_queue_edit`。先退出组内编辑，确认新画板不会与已有画板重叠。

```json
{
  "expectedDocumentGuid": "document-guid",
  "operation": {
    "type": "create_artboard",
    "name": "详情页",
    "x": 900, "y": 0, "width": 390, "height": 1240,
    "viewportHeight": 844, "fill": "#FFFFFF"
  }
}
```

- `set_viewport_height` 适用于画板。传 `viewportHeight: null` 表示取消滚动视口。视口高度不能超过画板高度。
- `set_layer_properties` 支持 `visible`、`locked`、`opacity`、`markedForExport`、`fixedWhenScrolling`。画板不接受锁定、隐藏或透明度修改。只有画板的直接子节点可以设置固定滚动位置。
- `set_selection` 使用 `targetGuids`，空数组清除选区。不要混选画板与普通图层、父子图层或锁定图层。
- `create_line` 使用 `startX`、`startY`、`endX`、`endY`、`stroke`、`strokeWidth`。可指定 `parentGuid` 和 `name`。XD 可能重新计算线段的局部原点。
- 编辑主组件可能影响其他实例。先检查 `isMaster` 和 `symbolId`。某些原生操作会触及剪贴板、导出或文件系统，无法依靠撤销恢复。

## 分析已保存文件

在 `XD_MCP_ALLOWED_ROOTS` 范围内传入绝对路径。保存文件的解析在本地完成，不要求启动 XD。下面的参数适用于 `xd_list_interactions`。

```json
{ "path": "C:/Designs/demo.xd", "issuesOnly": true, "offset": 0, "limit": 50 }
```

- `xd_list_layers` 使用 `maxNodes` 控制每页数量，`xd_extract_text` 使用 `limit`。两者均支持 `query`、`offset`、`artboardName` 和 `artboardId`。重名画板请使用 ID。文字总数覆盖符合条件的实际文字节点。混合文字样式仅返回基础字体或首段信息，`styleRunCount` 标明保存的样式段数。
- `xd_list_components` 读取文档资源库，统计画板上显式放置的组件节点。每个定义都列出默认状态和其他状态。同步引用保留 `syncSourceGuid`，不会自动展开为副本文字。
- 保存的连线动作包括 `artboard-transition`、`overlay-transition`、`state-transition`。其中返回上一画板不需要固定目标，组件状态按定义中的状态 ID 查找。实时接口使用 XD 的 `goToArtboard`、`overlay` 和 `goBack` 等名称，流程起点最多返回 100 项。
- `issueCount` 统计无法解析的记录。内部格式变化、外部组件和不支持的动作都可能影响结果。零条异常也无法证明所有点击区域、动画或预览行为正确。没有交互文件时会返回 `hasInteractionData: false`。
- 所有保存文件工具只读。Adobe 的原型接口仅提供读取能力。本项目没有写入内部压缩包或自动重连原型的工具。

## 三项离线分析

三个工具都在本机读取已保存文件，不需要 XD 面板。结果支持 `offset` 和 `limit` 分页。以下参数使用虚构路径和 ID，调用前请替换成实际值。

### 检查流程和最短路径

先用 `xd_list_artboards` 找到入口和目标的 ID，然后调用 `xd_audit_prototype`。

```json
{
  "path": "C:/Designs/demo.xd",
  "entryArtboardIds": ["light-start", "dark-start"],
  "targetArtboardId": "checkout",
  "kind": "unreachable",
  "offset": 0,
  "limit": 50
}
```

- `entryArtboardIds` 优先于文件中可识别的流程起点。缺少起点时 `reachable` 和 `unreachable` 为 `null`。没有交互数据时不会把所有页面都标为异常。
- 从多个入口按跳转次数查找最短路径。`route.artboardIds` 给出画板顺序，`route.interactionIds` 给出对应的连线。指定目标却没有找到路径时返回 `null`。
- `kind` 可选 `unresolved-link`、`unreachable`、`no-exit`、`no-incoming` 或 `self-loop`，省略时返回所有类型。同一画板可能有多种提示。汇总始终覆盖完整文档。
- 返回上一页计作出口，组件状态切换不会跨画板。纯浮层可以通过外部点击关闭，默认不列为无出口。已禁用的连线不参与路径计算。只分析能解析的静态跳转，不模拟条件、点击遮挡或实际预览。

### 比较两版 XD 文件

使用 `xd_compare_documents`，两个路径都要在允许目录内。下面示例只看修改过的文字。

```json
{
  "beforePath": "C:/Designs/before.xd",
  "afterPath": "C:/Designs/after.xd",
  "category": "text",
  "change": "modified",
  "includeValues": true
}
```

- `category` 可选 `artboard`、`layer`、`text` 或 `interaction`。文字内容变化是图层变化的子集，不能将两项直接相加。`change` 可选 `added`、`removed` 或 `modified`。指定 `artboardId` 时，任一版本包含该对象即可匹配。
- 优先匹配稳定 ID。重复 ID 使用所属画板、父级和出现顺序，缺失 ID 时使用结构特征。查看 `diagnostics` 判断有多少项采用了这些策略。重建对象可能产生新的 ID，此时会显示一项新增和一项移除。
- 比较常用几何、文字、基本字体、填充描边、组件引用及原型目标和时间参数。长文本先完整比较，再截取前 240 个字符用于显示。关闭 `includeValues` 可仅返回标识、名称与变化字段。工具不渲染画面，也不比较图片像素、全部样式细节和视觉效果。

### 统计字体、字号和颜色

`xd_audit_styles` 在没有预设规范时输出分布和低频值。以下示例演示如何传入一组自选规范。

```json
{
  "path": "C:/Designs/demo.xd",
  "allowedFontFamilies": ["Inter", "PingFang SC"],
  "allowedFontSizes": [12, 14, 16, 20],
  "allowedColors": ["#111111", "#FFF", "#1677FF"],
  "filter": "violations",
  "rareMaxOccurrences": 1
}
```

- `kind` 可选 `fontFamily`、`fontSize` 或 `color`。`filter` 可选 `all`、`rare` 或 `violations`。只对提供了允许列表的类别判断违规。低频阈值设为 0 可关闭低频标记。
- 每个值最多提供三个实际位置示例。一个文字图层里的同一字体或字号只计一次。不同颜色的填充和描边分别计数，忽略关闭的绘制和全透明颜色。部分透明颜色按 RGB 合并，不推算背景混合后的显示效果。
- 只统计画板中显式保存的节点。同步引用不会展开，组件定义内的其他状态和渐变色标不计入纯色统计。如需查看资源库的渐变，使用 `xd_live_list_assets`。

## 官方接口依据

| 功能 | Adobe XD 参考 |
|---|---|
| 手动确认与编辑批次 | [application.editDocument](https://developer.adobe.com/xd/uxp/develop/reference/application) |
| 选区、组件和属性 | [selection](https://developer.adobe.com/xd/uxp/develop/reference/selection) · [SceneNode](https://developer.adobe.com/xd/uxp/develop/reference/scene-node) · [SymbolInstance](https://developer.adobe.com/xd/uxp/develop/reference/symbol-instance) |
| 新建画板与线段 | [Artboard](https://developer.adobe.com/xd/uxp/develop/reference/artboard) · [RootNode](https://developer.adobe.com/xd/uxp/develop/reference/root-node) · [Line](https://developer.adobe.com/xd/uxp/develop/reference/line) |
| 原型与资源 | [interactions](https://developer.adobe.com/xd/uxp/develop/reference/interactions) · [assets](https://developer.adobe.com/xd/uxp/develop/reference/assets) |

## Validation and compatibility

Run `npm test` on Node.js 24 to build and exercise the parser, command schemas, local bridge, stdio tools and a simulated XD panel. The live tests use generated fixtures and loopback HTTP. They do not launch XD. In XD itself, check that the bridge shows the desired document, test a throwaway artboard, verify its GUID and geometry, then confirm save and reopen behavior. Use the v0.1.1 panel and bridge together.
