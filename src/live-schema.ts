import * as z from "zod/v4";

const guidSchema = z.string().min(1).describe("GUID from xd_live_get_document.");
const colorSchema = z.string().regex(/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i).describe("CSS hex color, such as #3366FF.");
const coordinateSchema = z.number().finite().min(-1000000).max(1000000);
const dimensionSchema = z.number().finite().positive().max(1000000);
export const liveOperationSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("set_layer_properties"), targetGuid: guidSchema, visible: z.boolean().optional(),
    opacity: z.number().min(0).max(1).optional(), locked: z.boolean().optional(),
    markedForExport: z.boolean().optional(), fixedWhenScrolling: z.boolean().optional()
  }).refine(v => Object.keys(v).some(k => !["type", "targetGuid"].includes(k) && v[k as keyof typeof v] !== undefined),
    "Set at least one layer property."),
  z.object({
    type: z.literal("create_artboard"), name: z.string().min(1).max(300), x: coordinateSchema, y: coordinateSchema,
    width: dimensionSchema, height: dimensionSchema, fill: colorSchema.optional(), viewportHeight: dimensionSchema.optional()
  }).refine(v => v.viewportHeight === undefined || v.viewportHeight <= v.height, "Viewport height cannot exceed artboard height."),
  z.object({
    type: z.literal("set_viewport_height"), targetGuid: guidSchema,
    viewportHeight: dimensionSchema.nullable().describe("Artboard viewport height, or null to disable scrolling.")
  }),
  z.object({
    type: z.literal("set_selection"), targetGuids: z.array(guidSchema).max(100)
      .describe("Select editable nodes in the current edit context. An empty list clears selection.")
  }),
  z.object({ type: z.literal("set_position"), targetGuid: guidSchema, x: coordinateSchema, y: coordinateSchema }),
  z.object({
    type: z.literal("create_line"), parentGuid: guidSchema.optional(), name: z.string().max(300).optional(),
    startX: coordinateSchema, startY: coordinateSchema, endX: coordinateSchema, endY: coordinateSchema,
    stroke: colorSchema, strokeWidth: z.number().positive().max(10000)
  }).refine(v => v.startX !== v.endX || v.startY !== v.endY, "Line endpoints must differ."),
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
  z.object({ type: z.literal("create_ellipse"), fillEnabled:z.boolean().optional(), parentGuid: guidSchema.optional(), name: z.string().max(300).optional(), x: coordinateSchema, y: coordinateSchema, width: dimensionSchema, height: dimensionSchema, fill: colorSchema.optional(), stroke: colorSchema.optional(), strokeWidth: z.number().finite().min(0).max(10000).optional() }),
  z.object({ type: z.literal("create_text"), parentGuid: guidSchema.optional(), name: z.string().max(300).optional(), x: coordinateSchema, y: coordinateSchema, text: z.string().max(2000), fontSize: z.number().finite().positive().max(1000), color: colorSchema.optional(), fontFamily:z.string().min(1).max(200).optional(), fontStyle:z.string().min(1).max(200).optional(), lineSpacing:z.number().finite().min(0).max(2000).optional() }),
  z.object({ type: z.literal("delete_node"), targetGuid: guidSchema }),
  z.object({ type: z.literal("resize_artboard"), targetGuid: guidSchema, width: dimensionSchema, height: dimensionSchema }),
  z.object({
    type: z.literal("arrange"), targetGuids: z.array(guidSchema).min(1).max(100),
    action: z.enum(["alignLeft", "alignRight", "alignHorizontalCenter", "alignTop", "alignBottom", "alignVerticalCenter", "distributeHorizontal", "distributeVertical", "bringToFront", "bringForward", "sendToBack", "sendBackward"])
  })
]);

export const apiProgramSchema = z.object({
  steps: z.array(z.record(z.string(), z.json())).min(1).max(200),
  returns: z.json().optional(), returnReference: z.boolean().optional()
});

export const batchSchema = z.array(liveOperationSchema).min(1).max(100);

export const commandSchema = z.union([
  liveOperationSchema,
  z.object({type: z.literal("figma_import"), transfer: z.string().min(1).max(850000)}).strict(),
  z.object({ type: z.literal("batch"), operations: batchSchema }),
  z.object({
    type: z.literal("official_api"), program: apiProgramSchema,
    label: z.string().min(1).max(200), context: z.enum(["edit", "panel"])
  })
]);

export const pageSchema = {
  offset: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(500).default(100)
};
const query = z.string().trim().max(200).optional().describe("Literal, case-insensitive match on name, text or GUID.");
export const layerReadSchema = z.object({
  ...pageSchema, limit: pageSchema.limit.default(500), query,
  rootGuid: guidSchema.optional().describe("Limit traversal to this node and its descendants."),
  maxDepth: z.number().int().min(0).max(64).default(32)
});
export const selectionReadSchema = z.object(pageSchema);
export const artboardReadSchema = z.object({ ...pageSchema, query });
export const assetReadSchema = z.object({
  ...pageSchema,
  kind: z.enum(["all", "colors", "characterStyles"]).default("all"),
  query: z.string().trim().max(200).optional().describe("Filter by asset name, hex color or font family.")
});
export const interactionReadSchema = z.object({
  ...pageSchema, sourceGuid: guidSchema.optional(), destinationGuid: guidSchema.optional(),
  artboardGuid: guidSchema.optional().describe("Filter by the triggering node's artboard."),
  action: z.string().min(1).max(100).optional().describe("Native action type such as goToArtboard, overlay or goBack.")
});

// Only fixed, read-only queries reach the automatic channel. Arbitrary SDK calls stay in the Apply queue.
export const readSchema = z.discriminatedUnion("type", [
  layerReadSchema.extend({ type: z.literal("layers") }),
  selectionReadSchema.extend({ type: z.literal("selection") }),
  artboardReadSchema.extend({ type: z.literal("artboards") }),
  assetReadSchema.extend({ type: z.literal("assets") }),
  interactionReadSchema.extend({ type: z.literal("interactions") })
]);

export type XDLiveOperation = z.infer<typeof liveOperationSchema>;
export type XDLiveCommandOperation = z.infer<typeof commandSchema>;
export type XDLiveQuery = z.input<typeof readSchema>;
