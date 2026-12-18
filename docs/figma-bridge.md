# XD 与 Figma 双向迁移

[XD → Figma 插件快速开始 · English and 简体中文](../figma-plugin/README.md)

本版包含 21 个联动工具。输入功能编号或中文关键词调用 `xd_figma_features` 可找到[130 项索引](figma-features.md)及关键参数。多个编号可以共用一个工具。操作分为生成文件、预览、应用、回读四步。

**第一次使用，先选一张画板。** 本地分析只需已有的 XD 文件或 Figma 快照。Figma 画布写入由随附的开发插件完成。XD 画布写入由用户点击 XD 面板确认。本项目不会自动上传设计、启动编辑器、覆盖源文件或保存当前 XD 文档。

## 1. 离线试用

在仓库根目录运行以下命令。Node.js 24 的 Windows 环境已验证。首次安装依赖需要 npm 包源。

```powershell
npm ci
npm test
node scripts/figma-demo.mjs "D:\Design\bridge-demo"
```

示例命令要求 `D:\Design` 已存在，`bridge-demo` 为新目录。可以换成现有允许目录下的其他路径。示例包含 3 个画板、2 个组件定义、47 个源节点和 14 条连线。合成文字和图片只用于测试。测试问题见 [figma-evaluation.xml](figma-evaluation.xml)。

- `source.json` 模拟已解析的 XD 数据，`target.json` 模拟有对应关系的 Figma 快照。
- `demo-package.json` 可直接在 Figma 插件内预览。无需网络授权即可用 MCP 分析三个 JSON。
- MCP 入口为 `dist/index.js`。本地文件必须在 `XD_MCP_ALLOWED_ROOTS` 所允许的范围内，使用绝对路径。写入只接受新文件名，不会创建父目录。已运行的客户端如仍只列旧工具，可重新连接此 MCP 服务。

## 2. 从 XD 到 Figma

1. 对已保存的 `.xd` 调用 `xd_figma_inspect`。默认返回全稿摘要。依次检查 `privacy`、`risks`、`dependencies` 和 `batches`。单张超预算画板需继续按组拆分。未指定范围会读取全稿。
2. `xd_figma_design` 分析字体、自动布局候选、组件、深浅主题和变量等。结合 `xd_figma_prototype` 确认入口与范围外连线。没有显式起点时在 `scope.entries` 传入画板 ID。
3. `xd_figma_package` 生成导入包。原图可能包含被裁切掉的内容。用 `excludeHidden`、`exclude`、`excludeAssets` 过滤后重新检查。制作视觉替代时须提供已获准的本地 PNG 或 JPEG，并核对对应层。
4. 在 Figma 桌面开发环境中导入 `figma-plugin/manifest.json`，打开可编辑的测试文件。使用“导入与更新”选择导入包，检查作用范围后确认。将回执、设计快照分别保存。

下面是对合成源稿生成一个限定范围导入包的调用参数。可将路径改为原始 XD 文件。

```json
{
  "path": "D:/Design/bridge-demo/source.json",
  "output": "D:/Design/bridge-demo/pilot.json",
  "scope": {"boards":["Inbox_Light"],"follow":1,"excludeHidden":true,"entries":["light"]},
  "autoLayout": true,
  "autoConstraints": true,
  "settings": {"pages":"single","review":true,"stressWidths":[320,390,480]}
}
```

**开发插件 ID** 由 Figma 分配。随附清单没有虚构 ID。如果当前 Figma 要求 ID，先在其开发菜单创建一个新插件取得清单。在仓库根目录执行以下命令，把新清单的 ID 合入独立文件夹。该命令只读取 ID，不继承其他配置，不覆盖已有插件。

```powershell
npm run prepare:figma -- "D:\Design\empty-plugin\manifest.json" "D:\Design\xd-bridge-ready"
```

随后从生成目录导入 `manifest.json`。请保留同一插件 ID，方便识别之前的导入批次。插件声明 `allowedDomains: ["none"]`。Figma 编辑器自身可能同步云端文件，导入前确认文件、团队和素材共享范围。

### 导入与回执

