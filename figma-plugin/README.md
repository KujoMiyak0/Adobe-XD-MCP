# XD → Figma · v0.1.1

## 简体中文

将本地 `.xd` 中的画板转换为 Figma Frame，在 Figma 中继续编辑文字、形状和图层。转换分为两个步骤，MCP 生成 JSON 迁移包，插件读取迁移包并创建图层。

1. **安装插件。** 解压 [Figma 插件](https://github.com/KujoMiyak0/Adobe-XD-MCP/releases/download/v0.1.1/XD-to-Figma-Plugin-v0.1.1.zip)，在 Figma 桌面端的开发插件菜单中导入 `manifest.json`。使用源码时先在项目根目录运行 `npm ci` 和 `npm run build:figma`。
2. **用示例试跑。** 打开空白 Figma 文件，运行 **XD MCP · Figma Bridge**，选择“导入与更新”。加载发布包内的 `demo-package.json`，预览 3 张示例画板后点击“确认应用”，再保存回执。
3. **转换自己的设计。** 配置 [Adobe XD MCP](https://github.com/KujoMiyak0/Adobe-XD-MCP/blob/v0.1.1/README.md)，先用 `xd_figma_inspect` 查看可用画板和风险，再用 `xd_figma_package` 生成 JSON。用这个文件重复第 2 步。原始 XD 文件保持不变。

**更新早期 v0.1.1。** 关闭插件，在原目录同时替换 `code.js` 和 `ui.html`，保留已配置的 `manifest.json`，再重新运行。要试用新版示例，请一并更新 `demo-package.json`。

**等待超过 60 秒时**，预览或导出可以重试。若已经点击“确认应用”，先检查画布并等待回执。不要重复点击写入。插件不会自动重试写入。若已看到“同一批次已导入”，请查看原来的迁移页。

**示例实测**（Windows 版 Figma 126.13.5）匹配了 47 个源对象并写入 14 条连线。打开收件箱中的按钮可查看弹层，点击 Close 返回。若文件只支持一种变量模式，插件保留原色。请按回执复核弹层位置和拖拽动画。

如 Figma 要求开发插件 ID，请先在 Figma 创建一个开发插件，从它的清单中复制 `"id"` 字段到此包的 `manifest.json`。保留包内的 `main` 和 `ui`。也可使用[迁移指南](https://github.com/KujoMiyak0/Adobe-XD-MCP/blob/v0.1.1/docs/figma-bridge.md)中的 `npm run prepare:figma`。

## English

Convert XD artboards into Figma frames with editable text, shapes and layers. The MCP server creates a JSON package from a local `.xd` file. The plugin reads that package and creates the layers in Figma.

1. **Install.** Extract the [Figma plugin](https://github.com/KujoMiyak0/Adobe-XD-MCP/releases/download/v0.1.1/XD-to-Figma-Plugin-v0.1.1.zip). In the Figma desktop app, import `manifest.json` from the development plugins menu. If using source, run `npm ci` and `npm run build:figma` from the project root first.
2. **Try the sample.** Open a blank Figma file and run **XD MCP · Figma Bridge**. Select **导入与更新** (Import and update) and load `demo-package.json` from the release ZIP. Preview the three sample artboards, click **确认应用** (Apply), then save the receipt.
3. **Convert your design.** Set up [Adobe XD MCP](https://github.com/KujoMiyak0/Adobe-XD-MCP/blob/v0.1.1/README.en.md). Use `xd_figma_inspect` to review artboards and risks, then `xd_figma_package` to create the JSON file. Repeat step 2 with that file. The original XD file stays unchanged.

**Updating an earlier v0.1.1 install.** Close the plugin and replace both `code.js` and `ui.html` in its existing folder. Keep your configured `manifest.json`, then run the plugin again. Replace `demo-package.json` as well to try the updated sample.

**After 60 seconds** you can retry a timed-out preview or export. If you already clicked Apply, inspect the canvas and wait for the receipt before attempting another write. The plugin never retries a write automatically. If it reports that the batch was already imported, check the original import page.

**Sample results in Figma 126.13.5 for Windows.** The plugin matched 47 source objects and applied 14 prototype links. In the inbox, click Open to show the overlay and Close to return. In a file with only one variable mode, the plugin keeps the original colors. Check the receipt for overlay placement and drag transitions.

If Figma requests an ID, create a development plugin in Figma and copy its assigned `"id"` field into this package's `manifest.json`. Keep the supplied `main` and `ui` fields. With the full project you can also run `npm run prepare:figma -- "D:\Design\new-plugin\manifest.json" "D:\Design\bridge-ready"` to create a new folder with that ID.

## 迁移包参数示例 · Example for `xd_figma_package`

将路径和画板名替换为自己的值。目录必须已存在、在允许范围内，输出文件必须是新文件。
Replace the paths and artboard name. Use existing directories allowed by `XD_MCP_ALLOWED_ROOTS` and a new output filename.

```json
{
  "path": "D:/Design/App.xd",
  "scope": { "boards": ["Home"] },
  "settings": { "strategy": "editable", "interactions": true },
  "output": "D:/Design/Home.json"
}
```

请核对目标文件的共享范围、字体、蒙版和原型播放效果。跨画板跳转需要同时导入目标画板。
Review file sharing, fonts, masks and prototype playback. Include destination artboards when importing cross-frame links.
