# XD 与 Figma 联动功能索引

本索引与 `xd_figma_features` 使用相同的编号和入口。测试按真实工作流程组织，一个用例会验证多个相关功能。表中注明了验证方式。模拟环境无法判断真实排版、云端权限或原型播放器结果。15 个实验项需人工核验。可按表中编号在测试代码中检索断言。

[查看迁移指南](figma-bridge.md)

## 迁移准备

| 编号 | 能力 | 工具 | 参数或行为 | 验证方式 | 用例 |
|---|---|---|---|---|---|
| A01 | 扫描 XD 的迁移风险 | `xd_figma_inspect` | section=risks | 本地数据 | [core](../test/figma-core.test.mjs#L23) |
| A02 | 指定迁移范围 | `xd_figma_inspect` | scope.ids / boards / paths，section=boards | 本地数据 | [core](../test/figma-core.test.mjs#L60) |
| A03 | 带齐关联页面 | `xd_figma_inspect` | scope.follow，section=dependencies | 本地数据 | [core](../test/figma-core.test.mjs#L60) |
| A04 | 生成可检查的中间包 | `xd_figma_package` | path + output，核对 batch | 本地数据、Figma 模拟 | [core](../test/figma-core.test.mjs#L23) [plugin](../test/figma-plugin.test.mjs#L365) |
| A05 | 资源与隐私预览 | `xd_figma_inspect` | section=privacy | 本地数据 | [core](../test/figma-core.test.mjs#L60) |
| A06 | 检查目标文件 | `xd_figma_compare` | section=candidates，目标页面见 inspect.pages | 同步模拟 | [sync](../test/figma-sync.test.mjs#L19) |
| A07 | 自动规划试迁移样本 | `xd_figma_inspect` | section=summary | 本地数据 | [core](../test/figma-core.test.mjs#L60) |
| A08 | 估算导入批次 | `xd_figma_inspect` | section=batches，batchNodes / batchBytes | 本地数据 | [core](../test/figma-core.test.mjs#L60) |
| A09 | 预设转换策略 | `xd_figma_package` | settings.strategy，由不同画板范围分别打包 | 本地数据 | [core](../test/figma-core.test.mjs#L87) |
| A10 | 记录跨端对象对应表 | `xd_figma_receipt` | section=mapping，对应历史见 compare.history | Figma 模拟、同步模拟 | [plugin](../test/figma-plugin.test.mjs#L16) [sync](../test/figma-sync.test.mjs#L19) |
| A11 | 建立试迁移区 | `xd_figma_package` | settings.placement=new-page | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L16) |
| A12 | 生成单次交接说明 | `xd_figma_inspect` | section=handoff | 本地数据、Figma 模拟 | [core](../test/figma-core.test.mjs#L87) [plugin](../test/figma-plugin.test.mjs#L439) |

## 画板与图形

| 编号 | 能力 | 工具 | 参数或行为 | 验证方式 | 用例 |
|---|---|---|---|---|---|
| B01 | 画板转可编辑 Frame | `xd_figma_package` | 默认 Frame，保留源编号和背景 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L16) |
| B02 | 模块转 Page 和 Section | `xd_figma_package` | settings.pages=prefix / flow / section | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L16) |
| B03 | 还原画板之间的位置 | `xd_figma_package` | settings.offset，超大坐标自动平移 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L16) |
| B04 | 图层树与前后顺序 | `xd_figma_package` | 默认按层级导入，滚动固定层移到上方 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L16) |
| B05 | 基本图形原生化 | `xd_figma_package` | 自动识别基本几何与独立圆角 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L50) |
| B06 | 旋转与翻转复原 | `xd_figma_package` | 自动转换 matrix，复杂变换需叠图 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L50) |
| B07 | 裁切边界与滚动视口 | `xd_figma_package` | 读取 viewport，设置滚动与裁切 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L16) |
| B08 | 保留可编辑矢量 | `xd_figma_package` | 解析 path，保留绘制规则 | 本地数据、Figma 模拟 | [core](../test/figma-core.test.mjs#L108) [plugin](../test/figma-plugin.test.mjs#L50) |
| B09 | 布尔运算重建 | `xd_figma_package` | 根据 booleanOp 和原始子层尝试重建 | Figma 模拟，实验项 | [plugin](../test/figma-plugin.test.mjs#L50) |
| B10 | 多层蒙版转换 | `xd_figma_package` | 读取 mask，复杂组可指定 fallbacks | Figma 模拟，实验项 | [plugin](../test/figma-plugin.test.mjs#L50) |
| B11 | 选区投放到目标位置 | `xd_figma_package` | settings.placement=selection，选择一个容器 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L109) |
| B12 | 局部保真替代 | `xd_figma_package` | fallbacks + settings.strategy=visual | 本地数据、Figma 模拟 | [core](../test/figma-core.test.mjs#L87) [plugin](../test/figma-plugin.test.mjs#L109) |

## 文字与资源

| 编号 | 能力 | 工具 | 参数或行为 | 验证方式 | 用例 |
|---|---|---|---|---|---|
| C01 | 保留可编辑文字 | `xd_figma_package` | 保留原文字，缺字库时用 settings.fontMap | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L142) |
| C02 | 核对字体可用性 | `xd_figma_design` | section=fonts，配合 fontList / target | 本地数据、Figma 模拟 | [core](../test/figma-core.test.mjs#L116) [plugin](../test/figma-plugin.test.mjs#L142) |
| C03 | 中英文分别映射 | `xd_figma_package` | settings.chineseFont，按字符区间替换 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L142) |
| C04 | 混排富文本重建 | `xd_figma_package` | 读取 runs，异常字符边界保留基本样式 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L142) |
| C05 | 文本框模式转换 | `xd_figma_package` | 读取 box，自动宽高或固定区域 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L142) |
| C06 | 字距和行高换算 | `xd_figma_design` | section=typography | 本地数据 | [core](../test/figma-core.test.mjs#L116) |
| C07 | 原图与裁剪关系 | `xd_figma_package` | 携带图片原始字节与 crop，缺图记警告 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L50) |
| C08 | 重复图片只导入一次 | `xd_figma_package` | 按图片摘要去重，保留每层裁切 | 本地数据、Figma 模拟 | [core](../test/figma-core.test.mjs#L87) [plugin](../test/figma-plugin.test.mjs#L50) |
| C09 | 填充与描边转换 | `xd_figma_package` | 读取 fill / stroke / dashes 等 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L50) |
| C10 | 渐变方向与色标匹配 | `xd_figma_package` | 读取 gradient，按色标和方向换算 | Figma 模拟，实验项 | [plugin](../test/figma-plugin.test.mjs#L50) |
| C11 | 阴影、模糊与混合模式 | `xd_figma_package` | 读取 effects / blend，可配 fallbacks | Figma 模拟，实验项 | [plugin](../test/figma-plugin.test.mjs#L50) |
| C12 | 对照导出规格 | `xd_figma_compare` | section=exports | 差异复核 | [quality](../test/figma-quality.test.mjs#L39) |
| C13 | 写入切图配置 | `xd_figma_package` | settings.exports，合并已有规格 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L50) |

## 响应式布局

| 编号 | 能力 | 工具 | 参数或行为 | 验证方式 | 用例 |
|---|---|---|---|---|---|
| D01 | 识别可自动布局的组 | `xd_figma_design` | section=layout | 本地数据 | [core](../test/figma-core.test.mjs#L116) |
| D02 | 列表转自动布局 | `xd_figma_package` | autoLayout=true 或 layoutIds | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L172) |
| D03 | 按钮随文字伸缩 | `xd_figma_package` | layoutIds 选择按钮，背景保持绝对定位 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L172) |
| D04 | 识别左右分布 | `xd_figma_package` | settings.layouts 或 layoutIds | 本地数据、Figma 模拟 | [core](../test/figma-core.test.mjs#L116) [plugin](../test/figma-plugin.test.mjs#L172) |
| D05 | 约束与尺寸规则 | `xd_figma_package` | autoConstraints 或 settings.constraints | 本地数据、Figma 模拟 | [core](../test/figma-core.test.mjs#L116) [plugin](../test/figma-plugin.test.mjs#L172) |
| D06 | 固定导航与浮动控件 | `xd_figma_package` | 按 fixed 识别，需在演示模式复测 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L172) |
| D07 | 重复网格转可调列表 | `xd_figma_package` | layoutIds 选择已识别的重复网格 | Figma 模拟，实验项 | [plugin](../test/figma-plugin.test.mjs#L172) |
| D08 | 多屏反推响应规则 | `xd_figma_design` | section=responsive，结合 stressWidths | 本地数据，实验项 | [core](../test/figma-core.test.mjs#L116) |
| D09 | 对照布局副本 | `xd_figma_package` | settings.compareLayout=true | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L172) |
| D10 | 多尺寸压力测试 | `xd_figma_package` | settings.stressWidths，生成测试副本 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L172) |
| D11 | 长文案与大字号压测 | `xd_figma_package` | settings.stressText / stressScale | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L172) |
| D12 | 保留手工布局例外 | `xd_figma_package` | settings.keepAbsolute | 本地数据 | [core](../test/figma-core.test.mjs#L116) |

## 组件与变量

| 编号 | 能力 | 工具 | 参数或行为 | 验证方式 | 用例 |
|---|---|---|---|---|---|
| E01 | 重复控件候选 | `xd_figma_design` | section=repeat | 本地数据 | [core](../test/figma-core.test.mjs#L140) |
| E02 | 匹配目标组件库 | `xd_figma_design` | section=library，提供 target | 本地数据、Figma 模拟 | [core](../test/figma-core.test.mjs#L140) [plugin](../test/figma-plugin.test.mjs#L225) |
| E03 | 主组件与实例重建 | `xd_figma_package` | settings.components=true，依赖源组件定义 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L225) |
| E04 | 保留实例差异 | `xd_figma_package` | 读取实例覆盖与子层引用 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L225) |
| E05 | 控件状态转变体 | `xd_figma_package` | 有状态定义时自动组合，支持 settings.sets | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L225) |
| E06 | 配置组件属性 | `xd_figma_package` | settings.props 指定字段、属性名和类型 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L225) |
| E07 | 嵌套实例迁移 | `xd_figma_package` | 递归处理主组件依赖，无法复用时展开 | Figma 模拟，实验项 | [plugin](../test/figma-plugin.test.mjs#L225) |
| E08 | 深浅画板自动配对 | `xd_figma_design` | section=pairs | 本地数据 | [core](../test/figma-core.test.mjs#L140) |
| E09 | 深浅色转变量模式 | `xd_figma_package` | autoThemes=true，跳过冲突配对 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L281) |
| E10 | 原始色与语义色分层 | `xd_figma_package` | settings.themes + settings.darkBoards | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L281) |
| E11 | 建立字号和效果样式 | `xd_figma_package` | settings.styles=true | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L281) |
| E12 | 间距、圆角变量绑定 | `xd_figma_package` | settings.numericVariables=true | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L281) |
| E13 | 主题例外报告 | `xd_figma_design` | section=exceptions | 本地数据 | [core](../test/figma-core.test.mjs#L140) |
| E14 | 生成组件对照页 | `xd_figma_package` | settings.overview=true | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L172) |
| E15 | 变量绑定完整性检查 | `xd_figma_design` | section=bindings | 本地数据、Figma 模拟 | [core](../test/figma-core.test.mjs#L140) [plugin](../test/figma-plugin.test.mjs#L281) |

## 原型交互

| 编号 | 能力 | 工具 | 参数或行为 | 验证方式 | 用例 |
|---|---|---|---|---|---|
| F01 | 建立连线对应表 | `xd_figma_prototype` | section=wires | 本地数据 | [core](../test/figma-core.test.mjs#L165) |
| F02 | 重建点击跳转 | `xd_figma_package` | settings.interactions=true，先建目标再连线 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L309) |
| F03 | 设置流程起点 | `xd_figma_package` | scope.entries，缺少入口时可指定 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L309) |
| F04 | 弹层与弹窗位置 | `xd_figma_package` | OVERLAY 与 position，遮罩需实测 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L309) |
| F05 | 返回与关闭动作 | `xd_figma_package` | 映射 BACK / CLOSE | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L309) |
| F06 | 页面内滚动定位 | `xd_figma_package` | 映射 SCROLL_TO，需要目标在范围内 | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L309) |
| F07 | 延时跳转与过渡 | `xd_figma_package` | 读取 delay / duration / direction | Figma 模拟、差异复核 | [plugin](../test/figma-plugin.test.mjs#L309) [quality](../test/figma-quality.test.mjs#L80) |
| F08 | 手势与按键匹配 | `xd_figma_package` | 映射悬停、拖动和键盘事件 | Figma 模拟，实验项 | [plugin](../test/figma-plugin.test.mjs#L309) |
| F09 | 自动动画转 Smart Animate | `xd_figma_package` | 映射 SMART_ANIMATE，风险见 prototype.wires | Figma 模拟、差异复核，实验项 | [plugin](../test/figma-plugin.test.mjs#L309) [quality](../test/figma-quality.test.mjs#L80) |
| F10 | 状态切换转交互组件 | `xd_figma_package` | settings.stateLinks=true，需目标变体 | Figma 模拟，实验项 | [plugin](../test/figma-plugin.test.mjs#L309) |
| F11 | 变量驱动的原型分支 | `xd_figma_package` | settings.conditional + settings.branch | Figma 模拟，实验项 | [plugin](../test/figma-plugin.test.mjs#L344) |
| F12 | 不兼容交互说明 | `xd_figma_prototype` | section=skipped | 本地数据 | [core](../test/figma-core.test.mjs#L165) |
| F13 | 两端流程一致性检查 | `xd_figma_compare` | section=flow | 本地数据、差异复核 | [core](../test/figma-core.test.mjs#L165) [quality](../test/figma-quality.test.mjs#L80) |

## 读取与评审

| 编号 | 能力 | 工具 | 参数或行为 | 验证方式 | 用例 |
|---|---|---|---|---|---|
| G01 | 粘贴链接读取指定画框 | `xd_figma_fetch` | ref 可带 node-id，可附 ids | REST 模拟 | [rest](../test/figma-rest.test.mjs#L13) |
| G02 | 选择导入页面 | `xd_figma_inspect` | section=pages / boards，配合 scope 和 render | REST 模拟 | [rest](../test/figma-rest.test.mjs#L13) |
| G03 | 导出结构化快照 | `xd_figma_snapshot` | path + output，images 按需开启 | REST 模拟 | [rest](../test/figma-rest.test.mjs#L13) |
| G04 | 读取渲染参考图 | `xd_figma_render` | ref + nodeId + output，scale 与 version 可选 | REST 模拟 | [rest](../test/figma-rest.test.mjs#L50) |
| G05 | 下载获准的图片填充 | `xd_figma_fetch` | images=true，读取本次引用的图片 | REST 模拟 | [rest](../test/figma-rest.test.mjs#L13) |
| G06 | 获取组件和实例关系 | `xd_figma_design` | section=instances | 本地数据 | [core](../test/figma-core.test.mjs#L140) |
| G07 | 解析主题当前值 | `xd_figma_design` | section=variables / bindings，mode 可选 | 本地数据、Figma 模拟、REST 模拟 | [core](../test/figma-core.test.mjs#L140) [plugin](../test/figma-plugin.test.mjs#L281) [rest](../test/figma-rest.test.mjs#L13) |
| G08 | 选择历史版本比对 | `xd_figma_versions` | 指定 ref 取版本，再按 version 拉取并比较 | REST 模拟 | [rest](../test/figma-rest.test.mjs#L50) |
| G09 | 评审意见定位 | `xd_figma_reviews` | section=comments，提供 XD target | REST 模拟 | [rest](../test/figma-rest.test.mjs#L73) |
| G10 | 评审意见转修改单 | `xd_figma_reviews` | section=tasks / conflicts | REST 模拟 | [rest](../test/figma-rest.test.mjs#L73) |
| G11 | 追踪评论处理结果 | `xd_figma_reviews` | section=tracking，提供 previous | REST 模拟 | [rest](../test/figma-rest.test.mjs#L73) |
| G12 | 本地快照导入检查 | `xd_figma_inspect` | section=warnings / risks / images | 本地数据、REST 模拟 | [core](../test/figma-core.test.mjs#L23) [rest](../test/figma-rest.test.mjs#L13) |

## 回传 XD

| 编号 | 能力 | 工具 | 参数或行为 | 验证方式 | 用例 |
|---|---|---|---|---|---|
| H01 | 回传前差异预览 | `xd_figma_return` | section=summary / boards / changes / errors | XD 模拟、面板模拟 | [return](../test/figma-return.test.mjs#L12) [panel](../test/figma-panel.test.mjs#L84) |
| H02 | 画框转独立 XD 画板 | `xd_figma_return` | mode=boards，指定 scope 和起始坐标 | XD 模拟、面板模拟 | [return](../test/figma-return.test.mjs#L12) [panel](../test/figma-panel.test.mjs#L84) |
| H03 | 仅回传确认的文案 | `xd_figma_return` | mode=text，配合 scope、target、baseline | XD 模拟、面板模拟 | [return](../test/figma-return.test.mjs#L62) [panel](../test/figma-panel.test.mjs#L114) |
| H04 | 同步基础几何与样式 | `xd_figma_return` | mode=properties + fields | XD 模拟 | [return](../test/figma-return.test.mjs#L62) |
| H05 | 指定主题回填 | `xd_figma_return` | mode=theme + theme，核对颜色变量 | XD 模拟 | [return](../test/figma-return.test.mjs#L115) |
| H06 | 自动布局展开为静态层 | `xd_figma_return` | mode=boards，按快照中的实际尺寸展开 | XD 模拟 | [return](../test/figma-return.test.mjs#L12) |
| H07 | 复用已有 XD 组件 | `xd_figma_return` | mode=boards + instances + target | XD 模拟 | [return](../test/figma-return.test.mjs#L150) |
| H08 | 变体拆成状态样张 | `xd_figma_return` | mode=variants | XD 模拟 | [return](../test/figma-return.test.mjs#L150) |
| H09 | 矢量与蒙版回填 | `xd_figma_return` | mode=boards，复杂效果可传 manualFallbacks | XD 模拟，实验项 | [return](../test/figma-return.test.mjs#L12) |
| H10 | 替换指定图片资源 | `xd_figma_return` | mode=images，核对裁剪和宽高比 | XD 模拟 | [return](../test/figma-return.test.mjs#L115) |
| H11 | 生成 XD 手工补线表 | `xd_figma_return` | section=manual，在 XD 中手工补线 | 本地数据、XD 模拟 | [core](../test/figma-core.test.mjs#L165) [return](../test/figma-return.test.mjs#L12) |
| H12 | 在 XD 标记待改图层 | `xd_figma_return` | mode=notes + scope，生成可移除文字标记 | XD 模拟 | [return](../test/figma-return.test.mjs#L188) |
| H13 | 回传后的能力损失表 | `xd_figma_return` | section=losses | XD 模拟 | [return](../test/figma-return.test.mjs#L12) |

## 增量同步

| 编号 | 能力 | 工具 | 参数或行为 | 验证方式 | 用例 |
|---|---|---|---|---|---|
| I01 | 三方差异比较 | `xd_figma_sync` | source / target / base / targetBase | 同步模拟 | [sync](../test/figma-sync.test.mjs#L60) |
| I02 | 字段级归属规则 | `xd_figma_sync` | ownership 按字段选择处理规则 | 同步模拟 | [sync](../test/figma-sync.test.mjs#L60) |
| I03 | 找回改名和移动的对象 | `xd_figma_sync` | section=candidates，确认后传 mapping | 同步模拟 | [sync](../test/figma-sync.test.mjs#L19) |
| I04 | 文件副本识别 | `xd_figma_sync` | section=identity，副本用 allowCopy + mapping | 同步模拟 | [sync](../test/figma-sync.test.mjs#L19) |
| I05 | 局部同步计划 | `xd_figma_sync` | section=affected，配合 ids / fields | 同步模拟 | [sync](../test/figma-sync.test.mjs#L60) |
| I06 | 更新已有 Figma 节点 | `xd_figma_patch` | mode=update + batch，交给插件应用 | 同步模拟 | [sync](../test/figma-sync.test.mjs#L102) |
| I07 | 删除候选隔离 | `xd_figma_sync` | section=removed，只列出删除候选 | 同步模拟 | [sync](../test/figma-sync.test.mjs#L60) |
| I08 | 冲突逐项选边 | `xd_figma_sync` | choices 按源编号和字段选择，副本用 patch.copy | 同步模拟 | [sync](../test/figma-sync.test.mjs#L60) |
| I09 | 防止重复导入 | `xd_figma_sync` | section=replay，配合插件批次检查 | Figma 模拟、同步模拟 | [plugin](../test/figma-plugin.test.mjs#L365) [sync](../test/figma-sync.test.mjs#L102) |
| I10 | 写入前重新读取 | `xd_figma_recheck` | ref + path，插件写入前也复查属性 | 同步模拟 | [sync](../test/figma-sync.test.mjs#L102) |
| I11 | 中断续传记录 | `xd_figma_receipt` | section=retry，续传使用 package.resumeReceipt | Figma 模拟、同步模拟 | [plugin](../test/figma-plugin.test.mjs#L365) [sync](../test/figma-sync.test.mjs#L102) |
| I12 | 可逆变更清单 | `xd_figma_patch` | mode=inverse + batch，需要旧值 | 同步模拟 | [sync](../test/figma-sync.test.mjs#L102) |
| I13 | 更新通知转待办 | `xd_figma_events` | path 指向事件 JSON，按文件去重 | REST 模拟，实验项 | [rest](../test/figma-rest.test.mjs#L106) |
| I14 | 局部合并布局改动 | `xd_figma_sync` | section=risks，保留目标端布局 | 同步模拟，实验项 | [sync](../test/figma-sync.test.mjs#L60) |

## 验收与交付

| 编号 | 能力 | 工具 | 参数或行为 | 验证方式 | 用例 |
|---|---|---|---|---|---|
| J01 | 双端截图叠图 | `xd_figma_visual` | left / right，output 选择 HTML 或 PNG | 差异复核 | [quality](../test/figma-quality.test.mjs#L12) |
| J02 | 结构完整度核对 | `xd_figma_compare` | section=summary | 差异复核 | [quality](../test/figma-quality.test.mjs#L39) |
| J03 | 文案逐字对照 | `xd_figma_compare` | section=text | 差异复核 | [quality](../test/figma-quality.test.mjs#L39) |
| J04 | 位置与间距误差 | `xd_figma_compare` | section=geometry | 差异复核 | [quality](../test/figma-quality.test.mjs#L39) |
| J05 | 字体与基线验收 | `xd_figma_compare` | section=font | 差异复核 | [quality](../test/figma-quality.test.mjs#L12) |
| J06 | 可编辑性统计 | `xd_figma_compare` | section=editable | 差异复核 | [quality](../test/figma-quality.test.mjs#L39) |
| J07 | 深浅主题切换验收 | `xd_figma_compare` | section=themes，渲染结果再交给 visual | 差异复核 | [quality](../test/figma-quality.test.mjs#L39) |
| J08 | 交互回归路线 | `xd_figma_prototype` | section=tests，marks 记录人工结果 | 本地数据 | [core](../test/figma-core.test.mjs#L165) |
| J09 | 往返损失测试 | `xd_figma_compare` | section=roundtrip，传入 via 区分三阶段 | 差异复核、XD 模拟 | [quality](../test/figma-quality.test.mjs#L102) [return](../test/figma-return.test.mjs#L212) |
| J10 | 生成可点击的验收单 | `xd_figma_report` | output 以 .html 结尾，可附 images | 差异复核 | [quality](../test/figma-quality.test.mjs#L119) |
| J11 | 生成 Figma 验收页 | `xd_figma_package` | settings.review=true，结合 previews 和 target | Figma 模拟 | [plugin](../test/figma-plugin.test.mjs#L172) |
| J12 | 将复核项发到评论 | `xd_figma_comment` | 先预览，明确批准后才使用 confirmation | REST 模拟 | [rest](../test/figma-rest.test.mjs#L93) |
| J13 | 迁移结果交付包 | `xd_figma_report` | output 以 .zip 结尾，可附 images | 差异复核 | [quality](../test/figma-quality.test.mjs#L119) |
| J14 | 自动归因与复测建议 | `xd_figma_compare` | section=causes，配合 visual.context 定位区域 | 差异复核，实验项 | [quality](../test/figma-quality.test.mjs#L39) |
