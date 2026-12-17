import type { McpServer } from "@modelcontextprotocol/server";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import type { createXDLiveClient } from "../live-client.js";
import { object } from "../xd.js";
import { compactAssets, approvedCopy, buildPackage, updatePackage } from "./package.js";
import { handoff, inspect, select } from "./scope.js";
import {
  cropRisks,
  components,
  fonts,
  layouts,
  resolveVariables,
  responsive,
  themes,
  typography,
} from "./design.js";
import { prototype } from "./prototype.js";
import { snapshot } from "./from-figma.js";
import { compare, review, roundTrip, nameHistory, attributeRegion } from "./quality.js";
import { coded, equalValue, indexDoc, type Snapshot } from "./model.js";
import { paginate, readJSON, saveJSON } from "./files.js";
import { deliver, visual } from "./report.js";
import { buildReturn, verifyTransfer, type Transfer } from "./return.js";
import { sync } from "./sync.js";
import { figmaRef, inbox, restClient } from "./rest.js";
import {
  back,
  compareArgs,
  file,
  hash,
  id,
  mapping,
  out,
  pack,
  page,
  ref,
  remoteArgs,
  scope,
  syncArgs,
} from "./schemas.js";

export const catalog = JSON.parse(
  readFileSync(new URL("../../data/figma-features.json", import.meta.url), "utf8")
) as { id: string; title: string; tool: string; topic: string; usage: string; experimental?: boolean; priority?: boolean }[];
type Page = { offset: number; limit: number };
type Result = Record<string, unknown>;
type Access = "read" | "write" | "remote" | "download" | "publish" | "queue";
function sliced(values: readonly unknown[], p: Page, extra: Result = {}) {
  const entries = paginate(values as unknown[], p.offset, p.limit);
  let size = 0;
  const rows: unknown[] = [];
  for (const obj of entries.items) {
    const n = JSON.stringify(obj).length;
    if (n > 27000 && rows.length === 0) {
      rows.push({ truncated: true, length: n, preview: JSON.stringify(obj).slice(0, 1600) });
      break;
    }
    if (size + n > 34000) break;
    rows.push(obj);
    size += n;
  }
  return {
    ...extra,
    total: entries.total,
    offset: p.offset,
    returned: rows.length,
    items: rows,
    next: p.offset + rows.length < entries.total ? p.offset + rows.length : null,
  };
}
function subset(d: Snapshot, s?: z.infer<typeof scope>) {
  return s ? select(d, s).view : d;
}
async function makePlan(options: z.infer<ReturnType<typeof planInput>>) {
  const { source, target, base, targetBase, ...rules } = options;
  const src = await snapshot(source, true),
    dst = await snapshot(target, true);
  const plan = sync(src, dst, await snapshot(base), rules, targetBase ? await snapshot(targetBase) : undefined);
  return { src, dst, plan };
}
function planInput() {
  return z.strictObject(syncArgs);
}
export function registerFigma(server: McpServer, live: ReturnType<typeof createXDLiveClient>) {
  function add<S extends z.ZodRawShape>(
    name: string,
    description: string,
    access: Access,
    inputSchema: z.ZodObject<S>,
    run: (args: z.output<z.ZodObject<S>>) => Promise<Result>
  ) {
    const remote = ["remote", "download", "publish"].includes(access),
      onlyRead = access === "read" || access === "remote";
    server.registerTool(
      "xd_figma_" + name,
      {
        title: "XD ↔ Figma · " + name.replace(/_/g, " "),
        description,
        inputSchema,
        annotations: {
          readOnlyHint: onlyRead,
          destructiveHint: false,
          idempotentHint: onlyRead,
          openWorldHint: remote,
        },
      },
      async (args) => {
        try {
          const result = await run(args as z.output<z.ZodObject<S>>);
          const json = JSON.stringify(result);
          if (json.length > 100000)
            throw Error("Response too large. Select fewer layers or export the complete report.");
          return { content: [{ type: "text" as const, text: json }], structuredContent: result };
        } catch (e) {
          return { content: [{ type: "text" as const, text: coded(e).slice(0, 1800) }], isError: true };
        }
      }
    );
  }
  add(
    "features",
    "Find XD/Figma workflows by A01–J14 ID or Chinese keyword. Topic is a label, not executable code. Use tools/list for input fields.",
    "read",
    z.strictObject({
      query: z.string().max(120).optional(),
      priority: z.boolean().optional(),
      experimental: z.boolean().optional(),
      ...page,
    }),
    async (p) => {
      const q = p.query?.trim().toLowerCase() ?? "";
      const list = catalog.filter(
        (r) =>
          [r.id, r.title, r.tool, r.topic, r.usage].join(" ").toLowerCase().includes(q) &&
          (p.priority === undefined || !!r.priority === p.priority) &&
          (p.experimental === undefined || !!r.experimental === p.experimental)
      );
      return sliced(list, p, {
        catalogSize: catalog.length,
        onlineCredentialsConfigured: !!(
          process.env.FIGMA_TOKEN ||
          process.env.FIGMA_ACCESS_TOKEN ||
          process.env.FIGMA_OAUTH_TOKEN
        ),
        figmaPlugin: "figma-plugin/manifest.json",
        limits: [
          "Figma canvas writes require the Figma import plugin.",
          "XD writes require panel Apply. Prototype reactions in XD are read-only.",
        ],
      });
    }
  );
  add(
    "inspect",
    "Offline preflight of .xd, Figma REST JSON, bridge snapshot or import package. Select exact roots, dependencies, pilot pair, privacy and batch estimates.",
    "read",
    z.strictObject({
      path: file,
      scope: scope.optional(),
      section: z
        .enum([
          "summary",
          "boards",
          "pages",
          "layers",
          "dependencies",
          "risks",
          "privacy",
          "images",
          "warnings",
          "batches",
          "handoff",
        ])
        .default("summary"),
      batchNodes: z.number().int().min(10).max(200000).default(1800),
      batchBytes: z.number().int().min(1024).max(200000000).optional(),
      ...page,
    }),
    async (p) => {
      const doc = await snapshot(p.path),
        sel = p.scope ? select(doc, p.scope) : null,
        d = sel?.view ?? doc;
      if (p.section === "pages") return sliced(d.pages ?? [], p, { name: d.name, version: d.version });
      if (p.section === "layers") return sliced(d.nodes, p);
      if (p.section === "dependencies")
        return sliced(
          d.wires.filter((w) => w.reason),
          p,
          { added: sel?.added ?? [], omitted: sel?.omitted ?? 0 }
        );
      if (p.section === "handoff") {
        const { review, ...meta } = handoff(d);
        return sliced(review, p, meta);
      }
      const r = inspect(d, p.batchNodes, p.batchBytes);
      if (p.section === "summary") return r.summary;
      const sections = {
        boards: r.entries,
        risks: r.risks,
        privacy: r.risks.filter((v) => ["hidden", "possible-private-text", "uncropped-original"].includes(v.kind)),
        images: r.images,
        warnings: r.warnings,
        batches: r.batches,
      };
      return sliced(sections[p.section], p, { summary: r.summary });
    }
  );
  add(
    "design",
    "Inspect local layout patterns, repeated groups, libraries, components, fonts, theme pairs, color exceptions, variables and unresolved bindings. No writes.",
    "read",
    z.strictObject({
      path: file,
      target: file.optional(),
      fontList: file.optional(),
      scope: scope.optional(),
      mode: id.optional(),
      keepAbsolute: z.array(id).optional(),
      section: z.enum([
        "layout",
        "constraints",
        "responsive",
        "bounds",
        "fonts",
        "typography",
        "instances",
        "library",
        "repeat",
        "pairs",
        "tokens",
        "exceptions",
        "ambiguous",
        "bindings",
        "variables",
      ]),
      ...page,
    }),
    async (p) => {
      const d = subset(await snapshot(p.path), p.scope),
        s = p.section;
      if (s === "layout" || s === "constraints") {
        const a = layouts(d, p.keepAbsolute);
        return s === "constraints"
          ? sliced(Object.entries(a.constraints), p)
          : sliced(
              a.evidence.map((e) => ({ ...e, plan: a.suggested[e.id] })),
              p,
              { suggestions: Object.keys(a.suggested).length }
            );
      }
      if (s === "bounds") return sliced(cropRisks(d), p);
      if (s === "responsive") return sliced(responsive(d), p);
      if (s === "fonts") {
        const list = p.fontList
          ? object(await readJSON(p.fontList))?.fonts
          : p.target
            ? (await snapshot(p.target)).fonts
            : d.fonts;
        if (list !== undefined && (!Array.isArray(list) || list.some((f) => typeof f !== "string")))
          throw Error("Expected a plugin font list.");
        return sliced(
          fonts(d, list as string[] | undefined).map((f) => ({ ...f, ids: f.ids.slice(0, 15) })),
          p
        );
      }
      if (s === "typography") {
        const a = typography(d);
        return sliced(a.rows, p, { scale: a.scale });
      }
      if (s === "instances" || s === "library" || s === "repeat") {
        const a = components(d, p.target ? await snapshot(p.target) : undefined);
        return sliced(s === "library" ? a.definitions : s === "repeat" ? a.repeat : a.instances, p);
      }
      if (s === "bindings" || s === "variables") return sliced(resolveVariables(d, p.mode)[s], p);
      const t = themes(d);
      return sliced(t[s], p, {
        pairs: t.pairs.length,
        directTextDifferences: t.pairs.filter((q) => !q.directTextEqual).length,
        expandedTextDifferences: t.pairs.filter((q) => !q.textEqual).length,
        exceptions: t.exceptions.length,
      });
    }
  );
  add(
    "prototype",
    "List XD or Figma transitions, incompatible gestures, manual XD wiring and entry-based test steps. Static graph, not a player test.",
    "read",
    z.strictObject({
      path: file,
      scope: scope.optional(),
      marks: z
        .record(id, z.enum(["passed", "failed", "untested"]))
        .optional()
        .describe("Optional manual results by wire ID. Does not mark a simulated player as tested."),
      section: z.enum(["wires", "skipped", "tests", "unreached"]).default("wires"),
      ...page,
    }),
    async (p) => {
      const doc = subset(await snapshot(p.path), p.scope);
      const graph = prototype(doc, doc.starts, p.marks);
      return sliced(p.section === "wires" ? graph.decisions : graph[p.section], p, {
        entries: graph.entries,
        reached: graph.reachable.length,
        playerTested: false,
      });
    }
  );
  add(
    "snapshot",
    "Save a normalized local snapshot for baselines or comparison. Specify whether to include original images. Creates a new .json only.",
    "write",
    z.strictObject({ path: file, output: out, scope: scope.optional(), images: z.boolean().default(false) }),
    async (p) => {
      const d = subset(await snapshot(p.path, p.images), p.scope);
      if (!p.images) for (const image of Object.values(d.assets)) delete image.data;
      return { summary: inspect(d).summary, output: await saveJSON(p.output, d) };
    }
  );
  add(
    "package",
    "Build a portable .json for the offline Figma plugin. Includes selected original image bytes. Preview privacy first. Nothing is sent to Figma.",
    "write",
    pack,
    async (p) => {
      const result = await buildPackage(
        await snapshot(p.path, true),
        p.scope,
        p,
        p.target ? await snapshot(p.target) : undefined,
        p.resumeReceipt ? await readJSON(p.resumeReceipt) : undefined
      );
      return { ...result.summary, output: await saveJSON(p.output, result.package) };
    }
  );
  add(
    "fetch",
    "Authorized network read from api.figma.com. Save a normalized .json of named frames or file. Optional version, linked images, comments and variables. No canvas writes.",
    "download",
    z.strictObject({ ...remoteArgs, output: out }),
    async (p) => {
      const doc = await restClient().snapshot(p);
      compactAssets(doc);
      return {
        summary: inspect(doc).summary,
        warnings: doc.warnings.slice(0, 30),
        output: await saveJSON(p.output, doc),
      };
    }
  );
  add(
    "render",
    "Authorized Figma network read. Save the specified frame as a PNG for xd_figma_visual.",
    "download",
    z.strictObject({
      ref,
      output: out,
      nodeId: id.optional(),
      scale: z.number().min(0.01).max(4).default(1),
      version: id.optional(),
    }),
    async (p) => restClient().render(p.ref, p.output, p.scale, p.nodeId, p.version)
  );
  add(
    "versions",
    "Read Figma version history using the configured API credential. Pass chosen version IDs to xd_figma_fetch, then compare locally.",
    "remote",
    z.strictObject({ ref, limit: z.number().int().min(1).max(100).default(50), before: id.optional() }),
    async (p) => restClient().versions(p.ref, p.limit, p.before)
  );
  add(
    "comment",
    "Preview a Figma comment without sending. Only after explicit user approval repeat with the returned confirmation digest. Checks for an existing identical anchored comment.",
    "publish",
    z.strictObject({ ref, nodeId: id, message: z.string().min(1).max(4000), confirmation: hash.optional() }),
    async (p) => restClient().post(p.ref, p.nodeId, p.message, p.confirmation)
  );
  add(
    "reviews",
    "Map local Figma comments to XD, identify unresolved, conflicting, reopened and unlocated review tasks. Use fetch with includeComments first.",
    "read",
    z.strictObject({
      path: file,
      target: file.optional(),
      previous: file.optional(),
      mapping: mapping.optional(),
      section: z.enum(["comments", "tasks", "tracking", "conflicts"]).default("comments"),
      ...page,
    }),
    async (p) => {
      const r = review(
        await snapshot(p.path),
        p.target ? await snapshot(p.target) : undefined,
        p.previous ? (await snapshot(p.previous)).comments : [],
        p.mapping
      );
      return sliced(
        p.section === "tasks"
          ? r.comments.filter((c) => c.state !== "resolved")
          : p.section === "conflicts"
            ? r.needsReview
            : r.comments,
        p,
        { summary: r.summary, unseen: r.unseen, identity: r.snapshot }
      );
    }
  );
  add(
    "events",
    "Read a locally supplied Figma webhook delivery JSON or array. Deduplicate to review tasks. No listeners, polling or automatic edits.",
    "read",
    z.strictObject({ path: file }),
    async (p) => inbox(await readJSON(p.path))
  );

  add(
    "compare",
    "Compare two local snapshots or XD documents. Use a saved XD file and returned XD copy for round-trip checks. Raw differences include estimates and manual review items.",
    "read",
    z.strictObject({
      ...compareArgs,
      via: file.optional().describe("Optional intermediate Figma snapshot for a three-stage round trip."),
      viaMapping: mapping.optional(),
      history: z.array(file).max(8).optional(),
      section: z
        .enum([
          "summary",
          "issues",
          "history",
          "arranged",
          "unmeasured",
          "missing",
          "extra",
          "candidates",
          "editable",
          "mapping",
          "text",
          "geometry",
          "font",
          "style",
          "exports",
          "themes",
          "flow",
          "causes",
          "roundtrip",
        ])
        .default("summary"),
      ...page,
    }),
    async (p) => {
      const a = await snapshot(p.source),
        b = await snapshot(p.target);
      if (p.section === "history") {
        const versions = [];
        for (const path of p.history ?? []) versions.push(await snapshot(path));
        return sliced(nameHistory(a, [...versions, b], p.mapping), p, { source: a.id, file: b.id });
      }
      if (p.section === "roundtrip" && p.via) {
        const r = roundTrip(a, await snapshot(p.via), b, p.mapping, p.viaMapping, p.tolerance);
        return sliced(r.issues, p, { summary: r.summary });
      }
      const r = compare(a, b, p.mapping, p.tolerance),
        s = p.section;
      if (s === "summary") return r.summary;
      if (s === "editable") return { editable: r.summary.editable };
      if (s === "flow") {
        const groups = Object.entries(r.flow).filter(([, v]) => Array.isArray(v));
        return sliced(
          groups.flatMap(([type, values]) => (values as unknown[]).map((value) => ({ type, value }))),
          p,
          { playerTested: false }
        );
      }
      if (s === "exports")
        return sliced(
          r.issues.filter((i) => i.type === "export"),
          p,
          { collisions: r.exportCollisions.slice(0, 25) }
        );
      if (s === "themes") return sliced(r.bindingProblems, p);
      if (
        s === "mapping" ||
        s === "unmeasured" ||
        s === "arranged" ||
        s === "missing" ||
        s === "extra" ||
        s === "candidates"
      )
        return sliced(r[s], p);
      return sliced(
        ["issues", "causes", "roundtrip"].includes(s) ? r.issues : r.issues.filter((i) => i.type === s),
        p,
        { summary: r.summary }
      );
    }
  );
  add(
    "sync",
    "Dry-run three-way sync. Compare with a confirmed base, detect both-side edits, preserve target-only changes, quarantine deletes and plan rollback. Never writes.",
    "read",
    z.strictObject({
      ...syncArgs,
      section: z
        .enum([
          "changes",
          "conflicts",
          "retained",
          "removed",
          "candidates",
          "fresh",
          "affected",
          "risks",
          "inverse",
          "copies",
          "replay",
          "unmatched",
          "identity",
        ])
        .default("changes"),
      ...page,
    }),
    async (p) => {
      const { plan: r } = await makePlan(p);
      const meta = {
        batch: r.batch,
        source: r.source,
        target: r.target,
        blocked: r.blocked,
        reasons: r.issues,
        changes: r.changes.length,
        conflicts: r.conflicts.length,
        skipped: r.retained.length,
        absent: r.removed.length,
        newLayers: r.fresh.length,
        unmatched: r.unmatched.length,
        replay: r.replay.length,
        risks: r.risks.length,
        irreversible: r.irreversible,
        instances: r.dependentInstances.length,
      };
      return p.section === "identity" ? meta : sliced(r[p.section], p, meta);
    }
  );
  add(
    "patch",
    "Export only a reviewed sync batch to a local Figma update JSON, conditional inverse, or copy package. Run xd_figma_sync first. No canvas edits.",
    "write",
    z.strictObject({
      ...syncArgs,
      batch: hash,
      mode: z.enum(["update", "inverse", "copy"]).default("update"),
      output: out,
    }),
    async (p) => {
      const { plan, src, dst } = await makePlan(p);
      if (p.batch !== plan.batch) throw Error("The batch changed. Re-run xd_figma_sync.");
      if (plan.blocked) throw Error("The source and target must be confirmed before exporting a patch.");
      const ids = approvedCopy(src, plan);
      if (p.mode === "copy" && !ids.length) throw Error("No copy decisions in this batch.");
      const transfer =
        p.mode === "copy"
          ? (await buildPackage(src, { ids })).package
          : updatePackage(plan, src, dst, p.mode === "inverse");
      return {
        batch: transfer.batch,
        mode: p.mode,
        changes: transfer.updates?.length ?? 0,
        output: await saveJSON(p.output, transfer),
      };
    }
  );
  add(
    "recheck",
    "Re-read authorized Figma nodes before applying a reviewed local update. Stops on identity or property changes. Does not apply patches.",
    "remote",
    z.strictObject({ ref, path: file, ...page }),
    async (p) => {
      const v = object(await readJSON(p.path)),
        key = figmaRef(p.ref).key;
      if (
        !v ||
        v.format !== "xd-figma-package/1" ||
        v.target !== key ||
        !Array.isArray(v.updates) ||
        !v.updates.length
      )
        throw Error("Expected a Figma update package for this file.");
      const changes = v.updates.map((c) => object(c) ?? {}),
        ids = [...new Set(changes.map((c) => String(c.target)))];
      if (ids.length > 150) throw Error("Recheck at most 150 nodes per batch.");
      const now = await restClient().snapshot({ ref: key, ids });
      const ix = indexDoc(now);
      const blocked = changes.flatMap((c) => {
        const n = ix.by.get(String(c.target)),
          field = String(c.field);
        const value = n ? (n as unknown as Record<string, unknown>)[field] : undefined;
        return !n || (!equalValue(value ?? null, c.from, 0.001) && !equalValue(value ?? null, c.to, 0.001))
          ? [{ id: c.target, field, reason: n ? "modified" : "absent" }]
          : [];
      });
      return sliced(blocked, p, { version: now.version, checked: changes.length, ready: blocked.length === 0 });
    }
  );
  add(
    "receipt",
    "Inspect a local Figma import receipt. Save ID mappings, failed roots, checkpoints and resume scope for a subsequent package.",
    "read",
    z.strictObject({
      path: file,
      section: z.enum(["mapping", "failures", "retry", "warnings", "verified"]).default("mapping"),
      ...page,
    }),
    async (p) => {
      const r = object(await readJSON(p.path));
      if (!r || typeof r.batch !== "string") throw Error("Expected a plugin receipt.");
      const failures = r.failures ?? r.failed;
      const retry = Array.isArray(r.remaining) ? r.remaining : Array.isArray(r.recheck) ? r.recheck : [];
      const resume =
        p.section !== "retry" || !retry.length
          ? {}
          : Array.isArray(r.remaining)
            ? { resume: { resumeReceipt: p.path, scopePreview: { ids: retry }, verifyExistingRoots: true } }
            : { resume: { completed: r.verified, review: retry } };
      const list =
        p.section === "mapping"
          ? Object.entries(object(r.mapping ?? r.created) ?? {})
          : p.section === "retry"
            ? retry
            : p.section === "failures"
              ? failures
              : (r[p.section] ?? []);
      return sliced(Array.isArray(list) ? list : [], p, {
        ...resume,
        batch: r.batch,
        status: r.status,
        completed: Array.isArray(r.completed) ? r.completed.length : 0,
        source: r.source,
        fileKey: r.fileKey,
        links: r.links && object(r.links)?.applied,
      });
    }
  );
  add(
    "return",
    "Preview Figma → XD boards, variants, text, properties, mode colors, images or review markers. Optional output creates a new transfer .json. Does not edit XD.",
    "write",
    back,
    async (p) => {
      const r = buildReturn(
        await snapshot(p.path, true),
        p,
        p.target ? await snapshot(p.target, true) : undefined,
        p.baseline ? await snapshot(p.baseline) : undefined
      );
      const meta = { ...r.summary, ...(p.output ? { output: await saveJSON(p.output, r.transfer) } : {}) };
      if (p.section === "summary") return { ...meta, examples: r.errors.slice(0, 8) };
      return sliced(
        p.section === "changes" ? r.transfer.changes : p.section === "created" ? r.transfer.nodes : r[p.section],
        p,
        meta
      );
    }
  );
  add(
    "queue",
    "Queue an approved Figma→XD preview by matching digest and current XD GUID. Only the user's Apply click in the XD panel can edit it.",
    "queue",
    z.strictObject({ path: file, batch: hash, expectedDocumentGuid: id }),
    async (p) => {
      const transfer = verifyTransfer((await readJSON(p.path)) as Transfer);
      if (transfer.batch !== p.batch) throw Error("Batch mismatch. Preview again.");
      const status = await live.getStatus(true);
      if (!status.figmaImport)
        throw Error("Reload the XD bridge host before using the queue, or open this JSON in the XD panel.");
      if (
        !status.connected ||
        status.document?.guid !== p.expectedDocumentGuid ||
        (transfer.target && transfer.target !== p.expectedDocumentGuid)
      )
        throw Error("Open the matching XD document and its updated Bridge panel. Check xd_live_status.");
      const text = JSON.stringify(transfer);
      if (Buffer.byteLength(JSON.stringify({ type: "figma_import", transfer: text })) >= 1024 * 1024)
        throw Error("Use the XD panel file picker for this transfer.");
      const result = await live.enqueue({ type: "figma_import", transfer: text }, p.expectedDocumentGuid);
      return { commandId: result.id, status: result.status, batch: p.batch, requiresApply: true };
    }
  );
  const byte = z.number().int().min(0).max(255);
  add(
    "visual",
    "Compare two same-size PNG renders offline. Return changed bounds and pixel counts. Optional new .html slider or .png heatmap. Max 16 MP per image.",
    "write",
    z.strictObject({
      left: file,
      right: file,
      threshold: byte.default(12),
      output: out.optional(),
      background: z.tuple([byte, byte, byte]).optional(),
      context: z.strictObject({ source: file, target: file, board: id, mapping: mapping.optional() }).optional(),
    }),
    async (p) => {
      let suspects: ReturnType<typeof attributeRegion> | undefined;
      const context = p.context;
      const saved = await visual(p.left, p.right, p.threshold, p.output, p.background, async (bounds, size) => {
        if (context)
          suspects = attributeRegion(
            await snapshot(context.source),
            await snapshot(context.target),
            context.board,
            bounds,
            size,
            context.mapping
          );
      });
      return { ...saved, suspects };
    }
  );
  add(
    "report",
    "Generate an offline filterable QA .html or a .zip handoff with mapping, fonts, theme and interaction data, optional paired render heatmaps and hashes. Includes design text.",
    "write",
    z.strictObject({
      ...compareArgs,
      output: out,
      images: z
        .array(z.object({ left: file, right: file, label: id }))
        .max(25)
        .optional(),
    }),
    async (p) =>
      deliver(await snapshot(p.source), await snapshot(p.target), p.output, p.mapping, p.tolerance, p.images)
  );
}
