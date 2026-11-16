import { coreAPIs, buildCoreAPIProgram } from "./core-api.js";
import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import { extractXDText, inspectXDFile, listXDLayerSummaries } from "./xd.js";
import { createXDLiveClient } from "./live-client.js";
import { captureXDWindow } from "./capture.js";

const server = new McpServer({
  name: "adobe-xd-inspector",
  version: "0.1.0"
});

const liveBridge = createXDLiveClient();
await liveBridge.start();

for (const def of coreAPIs) {
  const target = z.json().describe("Native object descriptor: {$node:guid}, {$handle:id}, or {$ref:name} saved by setup. Optional path addresses nested objects.");
  server.registerTool(def.tool, {
    title: `${def.owner}.${def.member}${def.kind === "constructor" ? " constructor" : ""}`,
    description: `${def.summary} Native signature: ${def.signature}. Official reference: ${def.url}. Queued for XD Apply. Positional args keep the official order; use object references or callback setup steps for native values. Default context: ${def.context}. Native object results return $handle references valid until the plugin reloads; returns can select JSON fields from $ref:result. Runtime version, permissions and edit-context rules still apply.`,
    inputSchema: z.object({
      target: def.defaultTarget ? target.optional() : target,
      args:z.array(z.json()).max(100).default([]),
      setup:z.array(z.record(z.string(),z.json())).max(199).default([]).describe("Optional native API setup steps, e.g. construct a Color or define a callback, saved as $ref values."),
      returns:z.json().optional().describe("Optional JSON result projection, e.g. {$ref:result,path:[guid]}. Omit to receive a native object handle or scalar."),
      context:z.enum(["edit","panel"]).optional()
    })
  }, async (call) => {
    try {
      const operation = buildCoreAPIProgram(def,call);
      if (!(await liveBridge.getStatus()).connected) throw new Error("XD bridge is offline. Open the updated XD MCP Bridge panel.");
      const result=await liveBridge.enqueue(operation);
      return {content:[{type:"text",text:JSON.stringify(result)}],structuredContent:result};
    } catch (error) {return {content:[{type:"text",text:error instanceof Error ? error.message : String(error)}],isError:true};}
  });
}

const officialIndex = JSON.parse(readFileSync(new URL("../data/official-api-index.json", import.meta.url), "utf8"));
server.registerTool("xd_official_api_reference", {
  title: "Search official XD and UXP API reference",
  description: "Search the bundled Adobe official API index: modules, classes, properties and methods. Returns official URLs and source revision. An index entry is not a runtime support guarantee.",
  inputSchema: z.object({ query: z.string().max(200).default(""), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(50).default(20) })
}, async ({query,offset,limit}) => {
  const terms=query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches=officialIndex.pages.filter((page: unknown) => terms.every(term=>JSON.stringify(page).toLowerCase().includes(term)));
  const result={source:officialIndex.source,revision:officialIndex.revision,total:matches.length,pages:matches.slice(offset,offset+limit)};
  return {content:[{type:"text",text:JSON.stringify(result)}],structuredContent:result};
});
server.registerTool("xd_live_queue_api_program", {
  title: "Queue native Adobe XD and UXP API calls",
  description: "Queue structured native XD/UXP API calls without dynamic code. program.steps supports get, set, call, construct, inspect, callback; saveAs stores an object reference. Values can contain {$ref:name,path:[...]}, {$handle:id,path:[...]}, {$module:name,path:[...]}, {$node:guid}, {$global:selection|root|document|window,path:[...]}. Each step has action,target,path,args,value,saveAs as needed. callback steps have steps and returns; arguments are available as {$ref:arguments,path:[0]}. Top-level calls await promises; callback steps run synchronously and may return the last promise, but cannot await intermediate promises. program.returns selects JSON output. Use official documentation for native signatures. context=edit uses editDocument; panel runs outside a batch. Both require the user Apply click. Native permissions/version/context restrictions remain; lifecycle entrypoints require manifest/startup changes. No arbitrary script strings are executed.",
  inputSchema: z.object({program:z.object({steps:z.array(z.record(z.string(),z.json())).min(1).max(200),returns:z.json().optional(),returnReference:z.boolean().optional()}),label:z.string().min(1).max(100),context:z.enum(["edit","panel"]).default("edit")})
}, async ({program,label,context}) => {
  if (!(await liveBridge.getStatus()).connected) return {content:[{type:"text",text:"XD bridge is offline. Open the updated XD MCP Bridge panel."}],isError:true};
  const result=await liveBridge.enqueue({type:"official_api",program,label,context});
  return {content:[{type:"text",text:JSON.stringify(result)}],structuredContent:result};
});