- 早期 v0.1.1 在部分桌面环境会忽略 Figma 顶层编辑器发来的消息，导致面板停在“正在处理”。关闭旧面板，在原插件目录同时替换 `code.js` 和 `ui.html` 并重新打开。新版仅处理当前请求的回复，接受直接父窗口或来自 `https://www.figma.com` 的顶层编辑器发来的可信消息。
- 预览可取消，预览或导出超时 60 秒后可以重试。确认应用后，写入可能仍在继续。请先核对画布并等待回执，长时间无响应时重新打开插件核对结果。插件不会自动重试写入。同一批次已完成时会核对原页面和对象，避免重复创建。
- 有插件 ID 时，批次记录和本地文件标识使用插件私有数据。无 ID 时，插件把自动生成的文件标识、批次状态、页面和根对象 ID 存在 `xd_mcp` [共享数据](https://developers.figma.com/docs/plugins/api/properties/nodes-setsharedplugindata/)中，其他插件可读取。自填的文件标识不会写入这些共享记录，无 ID 时请在回读、重试或更新时再次输入同一标识。图层上的来源与映射标记在两种方式下均为共享数据。切换插件 ID 或安装方式后，请先导出快照核对已有对象。

### 导入选项

- `settings.strategy` 支持 `editable`、`visual` 和 `reuse`。不同策略的画板可分批导入。缺字体时先从插件导出环境字体名单，用 `fontList` 比对，再显式设置 `fontMap`、`chineseFont` 或 `fallbackFont`。
- `settings.pages` 支持 `single`、`prefix`、`flow`、`section`。多页原型需要检查跨页限制。默认新建独立页面。选区投放需在 Figma 选中单个可编辑 Frame 或组件并设置 `placement: "selection"`。
- `autoLayout` 自动采用高可信候选，`layoutIds` 为显式名单。保留例外可用 `settings.keepAbsolute`。开启 `compareLayout` 可生成对照副本。压力测试只修改副本。重叠、越界、长文本等仅做启发式提示。
- `autoThemes` 仅导入通过结构、文字、几何和出口检查的主题对。冲突色不自动绑定。指定 `settings.themes` 可分别定义语义变量。变量模式数、字体和团队库实际可用性由所在账户决定。
- 带有 `partial` 的回执交给 `xd_figma_receipt` 查看 `section=retry`。修正源稿后，在 `xd_figma_package` 中传 `resumeReceipt`，勿重复指定范围。在原文件中执行时会验证旧批次和已有对象。成功画板指向失败画板的旧出口仍需复核。没有可用回执或原对象已被移走时，重新导出快照核对。

### 在编辑器中复核

在 Windows 版 Figma 126.13.5 中，无 ID 的开发插件导入了本地合成 `.xd` 的迁移包和随包示例。分别匹配 18/18 和 47/47 个源对象，写入 2/2 和 14/14 条原型连线。回读示例时，Figma 还生成了组件集和布尔运算容器，实例也继承了组件交互。核对时应按源对象和目标匹配，直接比较总数会把这些额外项算成差异。

1. 在浅色和深色收件箱点击 Open，检查弹层，再点 Close 返回。示例的两处自定义偏移 `(12, 16)` 在测试文件中使用默认居中位置，回执会提示检查。需要精确偏移时，请在原型设置中手动核对。
2. 在示例的 Sheet 页面拖拽标题栏，确认能进入深色收件箱。宿主拒绝即时拖拽跳转时，插件会尝试 300 毫秒智能动画。示例的自动跳转延时为 10 秒。
3. 文件仅支持一种变量模式时，示例保留原色。检查回执中的 `warnings` 和 QA 副本，特别是字体替换、自动布局和蒙版。回执标记 `review` 时应逐项复核，连线写入成功不保证每个动效都与原稿一致。

## 3. 从 Figma 回传 XD

在插件“导出给 XD”中选中范围，按需附原图、字体，在本地保存快照。也可以提供有权限取得的 Figma REST 文件或节点响应。二进制 `.fig` 文件不属于本工具接受的输入。

先调用 `xd_figma_return`，省略 `output` 只预览。可分段查询 `boards`、`changes`、`created`、`errors`、`losses`、`manual`。表中每个模式写入前都需要核对对象和目标文档。

| mode | 用途 | 操作边界 |
|---|---|---|
| boards | 新画板及可编辑子层 | 自动布局按导出时尺寸展开，用 x、y 指定起始位置 |
| text | 只改文字 | 指定 target、scope，建议传 baseline 防止覆盖本地改动 |
| properties | 坐标、尺寸、样式等 | fields 限定字段，优先核对父层与坐标系 |
| theme | 指定模式颜色 | theme 选择模式，XD 接收解析后的颜色值 |
| images | 替换已定位图片 | 需原图字节，XD 无法读取当前图片的像素进行逐字节校验 |
| variants | 展开状态样张 | 保留名称和支持的属性，未创建新 XD 组件主定义 |
| notes | 生成可移除的待改文字标记 | 只作用于可定位的未解决反馈 |

确认清单后加上新 `output`，在 XD Bridge 面板点击“预览 Figma 回传文件”。核对后点击“应用这组修改”，检查结果，保存回执。现有图层找不到映射时请显式提供 `mapping`，方向为 Figma 节点 ID 到 XD 图层 GUID。只有确实存在且允许复用的 XD 组件实例才可写入 `instances`。复杂蒙版和布尔效果可用 `manualFallbacks` 指定快照内的图像资源编号。XD 官方原型接口只读，使用 `section=manual` 的补线表在原型模式复核。

小批量也可将预览文件路径、返回的 `batch` 和当前 `expectedDocumentGuid` 提交给 `xd_figma_queue`。面板仍需点击确认。队列接受最多 4,000 个节点和 820,000 字节的小包，同时受外层消息上限限制。更大包使用面板文件选择器，单次最多 30,000 个新增节点或 10,000 个修改项。大型文档请按画板分批，避免编辑器失去响应。

## 4. 三方对比和局部更新

1. 首次确认后用 `xd_figma_snapshot` 保留源端基准，另存 Figma 目标快照。需要图片回退时，基准快照也应包含原图字节。
2. `xd_figma_compare` 处理双端差异。使用 `section=history` 并提供按时间排序的 `history` 路径，可检查一对多引用和改名。`section=roundtrip` 可加中间快照 `via`，区分首次迁移、二次漂移和回传新增问题。
3. `xd_figma_sync` 将 `source`、`target`、`base` 和可选的 `targetBase` 进行比较。`base` 是上次确认的源端基准。跨软件时建议同时提供上次目标基准。文件副本需确认映射。相似名称仅产生候选。源端缺失对象进入待审清单。
4. 通过 `fields` 和 `ids` 限定更新，`ownership` 设定字段归属，`choices` 以“源编号.字段”指定 `source`、`target`、`review`、`copy`。复制按所属画板建立独立副本。遇到冲突先核对两边值再生成计划。
5. 用同一组输入和确认后的 `batch` 调用 `xd_figma_patch`。模式为 `update`、`copy` 或 `inverse`。更新前先保存逆向包并查看不可逆数量。已有 Figma 对象会在插件实际设置属性前复读。执行后保存回执和新快照。逆向包仅在当前值仍符合预期时执行。若宿主拒绝部分字段，请以回执和回读为准。

## 5. 验收与有授权时的网络功能

`xd_figma_visual` 接受两张相同尺寸、倍率、裁切条件的 PNG，每张最多 1,600 万像素。输出 `.html` 滑块或 `.png` 热图。`context` 传入源快照、目标快照和源画板编号，可结合变化区域查找可疑属性。轻微像素差异单独计数，不直接判断成抗锯齿或字体错误。

`xd_figma_report` 输出带筛选、复核人、勾选和记录导出的 HTML，或包含对象表、字体、原型路线、主题例外、差异及摘要校验值的 ZIP。可选 `images` 中每对图片使用 `left`、`right`、`label`。报告可能包含原文和截图，仅在授权范围内分享。

以下联网工具均需另行获得文件和账号授权。只在 MCP 进程的环境变量中设置适当凭据，避免把令牌写进参数、日志和交接文件。

| 工具 | 用途 |
|---|---|
| xd_figma_fetch | 按链接、节点编号、深度或版本保存快照，可选图片、变量和评论 |
| xd_figma_render | 导出指定画框的 PNG，记录倍率、裁切和版本 |
| xd_figma_versions | 列出可用历史版本 |
| xd_figma_recheck | 联网复核待更新属性，最多 150 个目标 |
| xd_figma_comment | 默认仅预览。只有用户明确批准后才提交原文、相同目标和确认摘要 |

`xd_figma_reviews` 只读本地评论快照。`xd_figma_events` 读取已经接收的事件 JSON，支持用 `FIGMA_WEBHOOK_PASSCODE` 校验。未配置时事件标为未验证。不会安装常驻监听、轮询或自动写入。REST 请求支持进程级 `FIGMA_TOKEN`、`FIGMA_ACCESS_TOKEN` 或 `FIGMA_OAUTH_TOKEN`。网络验证使用模拟响应，无真实账号调用。

## 官方能力边界与复测依据

- [Figma 插件清单和 ID](https://developers.figma.com/docs/plugins/manifest/)与[文本和字体](https://developers.figma.com/docs/plugins/working-with-text/)说明开发清单、权限和字体加载要求。
- [Figma 文件及渲染](https://developers.figma.com/docs/rest-api/file-endpoints/)、[评论](https://developers.figma.com/docs/rest-api/comments-endpoints/)与[变量](https://developers.figma.com/docs/rest-api/variables-endpoints/)可用于检查读取范围、访问许可和账号限制。
- [Adobe XD 文档编辑](https://developer.adobe.com/xd/uxp/develop/reference/application)、[原型交互](https://developer.adobe.com/xd/uxp/develop/reference/interactions)和[组件实例](https://developer.adobe.com/xd/uxp/develop/reference/symbol-instance)说明面板确认、手工补线和复用实例的限制。

测试仅涵盖本地文档、编译后的插件逻辑、浏览器界面和模拟 API。真实宿主仍需验收字体排布、旋转边界、蒙版、组件覆盖、变量模式权限、播放、滚动、XD 保存和重新打开。
