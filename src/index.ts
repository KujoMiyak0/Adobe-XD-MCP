import { coreAPIs, buildCoreAPIProgram } from "./core-api.js";
import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import { extractXDText, inspectXDFile, listXDLayerSummaries, listXDInteractions, listXDComponents } from "./xd.js";
import { createXDLiveClient } from "./live-client.js";
import {
  apiProgramSchema, artboardReadSchema, assetReadSchema, batchSchema, interactionReadSchema,
  layerReadSchema, liveOperationSchema, pageSchema, selectionReadSchema,
  type XDLiveCommandOperation, type XDLiveQuery
} from "./live-schema.js";
import { captureXDWindow } from "./capture.js";
import { auditPrototype, auditStyles, findingKinds, styleKinds } from "./audit.js";
import { registerFigma } from "./figma/tools.js";
import { compareDocuments } from "./compare.js";

const server = new McpServer({
  name: "adobe-xd-inspector",
  version: "0.1.1"
});

const liveBridge = createXDLiveClient();
// An unavailable live host must not prevent initialization or offline file inspection.
void liveBridge.start().catch(() => { /* Live tools retry the probe and report the specific error. */ });

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const documentGuard = z.string().min(1).optional().describe("If set, refuse a document switch since the last read. Pass document.guid from xd_live_status.");

function failure(error: unknown) {
  return { content: [{ type: "text" as const, text: error instanceof Error ? error.message : String(error) }], isError: true };
}

async function respond(run: () => Promise<Record<string, unknown>>) {
  try {
    const result = await run();
    return { content: [{ type: "text" as const, text: JSON.stringify(result) }], structuredContent: result };
  } catch (error) { return failure(error); }
}

async function activeDocument(expected?: string) {
  const status = await liveBridge.getStatus(true);
  if (!status.connected) throw new Error("XD panel is offline. In Adobe XD, open XD MCP Bridge and keep it visible.");
  if (expected && expected !== status.document?.guid) throw new Error("XD document changed. Refresh xd_live_status before continuing.");
  return status;
}

function queueEdit(operation: XDLiveCommandOperation, expected?: string) {
  return respond(async () => {
    const status = await activeDocument(expected);
    return liveBridge.enqueue(operation, status.document?.guid);
  });
}

function readLive(query: XDLiveQuery, expected?: string) {
  return respond(async () => {
    const status = await activeDocument(expected);
    if (status.protocol !== 2) {
      if (query.type !== "layers" || query.rootGuid || query.query || query.offset || query.maxDepth !== 32) {
        throw new Error("Update the XD MCP Bridge panel and reload development plugins for live reads.");
      }
      const old = await liveBridge.getStatus();
      if (!old.connected || status.document?.guid !== old.document?.guid) throw new Error("XD document changed. Refresh the document.");
      const layers = (old.layers ?? []).slice(0, query.limit);
      return { ...old, layers, truncated: !!old.truncated || (old.layers?.length ?? 0) > layers.length || layers.length >= 500,
        notice: "Legacy XD panel snapshot. Reload the updated plugin for paging and full document reads." };
    }
    return liveBridge.read(query, status.document?.guid);
  });
}

for (const def of coreAPIs) {
  const target = z.json().describe("Native object descriptor: {$node:guid}, {$handle:id}, or {$ref:name} saved by setup. Optional path addresses nested objects.");
  server.registerTool(def.tool, {
    title: `${def.owner}.${def.member}${def.kind === "constructor" ? " constructor" : ""}`,
    description: `${def.summary} Native signature: ${def.signature}. Official reference: ${def.url}. Queued for XD Apply. Positional args keep the official order; use object references or callback setup steps for native values. Default context: ${def.context}. Native object results return $handle references valid until the plugin reloads; returns can select JSON fields from $ref:result. Runtime version, permissions and edit-context rules still apply.`,
    inputSchema: z.object({
      expectedDocumentGuid: documentGuard,
      target: def.defaultTarget ? target.optional() : target,
      args:z.array(z.json()).max(100).default([]),
      setup:z.array(z.record(z.string(),z.json())).max(199).default([]).describe("Optional native API setup steps, e.g. construct a Color or define a callback, saved as $ref values."),
      returns:z.json().optional().describe("Optional JSON result projection, e.g. {$ref:result,path:[guid]}. Omit to receive a native object handle or scalar."),
      context:z.enum(["edit","panel"]).optional()
    })
  }, async (call) => {
    try {
      return queueEdit(buildCoreAPIProgram(def, call), call.expectedDocumentGuid);
    } catch (error) { return failure(error); }
  });
}

