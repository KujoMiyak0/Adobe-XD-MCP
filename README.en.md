# Adobe XD MCP

[简体中文](README.md) | **English**

## v0.1.1 converts XD designs to editable Figma layers

Turn artboards from a local `.xd` file into Figma frames with editable text, shapes, images, layer hierarchy and supported prototype links. Start with a single artboard, edit it in Figma and preview changes before sending them back to XD.

[Download the full package](https://github.com/KujoMiyak0/Adobe-XD-MCP/releases/download/v0.1.1/Adobe-XD-MCP-v0.1.1.zip) · [Get the Figma plugin and sample](https://github.com/KujoMiyak0/Adobe-XD-MCP/releases/download/v0.1.1/XD-to-Figma-Plugin-v0.1.1.zip) · [Changelog](CHANGELOG.md)

1. After configuring the MCP server, inspect artboards with `xd_figma_inspect` and create a JSON package with `xd_figma_package`. XD can stay closed when reading a saved file.
2. In the Figma desktop app, import `figma-plugin/manifest.json`, open a blank design file and run the plugin.
3. Choose **导入与更新** (Import and update), select the JSON package, preview it and click **确认应用** (Apply). Check fonts, masks and prototype playback, then save the receipt.

[Plugin quick start](figma-plugin/README.md) · [Migration guide in Chinese](docs/figma-bridge.md) · [130 feature references in Chinese](docs/figma-features.md)

## Inspect and edit XD documents

- Compare revisions, trace prototype paths and check fonts and colors with the [XD tools](docs/xd-workflows.md). Connect the XD panel to edit an open document.
- **198 MCP tools** cover 145 core XD methods, 10 constructors, 22 supporting tools and 21 XD ↔ Figma tools.
- Read selections, artboards, layers, assets and interactions directly. The XD panel asks for approval before applying edits, return transfers or native calls. Recreate prototype links manually when transferring designs back to XD.

## Tested environment

| Component | Verified version / environment |
|---|---|
| Operating system | Windows only |
| Adobe XD | **57.0.12.14** for previous bridge and native API checks |
| Node.js | **24.20.0** for the v0.1.1 build and automated tests |

**Tested on Windows only.** All 105 automated tests passed for v0.1.1. Conversion checks used a real local XD file, offline plugin code and simulated APIs. End-to-end testing in the actual XD and Figma editors is still pending. Earlier tests in XD 57.0.12.14 covered bridge connectivity, representative native calls and editable screens. All 145 core methods passed callability checks.

The XD plugin declares 21.0 as its minimum loading version. Compatibility with other XD versions and operating systems remains unverified.

## Quick start

### 1. Install and build

Install Node.js **24 or newer** and a local MCP client. If using the full release ZIP, extract it, open the `Adobe-XD-MCP` directory and run `npm ci`. To build from source with Git, run the following commands.

```powershell
git clone https://github.com/KujoMiyak0/Adobe-XD-MCP.git
cd Adobe-XD-MCP
npm ci
npm run build
```

For saved XD files, skip the XD panel and go straight to [MCP configuration](#configure-the-mcp-server) and the [Figma plugin quick start](figma-plugin/README.md).

### 2. Install the XD plugin for live editing and return transfers

1. In XD, open **Plugins → Development → Show Develop Folder**.
2. Create an `Adobe XD MCP Bridge` folder there and copy the **contents** of this project's `plugin/` directory into it. `manifest.json` should be directly inside that folder.
3. Include both `live-read.js` and `figma-return.js` when updating. Reload development plugins, then open **Plugins → XD MCP Bridge** and keep the panel visible. Stop your previous shared bridge process after upgrading and reconnect your MCP client.

### 3. Configure your MCP client

Follow [Configure the MCP server](#configure-the-mcp-server) below. Replace the example project path and allowed design directory with your actual paths. If the client cannot find `node`, replace `command` with the absolute path to your Node.js executable. Reload or restart the MCP connection after configuration.

### 4. Check the connection and edit

Open an XD document and keep the bridge panel open. Ask your AI client to check `xd_live_status`, then read the document before editing it. The updated panel reports `supportsLiveQueries: true`. Pass `expectedDocumentGuid` from the status when targeting a particular document. Review pending changes in the panel, then click **Apply this batch** or **Dismiss**. Check `xd_live_edit_status` for the result, then save your document in XD.

## Configure the MCP server

Example Codex configuration:

```toml
[mcp_servers.adobe_xd]
command = "node"
args = ["C:/Tools/Adobe-XD-MCP/dist/index.js"]
startup_timeout_sec = 20

[mcp_servers.adobe_xd.env]
XD_MCP_ALLOWED_ROOTS = "C:/Designs"
XD_MCP_BRIDGE_PORT = "18743"
```

For clients using the `mcpServers` JSON format:

```json
{
  "mcpServers": {
    "adobe-xd": {
      "command": "node",
      "args": ["C:/Tools/Adobe-XD-MCP/dist/index.js"],
      "env": {
        "XD_MCP_ALLOWED_ROOTS": "C:/Designs",
        "XD_MCP_BRIDGE_PORT": "18743"
      }
    }
  }
}
```

The shared local bridge listens on `127.0.0.1:18743` by default and uses a bearer token. If you change the port or token, keep the MCP environment and `plugin/main.js` consistent. Multiple MCP clients share the bridge. After changing bridge code or its token, stop the old `dist/live-host.js` process so the next client starts the updated bridge.

Windows screenshots require XD to be in the foreground and fully visible. The helper is compiled using the system .NET Framework C# compiler during the build. This capture feature is not provided on other operating systems.

Separate multiple allowed Windows directories in `XD_MCP_ALLOWED_ROOTS` with `;`.

## API reference and attribution

The existing [English tool and API reference](README.md#mcp-tools) includes batch examples, native call syntax, object handles, file-format limits, and runtime restrictions. The [core API audit](docs/core-api-audit.csv) lists all 155 core entries.

The bundled documentation index is derived from [AdobeDocs/uxp-xd](https://github.com/AdobeDocs/uxp-xd). Its license is retained in [data/AdobeDocs-LICENSE](data/AdobeDocs-LICENSE). This project is not affiliated with Adobe.