const filePathSchema = z.object({
  path: z.string().min(1).describe("Absolute path to an Adobe XD .xd file inside an allowed folder.")
});

const layersSchema = z.object({
  path: z.string().min(1).describe("Absolute path to an Adobe XD .xd file inside an allowed folder."),
  artboardName: z.string().optional().describe("Optional exact artboard name. Omit to list layers from every artboard."),
  maxDepth: z.number().int().min(0).max(32).default(8).describe("Maximum nesting depth to return, from 0 to 32."),
  maxNodes: z.number().int().min(1).max(5000).default(1000).describe("Maximum number of layer summaries to return.")
});

const textSchema = z.object({
  path: z.string().min(1).describe("Absolute path to an Adobe XD .xd file inside an allowed folder."),
  artboardName: z.string().optional().describe("Optional exact artboard name. Omit to extract text from every artboard.")
});

const guidSchema = z.string().min(1).describe("GUID from xd_live_get_document.");
const colorSchema = z.string().regex(/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i).describe("CSS hex color, such as #3366FF.");
const coordinateSchema = z.number().finite().min(-1000000).max(1000000);
const dimensionSchema = z.number().finite().positive().max(1000000);
const liveOperationSchema = z.discriminatedUnion("type", [
  z.object({type:z.literal("set_text_style"),targetGuid:guidSchema,fontFamily:z.string().min(1).max(200).optional(),fontStyle:z.string().min(1).max(200).optional(),fontSize:z.number().finite().positive().max(1000).optional(),lineSpacing:z.number().finite().min(0).max(2000).optional()}).refine(v => v.fontFamily !== undefined || v.fontStyle !== undefined || v.fontSize !== undefined || v.lineSpacing !== undefined, "Set at least one text style property."),
  z.object({type:z.literal("set_corner_radius"),targetGuid:guidSchema,radius:z.number().finite().min(0).max(10000)}),
  z.object({type:z.literal("set_fill_enabled"),targetGuid:guidSchema,enabled:z.boolean()}),
  z.object({type:z.literal("rename_node"),targetGuid:guidSchema,name:z.string().min(1).max(300)}),
  z.object({type:z.literal("group_nodes"),targetGuids:z.array(guidSchema).min(2).max(100),name:z.string().min(1).max(300).optional()}),
  z.object({type:z.literal("duplicate_artboard"),targetGuid:guidSchema}),
  z.object({ type: z.literal("set_fill"), targetGuid: guidSchema, color: colorSchema }),
  z.object({ type: z.literal("set_text"), targetGuid: guidSchema, text: z.string().max(2000) }),
  z.object({ type: z.literal("move_node"), targetGuid: guidSchema, dx: coordinateSchema, dy: coordinateSchema }),
  z.object({ type: z.literal("resize_node"), targetGuid: guidSchema, width: dimensionSchema, height: dimensionSchema }),
  z.object({
    type: z.literal("set_stroke"), targetGuid: guidSchema, color: colorSchema.optional(),
    width: z.number().finite().min(0).max(10000).optional(), enabled: z.boolean().optional()
  }).refine(value => value.color !== undefined || value.width !== undefined || value.enabled !== undefined, "Set at least one of color, width, or enabled."),
  z.object({ type: z.literal("create_rectangle"), parentGuid: guidSchema.optional(), name: z.string().max(300).optional(), x: coordinateSchema, y: coordinateSchema, width: dimensionSchema, height: dimensionSchema, fill: colorSchema.optional(), stroke: colorSchema.optional(), strokeWidth: z.number().finite().min(0).max(10000).optional(), radius:z.number().finite().min(0).max(10000).optional(), fillEnabled:z.boolean().optional() }),
  z.object({ type: z.literal("create_ellipse"), parentGuid: guidSchema.optional(), name: z.string().max(300).optional(), x: coordinateSchema, y: coordinateSchema, width: dimensionSchema, height: dimensionSchema, fill: colorSchema.optional(), stroke: colorSchema.optional(), strokeWidth: z.number().finite().min(0).max(10000).optional() }),
  z.object({ type: z.literal("create_text"), parentGuid: guidSchema.optional(), name: z.string().max(300).optional(), x: coordinateSchema, y: coordinateSchema, text: z.string().max(2000), fontSize: z.number().finite().positive().max(1000), color: colorSchema.optional(), fontFamily:z.string().min(1).max(200).optional(), fontStyle:z.string().min(1).max(200).optional(), lineSpacing:z.number().finite().min(0).max(2000).optional() }),
  z.object({ type: z.literal("delete_node"), targetGuid: guidSchema }),
  z.object({ type: z.literal("resize_artboard"), targetGuid: guidSchema, width: dimensionSchema, height: dimensionSchema }),
  z.object({
    type: z.literal("arrange"), targetGuids: z.array(guidSchema).min(1).max(100),
    action: z.enum(["alignLeft", "alignRight", "alignHorizontalCenter", "alignTop", "alignBottom", "alignVerticalCenter", "distributeHorizontal", "distributeVertical", "bringToFront", "bringForward", "sendToBack", "sendBackward"])
  })
]);

