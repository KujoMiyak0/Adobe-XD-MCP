import * as z from "zod/v4";
import { editable } from "./sync.js";

export const id = z
  .string()
  .min(1)
  .max(1024)
  .refine((v) => !["__proto__", "constructor", "prototype"].includes(v), "Unsafe identifier.");
export const file = z
  .string()
  .trim()
  .min(1)
  .max(4096)
  .describe("Existing absolute .xd or Figma .json path inside XD_MCP_ALLOWED_ROOTS.");
export const out = z
  .string()
  .trim()
  .min(1)
  .max(4096)
  .describe("New absolute output path in an existing allowed folder. Never overwrites.");
export const ref = z
  .string()
  .trim()
  .min(3)
  .max(2048)
  .describe("Figma file key or https://www.figma.com/design/... link, never a token.");
export const page = {
  offset: z.number().int().nonnegative().default(0),
  limit: z.number().int().min(1).max(250).default(40),
};
const list = z.array(id).max(5000);
const number = z.number().finite().min(-1e6).max(1e6);
const positive = z.number().finite().positive().max(1e5);
const color = z.string().regex(/^#[0-9a-f]{6}([0-9a-f]{2})?$/i);
const point = z.strictObject({ x: number, y: number });
const flag = z.boolean().optional();
export const mapping = z
  .record(id, id)
  .describe("Explicit source layer ID to target layer ID. Confirm name-only candidates before use.");
export const scope = z.strictObject({
  ids: list.optional(),
  boards: list.optional().describe("Exact artboard IDs or unique names."),
  paths: list.optional(),
  pages: list.optional(),
  sections: list.optional(),
  follow: z.number().int().min(0).max(50).optional().describe("Follow up to this many prototype hops. Default 0."),
  exclude: list.optional(),
  excludeHidden: flag,
  excludeAssets: list.optional(),
  includeComments: flag,
  allStates: flag,
  entries: list.optional().describe("Explicit start artboard IDs for this selection."),
});
const template = z.strictObject({
  strategy: z.enum(["editable", "visual", "reuse"]).optional(),
  pages: z.enum(["single", "prefix", "flow", "section"]).optional(),
  splitBy: id.optional(),
  placement: z.enum(["new-page", "selection"]).optional(),
  offset: point.optional(),
  fontMap: mapping.optional(),
  fallbackFont: id.optional(),
  chineseFont: id.optional(),
  styles: flag,
  layouts: z
    .record(
      id,
      z.strictObject({
        axis: z.enum(["HORIZONTAL", "VERTICAL"]),
        gap: number,
        pad: z.tuple([number, number, number, number]),
        distribute: flag,
        hug: flag,
        wrap: flag,
        excluded: list.optional(),
      })
    )
    .optional(),
  keepAbsolute: list.optional(),
  constraints: z.record(id, z.tuple([id, id])).optional(),
  compareLayout: flag,
  stressWidths: z.array(positive).max(12).optional(),
  stressText: z.string().max(10000).optional(),
  stressScale: z.number().min(0.25).max(5).optional(),
  components: flag,
  library: mapping.optional().describe("Approved XD symbol / layer IDs to published Figma component keys."),
  sets: z.record(id, list).optional(),
  props: z.record(id, z.strictObject({ name: id, kind: z.enum(["TEXT", "BOOLEAN", "INSTANCE_SWAP"]) })).optional(),
  themes: z
    .array(z.strictObject({ name: id, light: color, dark: color, ids: list }))
    .max(500)
    .optional(),
  darkBoards: list.optional(),
  numericVariables: flag,
  interactions: flag,
  stateLinks: flag,
  conditional: flag,
  branch: z
    .array(z.strictObject({ source: id, variable: id, yes: id, no: id }))
    .max(100)
    .optional(),
  exports: z
    .record(
      id,
      z
        .array(
          z.strictObject({
            format: z.enum(["SVG", "PNG", "JPG", "PDF"]),
            scale: z.number().min(0.01).max(32),
            suffix: z.string().max(80).optional(),
          })
        )
        .max(20)
    )
    .optional(),
  overview: flag,
  review: flag,
});
export const pack = z.strictObject({
  path: file,
  output: out,
  resumeReceipt: file
    .optional()
    .describe("Partial Figma receipt. Retry only remaining boards after checking all completed roots."),
  scope: scope.optional(),
  target: file.optional(),
  settings: template.optional(),
  autoLayout: flag,
  layoutIds: list.optional(),
  autoConstraints: flag,
  autoThemes: flag,
  fallbacks: z.record(id, file).optional().describe("Layer IDs to locally rendered PNG or JPEG alternatives."),
  previews: z.record(id, file).optional().describe("Artboard IDs to local image files for the review sheet."),
});
export const compareArgs = {
  source: file,
  target: file,
  mapping: mapping.optional(),
  tolerance: z.number().min(0).max(100).optional(),
};
const rules = z.record(id, z.enum(["source", "target", "review", "copy"]));
export const syncArgs = {
  ...compareArgs,
  base: file.describe("Previous confirmed source snapshot."),
  targetBase: file.optional().describe("Previous target snapshot. Strongly recommended across apps."),
  fields: z.array(z.enum(editable)).optional(),
  ids: list.optional(),
  ownership: rules.optional().describe("Property -> source, target, review or copy."),
  choices: rules.optional().describe("sourceId.field -> source, target, review or copy."),
  allowCopy: flag,
  completed: list.optional(),
};
export const back = z.strictObject({
  path: file,
  output: out.optional(),
  target: file.optional(),
  baseline: file.optional(),
  mode: z.enum(["boards", "variants", "text", "properties", "theme", "images", "notes"]).default("boards"),
  scope: scope.optional(),
  fields: z.array(z.enum(editable)).optional(),
  theme: id.optional(),
  mapping: mapping.optional(),
  instances: mapping.optional(),
  x: number.optional(),
  y: number.optional(),
  includeHidden: flag,
  manualFallbacks: mapping.optional(),
  section: z.enum(["summary", "boards", "changes", "created", "losses", "manual", "errors"]).default("summary"),
  ...page,
});
export const remoteArgs = {
  ref,
  ids: z.array(id).max(150).optional(),
  version: id.optional(),
  depth: z.number().int().min(1).max(100).optional(),
  images: flag,
  includeVariables: flag,
  includeComments: flag,
};
export const hash = z.string().regex(/^[a-f0-9]{64}$/);
