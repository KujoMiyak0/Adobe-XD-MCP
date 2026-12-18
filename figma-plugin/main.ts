import { coded, type Package } from "../src/figma/model.js";
import { inspectPackage, runImport } from "./importer.js";
import { capture } from "./snapshot.js";

type Request = {
  requestId?: number;
  type: "preview" | "apply" | "capture" | "fonts" | "render" | "cancel";
  json?: string;
  key?: string;
  batch?: string;
  scope?: "selection" | "page" | "file";
  images?: boolean;
  fonts?: boolean;
};
figma.showUI(__html__, { width: 416, height: 590, themeColors: true, title: "XD MCP ↔ Figma" });
let pending: Package | undefined,
  busy = false;
figma.ui.onmessage = async (request: Request) => {
  const requestId = request?.requestId;
  const post = (data: unknown) =>
    figma.ui.postMessage(requestId === undefined ? data : Object.assign({ requestId }, data));
  if (busy) {
    post({ type: "error", message: "上一次操作仍在进行，请稍后再试。", canRetry: false });
    return;
  }
  busy = true;
  try {
    if (request.type === "cancel") {
      pending = undefined;
      post({ type: "clear" });
      return;
    }
    if (request.type === "preview") {
      pending = undefined;
      if (!request.json || request.json.length > 200 * 1024 * 1024) throw Error("请选择 200 MiB 以内的 JSON 包。");
      const data = JSON.parse(request.json, (key, v: unknown) => {
        if (["__proto__", "prototype", "constructor"].includes(key)) throw Error("Invalid data key.");
        return v;
      }) as Package;
      const preview = inspectPackage(data);
      pending = data;
      post({ type: "preview", preview, file: figma.root.name, page: figma.currentPage.name });
      return;
    }
    if (request.type === "apply") {
      const pkg = pending;
      if (!pkg || pkg.batch !== request.batch) throw Error("重新预览后再应用。");
      pending = undefined;
      const result = await runImport(pkg, { post }, request.key?.trim() || undefined);
      figma.commitUndo();
      post({ type: "receipt", result });
      return;
    }
    if (request.type === "capture") {
      if (!request.scope || !["file", "selection", "page"].includes(request.scope)) throw Error("请选择导出范围。");
      const result = await capture(
        request.scope,
        request.key?.trim() || undefined,
        request.images === true,
        request.fonts === true
      );
      post({ type: "snapshot", result });
      return;
    }
    if (request.type === "render") {
      const nodes = figma.currentPage.selection;
      if (nodes.length !== 1) throw Error("请只选中一个画框或图层。");
      const bytes = await nodes[0].exportAsync({ format: "PNG", constraint: { type: "SCALE", value: 1 } });
      post({ type: "png", png: figma.base64Encode(bytes) });
      return;
    }
    if (request.type === "fonts") {
      const fonts = (await figma.listAvailableFontsAsync()).map(
        (f) => f.fontName.family + " / " + f.fontName.style
      );
      post({ type: "fonts", result: { fonts } });
      return;
    }
    throw Error("Unsupported message.");
  } catch (e) {
    post({ type: "error", message: coded(e), canRetry: !!pending });
  } finally {
    busy = false;
  }
};