const officialIndex = JSON.parse(readFileSync(new URL("../data/official-api-index.json", import.meta.url), "utf8"));
server.registerTool("xd_official_api_reference", {
  title: "Search official XD and UXP API reference",
  annotations: readOnly,
  description: "Search the bundled Adobe official API index: modules, classes, properties and methods. Returns official URLs and source revision. An index entry is not a runtime support guarantee.",
  inputSchema: z.object({ query: z.string().max(200).default(""), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(50).default(20) })
}, async ({query,offset,limit}) => {
  const name = query.trim().toLowerCase();
  const def = coreAPIs.find(api => api.tool === name);
  const terms = (def ? [def.owner.toLowerCase(), def.member.toLowerCase()] : name.split(/[\s.()]+/)).filter(Boolean);
  const matches = officialIndex.pages.filter((page: unknown) => {
    const search = JSON.stringify(page).toLowerCase();
    return terms.every(term => search.includes(term));
  });
  const pages = matches.slice(offset, offset + limit);
  const result = { source: officialIndex.source, revision: officialIndex.revision, total: matches.length,
    pages, nextOffset: offset + pages.length < matches.length ? offset + pages.length : null,
    ...(def ? { nativeTool: { name: def.tool, signature: def.signature, url: def.url, context: def.context } } : {}) };
  return {content:[{type:"text",text:JSON.stringify(result)}],structuredContent:result};
});
server.registerTool("xd_live_queue_api_program", {
  title: "Queue native Adobe XD and UXP API calls",
  description: "Queue structured native XD/UXP API calls without dynamic code. program.steps supports get, set, call, construct, inspect, callback; saveAs stores an object reference. Values can contain {$ref:name,path:[...]}, {$handle:id,path:[...]}, {$module:name,path:[...]}, {$node:guid}, {$global:selection|root|document|window,path:[...]}. Each step has action,target,path,args,value,saveAs as needed. callback steps have steps and returns; arguments are available as {$ref:arguments,path:[0]}. Top-level calls await promises; callback steps run synchronously and may return the last promise, but cannot await intermediate promises. program.returns selects JSON output. Use official documentation for native signatures. context=edit uses editDocument; panel runs outside a batch. Both require the user Apply click. Native permissions/version/context restrictions remain; lifecycle entrypoints require manifest/startup changes. No arbitrary script strings are executed.",
  inputSchema: z.object({
    program: apiProgramSchema, label: z.string().min(1).max(100), context: z.enum(["edit", "panel"]).default("edit"),
    expectedDocumentGuid: documentGuard
  })
}, async ({ program, label, context, expectedDocumentGuid }) =>
  queueEdit({ type: "official_api", program, label, context }, expectedDocumentGuid));

const filePathSchema = z.object({
  path: z.string().min(1).describe("Absolute path to an Adobe XD .xd file inside an allowed folder.")
});

const savedFilter = {
  artboardName: z.string().min(1).optional().describe("Exact artboard name. For duplicate names, use artboardId."),
  artboardId: z.string().min(1).optional().describe("Artboard id from xd_list_artboards."),
  query: z.string().max(200).optional().describe("Case-insensitive substring of layer name, id or text."),
  offset: pageSchema.offset
};
const layersSchema = filePathSchema.extend({
  ...savedFilter,
  maxDepth: z.number().int().min(0).max(64).default(8).describe("Maximum nesting depth. The artboard itself is depth 0."),
  maxNodes: z.number().int().min(1).max(5000).default(1000).describe("Page size. Continue from nextOffset.")
});
const textSchema = filePathSchema.extend({ ...savedFilter, limit: pageSchema.limit });
const liveEditSchema = z.object({ operation: liveOperationSchema, expectedDocumentGuid: documentGuard });
const liveBatchSchema = z.object({
  operations: batchSchema.describe("1–100 operations to preview and apply as one edit."),
  expectedDocumentGuid: documentGuard
});

const editStatusSchema = z.object({ id: z.string().uuid().describe("Command id returned by xd_live_queue_edit.") });