const liveEditSchema = z.object({ operation: liveOperationSchema });
const liveBatchSchema = z.object({
  operations: z.array(liveOperationSchema).min(1).max(100).describe("Operations to preview and apply together as one XD edit batch.")
});

const editStatusSchema = z.object({ id: z.string().uuid().describe("Command id returned by xd_live_queue_edit.") });

server.registerTool(
  "xd_capture_window",
  {
    title: "Capture the visible Adobe XD window",
    description: "Capture the foreground Adobe XD window as a PNG. Windows only. The screenshot shows visible screen pixels within the XD window bounds; overlapping always-on-top windows may appear. Bring XD fully onto the screen and to the foreground before calling.",
    inputSchema: z.object({})
  },
  async () => {
    try {
      const result = await captureXDWindow();
      return { content: [
        { type: "text", text: `Adobe XD window: ${result.width} × ${result.height} pixels. Visible screen pixels may include overlapping windows.` },
        { type: "image", data: result.image.toString("base64"), mimeType: result.mimeType }
      ] };
    } catch (error) {
      return { content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }], isError: true };
    }
  }
);

server.registerTool(
  "xd_live_status",
  {
    title: "Adobe XD live bridge status",
    description: "Check whether the XD plugin panel is connected and which document it has open.",
    inputSchema: z.object({})
  },
  async () => {
    const result = await liveBridge.getStatus();
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: result };
  }
);

server.registerTool(
  "xd_live_get_document",
  {
    title: "Read the open Adobe XD document",
    description: "Read the current open XD document and its layer tree from the XD plugin panel. Open the XD MCP Bridge panel first.",
    inputSchema: z.object({})
  },
  async () => {
    const result = await liveBridge.getStatus();
    if (!result.connected) {
      return { content: [{ type: "text", text: "XD bridge is offline. In Adobe XD, open Plugins > Development > XD MCP Bridge and keep the panel open." }], isError: true };
    }
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: result };
  }
);

server.registerTool(
  "xd_live_queue_edit",
  {
    title: "Queue an Adobe XD edit",
    description: "Queue one supported change for the open XD document: text, fill, stroke, movement, resize, create/delete a layer, artboard size, font style, corner radius, fill toggle, grouping, artboard duplication, or arrange/alignment. The XD MCP Bridge panel previews it; the user must click Apply before the document changes.",
    inputSchema: liveEditSchema
  },
  async ({ operation }) => {
    if (!(await liveBridge.getStatus()).connected) {
      return { content: [{ type: "text", text: "XD bridge is offline. Open Plugins > Development > XD MCP Bridge in Adobe XD first." }], isError: true };
    }
    const result = await liveBridge.enqueue(operation);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: result };
  }
);

