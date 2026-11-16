# Adobe XD MCP · v0.1

[简体中文](README.md) | **English**

> **Validated on Windows only.** Other operating systems have not been tested.

A local MCP server and Adobe XD development plugin for reading saved `.xd` files and creating or editing real, editable layers in the open XD document. Connect it to Codex or another local stdio MCP client.

Release: **v0.1** (package version `0.1.0`).

- **168 MCP tools**: 145 core XD methods, 10 explicitly documented constructors, and 13 supporting tools.
- Saved-file inspection, live document reads, queued editing, structured native API calls, and Windows foreground-window screenshots.
- Edits are applied from the XD bridge panel using **Apply this batch** (Chinese UI: **应用这组修改**).
- Core API names and documentation signatures match the bundled Adobe reference. This does not mean all UXP APIs are wrapped or every method has been tested end to end.

## Tested environment

| Component | Verified version / environment |
|---|---|
| Operating system | Windows only |
| Adobe XD | **57.0.12.14** |
| Node.js | **24.20.0** for the v0.1 build and automated tests |

Bridge connectivity, representative native calls, and editable screen creation were verified in XD 57.0.12.14. All 145 core methods passed runtime callability checks; their full behavior was not individually exercised. The v0.1 build and 23 automated tests passed.

The plugin manifest declares XD **21.0** as its minimum host version. This is a loading requirement, not evidence of verified compatibility with XD 21 or other versions.

## Quick start

### 1. Install and build

Install Node.js **24 or newer**, Git, Adobe XD, and a local MCP client. Access to this repository is required while it remains private.

```powershell
git clone https://github.com/KujoMiyak0/Adobe-XD-MCP.git
cd Adobe-XD-MCP
npm ci
npm run build
```

Alternatively, extract the ZIP from the [v0.1 release](https://github.com/KujoMiyak0/Adobe-XD-MCP/releases/tag/v0.1), open its `Adobe-XD-MCP` directory, and run `npm ci` and `npm run build`. The ZIP includes compiled files but excludes `node_modules`.

### 2. Install the XD plugin

1. In XD, open **Plugins → Development → Show Develop Folder**.
2. Create an `Adobe XD MCP Bridge` folder there and copy the **contents** of this project's `plugin/` directory into it. `manifest.json` should be directly inside that folder.
3. Reload development plugins, then open **Plugins → XD MCP Bridge** and keep the panel open.

### 3. Configure your MCP client

Follow [Configure the MCP server](#configure-the-mcp-server) below. Replace the example project path and allowed design directory with your actual paths. If the client cannot find `node`, replace `command` with the absolute path to your Node.js executable. Reload or restart the MCP connection after configuration.

### 4. Check the connection and edit

Open an XD document and keep the bridge panel open. Ask your AI client to check `xd_live_status`, then read the document before editing it. When a change is queued, review it in the panel and click **Apply this batch**. Check `xd_live_edit_status` for the result, then save your document in XD.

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

