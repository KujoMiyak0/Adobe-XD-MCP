import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import JSZip from "jszip";
import { extractXDText, inspectXDFile, listXDLayerSummaries } from "../dist/xd.js";

test("reads XD 57 manifest-based artboards, layers, fills, and text", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "xd-mcp-v57-"));
  const previousRoots = process.env.XD_MCP_ALLOWED_ROOTS;
  process.env.XD_MCP_ALLOWED_ROOTS = root;

  try {
    const archive = new JSZip();
    archive.file("manifest", JSON.stringify({
      children: [{
        name: "artwork",
        children: [{
          name: "Phone Screen",
          path: "artboard-1",
          "uxdesign#bounds": { x: 12, y: 34, width: 400, height: 800 },
          "uxdesign#viewport": { height: 725 },
          children: [{ name: "graphics", components: [{ path: "graphicContent.agc", rel: "primary" }] }]
        }]
      }]
    }));
    archive.file("artwork/artboard-1/graphics/graphicContent.agc", JSON.stringify({
      version: "1.5.0",
      children: [{
        type: "artboard",
        id: "artboard-1",
        style: { fill: { type: "solid", color: { mode: "RGB", value: { r: 255, g: 255, b: 255 } } } },
        artboard: { children: [
          {
            type: "shape",
            id: "shape-1",
            name: "Background",
            shape: { type: "rect", x: 0, y: 0, width: 400, height: 800 },
            style: { fill: { type: "solid", color: { mode: "RGB", value: { r: 12, g: 2, b: 3 } } } }
          },
          {
            type: "text",
            id: "text-1",
            name: "Greeting",
            transform: { tx: 16, ty: 24 },
            text: { rawText: "Hello XD" },
            style: { font: { family: "Demo", style: "Medium", size: 17 },
              fill: { type: "solid", color: { mode: "RGB", value: { r: 10, g: 20, b: 30 } } } }
          }
        ] }
      }]
    }));

    const filePath = path.join(root, "fixture.xd");
    await writeFile(filePath, await archive.generateAsync({ type: "nodebuffer" }));

    const document = await inspectXDFile(filePath);
    assert.equal(document.artboardCount, 1);
    assert.deepEqual(document.artboards[0], {
      id: "artboard-1",
      name: "Phone Screen",
      x: 12,
      y: 34,
      width: 400,
      height: 800,
      viewportHeight: 725,
      elementCount: 2
    });
    assert.ok(document.colors.some(color => color.value === "#0C0203"));
    assert.equal(document.colors.find(color => color.value === "#0C0203").occurrences, 1);

    const layers = await listXDLayerSummaries(filePath, "Phone Screen");
    assert.equal(layers.artboardName, "Phone Screen");
    assert.ok(layers.layers.some(layer => layer.name === "Background" && layer.fill === "#0C0203"));

    const text = await extractXDText(filePath, "Phone Screen");
    assert.equal(text.textCount, 1);
    assert.equal(text.textLayers[0].text, "Hello XD");
    assert.equal(text.textLayers[0].fontFamily, "Demo");
    assert.equal(text.textLayers[0].fontStyle, "Medium");
    assert.equal(text.textLayers[0].fontSize, 17);
  } finally {
    if (previousRoots === undefined) delete process.env.XD_MCP_ALLOWED_ROOTS;
    else process.env.XD_MCP_ALLOWED_ROOTS = previousRoots;
    await rm(root, { recursive: true, force: true });
  }
});