server.registerTool(
  "xd_live_queue_batch",
  {
    title: "Queue a batch of Adobe XD edits",
    description: "Queue 1 to 100 layer or artboard operations and preview them together in XD. One Apply click runs the batch in a single XD edit transaction.",
    inputSchema: liveBatchSchema
  },
  async ({ operations }) => {
    if (!(await liveBridge.getStatus()).connected) {
      return { content: [{ type: "text", text: "XD bridge is offline. Open Plugins > Development > XD MCP Bridge in Adobe XD first." }], isError: true };
    }
    const result = await liveBridge.enqueueBatch(operations);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: result };
  }
);

server.registerTool(
  "xd_live_edit_status",
  {
    title: "Check Adobe XD edit status",
    description: "Check whether a queued edit is waiting in the XD panel or was applied.",
    inputSchema: editStatusSchema
  },
  async ({ id }) => {
    const result = await liveBridge.getCommandStatus(id);
    if (!result) return { content: [{ type: "text", text: "Unknown edit id. It may have expired from the recent-command history." }], isError: true };
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: result };
  }
);

server.registerTool(
  "xd_inspect_document",
  {
    title: "Inspect Adobe XD document",
    description: "Read a local Adobe XD file and return its name, artboards, dimensions, element counts, and unique fill/stroke colors. This tool does not modify the file.",
    inputSchema: filePathSchema
  },
  async ({ path }) => {
    try {
      const result = await inspectXDFile(path);
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        structuredContent: result
      };
    } catch (error) {
      return {
        content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
        isError: true
      };
    }
  }
);

server.registerTool(
  "xd_list_layers",
  {
    title: "List Adobe XD layers",
    description: "Read layer names, types, positions, sizes, text, and basic colors from one or all artboards in a local Adobe XD file. Read-only; output is capped to keep responses manageable.",
    inputSchema: layersSchema
  },
  async ({ path, artboardName, maxDepth, maxNodes }) => {
    try {
      const result = await listXDLayerSummaries(path, artboardName, maxDepth, maxNodes);
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        structuredContent: result
      };
    } catch (error) {
      return {
        content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
        isError: true
      };
    }
  }
);

server.registerTool(
  "xd_extract_text",
  {
    title: "Extract Adobe XD text",
    description: "Extract text from text layers in a local Adobe XD file, optionally limited to one artboard. Read-only.",
    inputSchema: textSchema
  },
  async ({ path, artboardName }) => {
    try {
      const result = await extractXDText(path, artboardName);
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        structuredContent: result
      };
    } catch (error) {
      return {
        content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
        isError: true
      };
    }
  }
);

server.registerTool(
  "xd_list_artboards",
  {
    title: "List Adobe XD artboards",
    description: "Return the names, positions, dimensions, and element counts for the artboards in a local Adobe XD file.",
    inputSchema: filePathSchema
  },
  async ({ path }) => {
    try {
      const result = await inspectXDFile(path);
      return {
        content: [{ type: "text", text: JSON.stringify(result.artboards, null, 2) }],
        structuredContent: { documentName: result.name, artboards: result.artboards }
      };
    } catch (error) {
      return {
        content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
        isError: true
      };
    }
  }
);

server.registerTool(
  "xd_extract_colors",
  {
    title: "Extract Adobe XD colors",
    description: "Collect unique fill and stroke colors from a local Adobe XD file and report how often each appears.",
    inputSchema: filePathSchema
  },
  async ({ path }) => {
    try {
      const result = await inspectXDFile(path);
      return {
        content: [{ type: "text", text: JSON.stringify(result.colors, null, 2) }],
        structuredContent: { documentName: result.name, colors: result.colors }
      };
    } catch (error) {
      return {
        content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
        isError: true
      };
    }
  }
);

serveStdio(() => server);

