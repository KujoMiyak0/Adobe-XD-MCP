# Changelog

## v0.1.1 — 2026-12-18

### 简体中文

- **支持 XD → Figma 可编辑转换。** 通过 Figma 插件导入本地 `.xd` 生成的迁移包，将画板转换为 Frame，保留可编辑文字、图层结构、图片和支持的原型连线。
- 修复 Figma 桌面端停在“正在处理”、无插件 ID 时无法导入、嵌套组坐标偏移和自动布局间距异常。更新示例的弹层、拖拽和深色页面。
- 在 Windows 版 Figma 126.13.5 中验证了两个样本，65 个源对象全部匹配，16 条源连线全部写入。125 项自动化测试通过。
- 支持预览 Figma 回传、检查冲突和局部更新。新增 XD 文件版本对比、原型路径检查及字体与颜色检查。
- 修复嵌套图层漏读和长文档文字截断。新增 30 个 MCP 工具，共 198 个，其中 21 个用于 XD 与 Figma 联动。

### English

- **Convert XD designs to editable Figma layers.** The Figma plugin imports a package built from a local `.xd` file. Artboards become frames with editable text, layer hierarchy, images and supported prototype links.
- Fixed the Figma desktop panel getting stuck at “Processing”, imports without a plugin ID, nested group positions and auto layout spacing. Updated the sample overlays, drag interaction and dark screen.
- Verified two samples in Figma 126.13.5 on Windows. All 65 source objects matched and all 16 prototype links were applied. All 125 automated tests passed.
- Preview changes before sending them back to XD, check for conflicts and update selected layers. Compare XD revisions, trace prototype paths and check fonts and colors.
- Fixed missed nested layers and truncated text extraction in large documents. This release adds 30 MCP tools for a total of 198, including 21 for XD and Figma.

[转换指南](docs/figma-bridge.md) · [Figma plugin quick start](figma-plugin/README.md) · [Release v0.1.1](https://github.com/KujoMiyak0/Adobe-XD-MCP/releases/tag/v0.1.1)

## v0.1 — 2026-11-16

- 首次 GitHub 发布，统一发布版本为 0.1.0。
- 提供 168 个 MCP 工具，含 145 个核心方法、10 个构造函数和13个辅助工具。
- 包含 XD 开发插件、共享本地桥接、结构化原生调用、XD 文件读取与 Windows 前台截图。
- 附官方核心接口核对表；名称与文档签名匹配不等同于全部运行验证。