server.registerTool(
  "xd_capture_window",
  {
    title: "Capture the visible Adobe XD window",
    annotations: { ...readOnly, idempotentHint: false },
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

server.registerTool("xd_live_status", {
  title: "Adobe XD live bridge status", annotations: readOnly,
  description: "Check the bridge, panel protocol, active document GUID and pending edit count. For layers use xd_live_get_document.",
  inputSchema: z.object({})
}, async () => respond(async () => {
  const { layers, ...status } = await liveBridge.getStatus(true);
  return { ...status, supportsLiveQueries: status.protocol === 2 };
}));

server.registerTool("xd_live_get_document", {
  title: "Read the open Adobe XD document", annotations: readOnly,
  description: "Page through live layers in tree order. Filter by name/text/GUID, or scope to rootGuid. Use nextOffset for more and depthLimited to detect a depth cap. Text previews are capped at 200 characters.",
  inputSchema: layerReadSchema.extend({ expectedDocumentGuid: documentGuard })
}, async ({ expectedDocumentGuid, ...query }) => readLive({ type: "layers", ...query }, expectedDocumentGuid));

server.registerTool("xd_live_get_selection", {
  title: "Inspect the XD selection and edit context", annotations: readOnly,
  description: "Read selected layers, bounds and style, insertion parent, edit context and focused artboard. Does not change selection.",
  inputSchema: selectionReadSchema.extend({ expectedDocumentGuid: documentGuard })
}, async ({ expectedDocumentGuid, ...query }) => readLive({ type: "selection", ...query }, expectedDocumentGuid));

server.registerTool("xd_live_list_artboards", {
  title: "List open XD artboards", annotations: readOnly,
  description: "Page through live artboard names, GUIDs, bounds and viewport heights without walking their descendants.",
  inputSchema: artboardReadSchema.extend({ expectedDocumentGuid: documentGuard })
}, async ({ expectedDocumentGuid, ...query }) => readLive({ type: "artboards", ...query }, expectedDocumentGuid));

server.registerTool("xd_live_list_assets", {
  title: "Read XD document assets", annotations: readOnly,
  description: "Search the current XD Assets panel for named colors, gradient stops and character styles, including font family, size and spacing. Does not alter the library.",
  inputSchema: assetReadSchema.extend({ expectedDocumentGuid: documentGuard })
}, async ({ expectedDocumentGuid, ...query }) => readLive({ type: "assets", ...query }, expectedDocumentGuid));

server.registerTool("xd_live_list_interactions", {
  title: "Inspect live XD prototype interactions and flows", annotations: readOnly,
  description: "Read XD interactions.allInteractions and flow start artboards. Filter by source, source artboard, destination or action. The native interactions API is read-only and may omit unsupported actions.",
  inputSchema: interactionReadSchema.extend({ expectedDocumentGuid: documentGuard })
}, async ({ expectedDocumentGuid, ...query }) => readLive({ type: "interactions", ...query }, expectedDocumentGuid));

server.registerTool("xd_live_queue_edit", {
  title: "Queue an Adobe XD edit",
  description: "Queue a change for review in the XD panel. Supports selection, layer properties, text, fill, stroke, corners, positioning, artboard creation and viewport, lines, shapes, groups and layout. Apply is required. Creation returns GUIDs via xd_live_edit_status.",
  inputSchema: liveEditSchema
}, async ({ operation, expectedDocumentGuid }) => queueEdit(operation, expectedDocumentGuid));

server.registerTool("xd_live_queue_batch", {
  title: "Queue a batch of Adobe XD edits",
  description: "Preview 1–100 operations together in XD. One Apply click starts an edit transaction. Check the final status before submitting more edits.",
  inputSchema: liveBatchSchema
}, async ({ operations, expectedDocumentGuid }) => queueEdit({ type: "batch", operations }, expectedDocumentGuid));

server.registerTool("xd_live_edit_status", {
  title: "Check Adobe XD edit status", annotations: readOnly,
  description: "Check for queued, delivered, completed, failed or dismissed edits. A completed edit is not a confirmation that the file was saved.",
  inputSchema: editStatusSchema
}, async ({ id }) => respond(async () => {
  const result = await liveBridge.getCommandStatus(id);
  if (!result) throw new Error("Unknown edit id. History may have expired or the shared bridge may have restarted.");
  return result;
}));

server.registerTool("xd_audit_prototype", {
  title: "Audit saved XD navigation and trace routes", annotations: readOnly,
  description: "Review dead ends, self-loops, missing link references, missing incoming navigation and artboards unreachable from specified starts. Without start IDs or saved flow metadata, reachability remains unknown. Pass a target to get a shortest static route.",
  inputSchema: filePathSchema.extend({
    ...pageSchema,
    entryArtboardIds: z.array(z.string().min(1)).min(1).max(1000).optional().describe("One or more flow starts from xd_list_artboards. Overrides saved starts."),
    targetArtboardId: z.string().min(1).optional().describe("Optional route target. Requires one or more known entry IDs."),
    kind: z.enum(findingKinds).optional().describe("Filter findings. Summary counts remain document-wide.")
  })
}, async ({ path, ...options }) => respond(() => auditPrototype(path, options)));

server.registerTool("xd_compare_documents", {
  title: "Compare saved XD versions", annotations: readOnly,
  description: "Compare two allowed XD files by stable IDs. Count added, removed and changed artboards, layers, text and interactions. Results are paged. Text changes are also layer changes. This does not render or modify files.",
  inputSchema: z.object({
    beforePath: z.string().min(1).describe("Absolute path of the earlier .xd file."),
    afterPath: z.string().min(1).describe("Absolute path of the later .xd file."),
    artboardId: z.string().min(1).optional().describe("Match items belonging to this board in either version."),
    category: z.enum(["artboard", "layer", "text", "interaction"]).optional(),
    change: z.enum(["added", "removed", "modified"]).optional(),
    includeValues: z.boolean().default(true).describe("Return fields before and after the change, with long strings previewed up to 240 characters."),
    offset: pageSchema.offset, limit: z.number().int().min(1).max(250).default(50)
  })
}, async ({ beforePath, afterPath, ...options }) => respond(() => compareDocuments(beforePath, afterPath, options)));

server.registerTool("xd_audit_styles", {
  title: "Audit saved XD typography and colors", annotations: readOnly,
  description: "Inventory font families, font sizes and solid RGB paints. Rare values are hints. Only caller-supplied allowlists flag violations. Returns layer and artboard examples for each value.",
  inputSchema: filePathSchema.extend({
    ...pageSchema, artboardId: savedFilter.artboardId, kind: z.enum(styleKinds).optional(),
    filter: z.enum(["all", "rare", "violations"]).default("all"),
    allowedFontFamilies: z.array(z.string().trim().min(1).max(200)).min(1).max(500).optional(),
    allowedFontSizes: z.array(z.number().positive()).min(1).max(500).optional(),
    allowedColors: z.array(z.string().regex(/^#(?:[\da-f]{3}|[\da-f]{6})$/i)).min(1).max(1000).optional(),
    rareMaxOccurrences: z.number().int().min(0).max(1000000).default(1).describe("Frequency threshold for review. Set 0 to disable rare-value flags.")
  })
}, async ({ path, ...options }) => respond(() => auditStyles(path, options)));

server.registerTool("xd_list_components", {
  title: "Inspect saved XD component definitions and usage", annotations: readOnly,
  description: "List saved components, their states, master and instance counts and how many artboards use each component. Counts include explicit artboard placements only.",
  inputSchema: filePathSchema.extend({
    ...pageSchema, artboardId: savedFilter.artboardId,
    query: z.string().max(200).optional().describe("Substring of component name or symbolId.")
  })
}, async ({ path, ...filter }) => respond(() => listXDComponents(path, filter)));

server.registerTool("xd_list_interactions", {
  title: "Inspect a saved XD prototype and find unresolved references", annotations: readOnly,
  description: "Read saved prototype links with source and destination names, component states and back actions. Filter by source artboard id, destination, action or unresolved references. Unresolved means absent from this parser's index, not proof of a broken prototype.",
  inputSchema: filePathSchema.extend({
    ...pageSchema,
    artboardId: z.string().min(1).optional().describe("Source artboard id. Component definitions are listed separately when unfiltered."),
    sourceId: z.string().min(1).optional(),
    destinationId: z.string().min(1).optional(),
    action: z.string().min(1).optional().describe("Saved action such as artboard-transition, overlay-transition or state-transition."),
    issuesOnly: z.boolean().default(false)
  })
}, async ({ path, ...filter }) => respond(() => listXDInteractions(path, filter)));

server.registerTool("xd_inspect_document", {
  title: "Inspect Adobe XD document", annotations: readOnly,
  description: "Read artboards, dimensions, element counts and unique fill/stroke colors from a saved XD file.",
  inputSchema: filePathSchema
}, async ({ path }) => respond(() => inspectXDFile(path)));

server.registerTool("xd_list_layers", {
  title: "List Adobe XD layers", annotations: readOnly,
  description: "Search and page through saved layers, including nested groups. Returns parent and artboard identifiers, depth, geometry, text and paint where available.",
  inputSchema: layersSchema
}, async ({ path, artboardName, maxDepth, maxNodes, ...options }) =>
  respond(() => listXDLayerSummaries(path, artboardName, maxDepth, maxNodes, options)));

server.registerTool("xd_extract_text", {
  title: "Extract Adobe XD text", annotations: readOnly,
  description: "Find text layers at any nesting depth in a saved XD file. textCount includes all matches. Continue at nextOffset.",
  inputSchema: textSchema
}, async ({ path, artboardName, ...options }) => respond(() => extractXDText(path, artboardName, options)));

server.registerTool(
  "xd_list_artboards",
  {
    title: "List Adobe XD artboards",
    annotations: readOnly,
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
    annotations: readOnly,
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

registerFigma(server, liveBridge);
serveStdio(() => server);
