# Adobe XD MCP

**简体中文** · [English](README.en.md) · [v0.1.1 发布页](https://github.com/KujoMiyak0/Adobe-XD-MCP/releases/tag/v0.1.1) · [更新日志](CHANGELOG.md)

## XD → Figma 可编辑转换

把本地 `.xd` 文件里的画板转成 Figma 画框（Frame），保留图层结构、可编辑文字、图片和支持的原型连线。MCP 读取已保存的文件，生成 JSON 迁移包。Figma 插件预览并创建图层。**转换时可以关闭 Adobe XD，源文件保持不变。**

| 你想做什么 | 下载 | 在 Figma 中导入的插件清单 |
|---|---|---|
| 试用示例，或导入已有的 JSON 迁移包 | [Figma 插件与示例](https://github.com/KujoMiyak0/Adobe-XD-MCP/releases/download/v0.1.1/XD-to-Figma-Plugin-v0.1.1.zip) | `XD-to-Figma-Plugin/manifest.json` |
| 转换自己的 `.xd` 文件，或使用 XD 编辑工具 | [完整工具包](https://github.com/KujoMiyak0/Adobe-XD-MCP/releases/download/v0.1.1/Adobe-XD-MCP-v0.1.1.zip) | `Adobe-XD-MCP/figma-plugin/manifest.json` |

完整工具包已包含 Figma 插件，无需同时下载两个包。[校验下载文件](https://github.com/KujoMiyak0/Adobe-XD-MCP/releases/download/v0.1.1/SHA256SUMS.txt)

## 先试用三张示例画板

1. 解压下载包。在 Figma 桌面端的开发插件菜单中导入上表对应的 `manifest.json`。
2. 打开空白设计文件，运行 **XD MCP · Figma Bridge**。选择 **导入与更新**，加载清单同目录的 `demo-package.json`。
3. 预览应显示 **3 张画板、47 个源对象、14 条原型连线**。核对目标文件后点击 **确认应用**，完成后点击 **保存导入回执**。可试着编辑文字，再预览收件箱中 Open 和 Close 的弹层交互。

**如果早期 v0.1.1 插件卡在“正在处理”**，请关闭面板，在原插件目录同时替换 `code.js` 和 `ui.html`，保留自己的 `manifest.json`，再重新运行。若已经确认写入，请先检查画布，避免重复操作。[插件安装与排查](figma-plugin/README.md)

## 转换自己的 XD 文件

[配置本地 MCP](#configure-the-mcp-server) 后，可以把下面这段话交给 AI 客户端。请将路径和画板名换成实际值，输入文件和输出目录都必须在 `XD_MCP_ALLOWED_ROOTS` 允许的范围内。请先建好输出目录，并使用新的文件名。

> 对 `C:/Designs/App.xd` 调用 `xd_figma_inspect`，把 `section` 依次设为 `boards` 和 `risks`，检查画板和风险。确认存在 Inbox 和 Message 后，用 `xd_figma_package` 将这两张画板和它们之间的原型连线导出到 `C:/Designs/Inbox.json`。保留可编辑图层，不修改源文件。

<details>
<summary>查看对应的 xd_figma_package 参数</summary>

```json
{
  "path": "C:/Designs/App.xd",
  "scope": { "boards": ["Inbox", "Message"] },
  "settings": { "strategy": "editable", "interactions": true },
  "output": "C:/Designs/Inbox.json"
}
```

</details>

在 Figma 中按示例步骤导入 `Inbox.json`。跨画板跳转需要同时选中目标画板。检查字体、蒙版、布局和原型播放效果。若回执显示 `review`，调用 `xd_figma_receipt`，将 `section` 设为 `warnings` 查看提示。导入前请确认目标文件的共享范围，Figma 可能将设计同步到云端。

<a name="configure-the-mcp-server"></a>

## 配置本地 MCP

准备 Node.js 24 或更新版本，以及支持本地标准输入输出（stdio）的 MCP 客户端。解压完整工具包，进入 `Adobe-XD-MCP` 目录运行 `npm ci`。发布包已编译好。

<details>
<summary>从 GitHub 源码构建</summary>

```powershell
git clone https://github.com/KujoMiyak0/Adobe-XD-MCP.git
cd Adobe-XD-MCP
npm ci
npm run build
```

</details>

以 Codex 为例，在配置中填写实际的 `dist/index.js` 路径和允许访问的设计目录。Windows 上多个目录用分号分隔。若客户端找不到 `node`，请填写其完整路径。保存后重新加载 MCP 连接。

```toml
[mcp_servers.adobe_xd]
command = "node"
args = ["C:/Tools/Adobe-XD-MCP/dist/index.js"]
startup_timeout_sec = 20

[mcp_servers.adobe_xd.env]
XD_MCP_ALLOWED_ROOTS = "C:/Designs"
XD_MCP_BRIDGE_PORT = "18743"
```

调用 `xd_figma_features`，返回功能索引即表示已连接。读取本地文件无需连接 XD 面板。[其他客户端的 JSON 配置](README.en.md#configure-the-mcp-server)

## 在 XD 中编辑或接收 Figma 修改

1. 在 XD 中打开“插件 → 开发 → 显示开发文件夹”。新建 `Adobe XD MCP Bridge` 目录，把项目 `plugin/` 下的全部文件复制进去，包括 `live-read.js` 和 `figma-return.js`。
2. 重新加载开发插件，打开 XD 文档和 **XD MCP Bridge** 面板。调用 `xd_live_status`，检查 `connected` 和 `supportsLiveQueries` 是否均为 `true`。
3. 查看选区、画板或图层后提交编辑。回传时，在 Figma 中选择 **导出给 XD** 保存快照，用 `xd_figma_return` 预览更改，再生成回传文件。在 XD 面板确认后应用并自行保存文档。原型连线需按清单手动补齐。

升级桥接服务后，停止旧的 `dist/live-host.js` 进程并重连 MCP。若修改端口或令牌，请保持 MCP 与 `plugin/main.js` 的设置一致。

## 验证结果与限制

**125 项自动化测试全部通过。** 在 Windows 上使用 Node.js 24.20.0 构建，并在 Figma 桌面端 126.13.5 中实测导入和原型播放。

| 实机导入的合成样本 | 画板 | 匹配的源对象 | 写入的原型连线 |
|---|---:|---:|---:|
| 本地 `.xd` 经 MCP 转换 | 2 | 18/18 | 2/2 |
| 随包 `demo-package.json` | 3 | 47/47 | 14/14 |

实测了页面跳转、返回、拖拽和弹层开关。示例文件只允许一种变量模式，因此保留了原色。两处弹层默认居中，拖拽跳转采用 300 毫秒智能动画。连线按回执和快照核对，播放测试覆盖了其中的典型交互。

此前在 Windows 版 XD 57.0.12.14 上验证了面板连接和部分原生调用。本轮未在 XD 编辑器中实测回写。XD 面板清单声明最低版本为 21.0，其他版本及操作系统尚未验证。窗口截图仅支持 Windows。

<a name="mcp-tools"></a>

## 工具与文档

共 **198 个 MCP 工具**，包括 145 个 XD 核心方法、10 个构造函数、22 个辅助工具和 21 个 XD 与 Figma 联动工具。联动工具覆盖 [130 项功能索引](docs/figma-features.md)，可用 `xd_figma_features` 按中文关键词检索。

- [XD 与 Figma 迁移指南](docs/figma-bridge.md)涵盖分批转换、原型检查、回传和局部更新。
- [XD 工具使用指南](docs/xd-workflows.md)涵盖版本比较、字体和颜色检查、选区读取与批量编辑。
- [英文工具与 API 参考](README.en.md#mcp-tools) · [核心 API 核对表](docs/core-api-audit.csv)

文档索引来自 [AdobeDocs/uxp-xd](https://github.com/AdobeDocs/uxp-xd)，遵循[原许可证](data/AdobeDocs-LICENSE)。本项目与 Adobe 官方没有隶属关系。
