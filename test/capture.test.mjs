import assert from "node:assert/strict";
import test from "node:test";
const moduleUnderTest = await import("../dist/capture.js").catch(error => { if (error.code === "ERR_MODULE_NOT_FOUND") return {}; throw error; });

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aN8AAAAASUVORK5CYII=", "base64");

test("returns the captured PNG and its actual window dimensions", async () => {
  assert.equal(typeof moduleUnderTest.captureXDWindow, "function", "capture function must be available");
  const result = await moduleUnderTest.captureXDWindow(async () => JSON.stringify({ image: png.toString("base64"), width: 1, height: 1 }));
  assert.equal(result.mimeType, "image/png");
  assert.deepEqual(result.image, png);
  assert.equal(result.width, 1);
  assert.equal(result.height, 1);
});

test("rejects invalid capture data rather than returning a broken image", async () => {
  assert.equal(typeof moduleUnderTest.captureXDWindow, "function", "capture function must be available");
  await assert.rejects(moduleUnderTest.captureXDWindow(async () => JSON.stringify({ image: "not a png", width: 1, height: 1 })), /invalid PNG/i);
});


test("rejects dimensions that do not match the image", async () => {
  await assert.rejects(moduleUnderTest.captureXDWindow(async () => JSON.stringify({ image: png.toString("base64"), width: 4, height: 1 })), /invalid PNG dimensions/i);
});

test("reports a capture failure rather than presenting an image", async () => {
  await assert.rejects(moduleUnderTest.captureXDWindow(async () => { throw new Error("Adobe XD is not the foreground window."); }), /not the foreground window/i);
});
