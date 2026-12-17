// Standalone mock for authorized integration paths. Every unmatched request fails closed.
import { imageBytes } from "./figma-fixture.mjs";

export const ref = "https://www.figma.com/design/DemoKey/Fixture?node-id=1-2";
const box = (x, y, width, height) => ({ x, y, width, height });
export function rawDesign(version = "v2") {
  const tag = (source) => ({ xd_mcp: { document: "design01", source } });
  const text = {
    id: "1:3",
    name: "Row0",
    type: "TEXT",
    sharedPluginData: tag("light-row0"),
    characters: version === "v1" ? "Earlier" : "Row 0",
    absoluteBoundingBox: box(96, 93, 344, 32),
    relativeTransform: [
      [1, 0, 4],
      [0, 1, 4],
    ],
    fills: [{ type: "SOLID", color: { r: 1, g: 1, b: 1 }, opacity: 0.8 }],
    style: {
      fontFamily: "Inter",
      fontWeight: 400,
      fontSize: 16,
      letterSpacing: 0.8,
      lineHeightPx: 24,
      textAlignHorizontal: "LEFT",
    },
    characterStyleOverrides: [0, 0, 0, 0, 1],
    styleOverrideTable: { 1: { fontWeight: 700, textDecoration: "UNDERLINE" } },
    boundVariables: { fills: [{ type: "VARIABLE_ALIAS", id: "v1" }] },
    interactions: [{ trigger: { type: "ON_CLICK" }, actions: [{ type: "BACK" }] }],
  };
  const logo = {
    id: "1:4",
    name: "Image",
    type: "RECTANGLE",
    sharedPluginData: tag("light-pic"),
    absoluteBoundingBox: box(100, 140, 50, 50),
    fills: [
      {
        type: "IMAGE",
        imageRef: "logo",
        scaleMode: "CROP",
        imageTransform: [
          [0.8, 0, 0.2],
          [0, 0.8, 0.1],
        ],
      },
    ],
  };
  const img2 = {
    ...logo,
    id: "1:5",
    name: "Second",
    sharedPluginData: {},
    fills: [{ type: "IMAGE", imageRef: "missing", scaleMode: "FILL" }],
  };
  const frame = {
    id: "1:2",
    type: "FRAME",
    name: "Inbox_Light",
    sharedPluginData: tag("light"),
    absoluteBoundingBox: box(92, 89, 400, 710),
    children: [text, logo, img2],
    layoutMode: "VERTICAL",
    itemSpacing: 22,
    paddingLeft: 4,
  };
  const section = { id: "1:1", name: "Inbox", type: "SECTION", children: [frame] };
  const page = {
    id: "1:0",
    name: "Shipping",
    type: "CANVAS",
    flowStartingPoints: [{ nodeId: frame.id, name: "Start" }],
    children: [section],
  };
  return {
    name: "Bridge test",
    key: "DemoKey",
    version,
    document: { type: "DOCUMENT", id: "0:0", name: "Test", children: [page] },
    lastModified: "2026-09-05T00:00:00Z",
  };
}
export function mockAPI() {
  const calls = [],
    comments = [
      { id: "p", message: "修改文字", client_meta: { node_id: "1:3", node_offset: { x: 7, y: 4 } } },
      { id: "r", message: "调整文案", parent_id: "p" },
      { id: "un", message: "Check this", client_meta: { node_id: "unknown" } },
      { id: "close", message: "调整颜色", resolved_at: "2026-11-21T11:43:00Z", client_meta: { node_id: "1:4" } },
    ];
  const vars = {
    meta: {
      variableCollections: {
        c: {
          modes: [
            { name: "Light", modeId: "l" },
            { name: "Dark", modeId: "d" },
          ],
        },
      },
      variables: {
        v1: {
          id: "v1",
          name: "Text",
          variableCollectionId: "c",
          valuesByMode: { l: { r: 1, g: 1, b: 1, a: 1 }, d: { type: "VARIABLE_ALIAS", id: "v2" } },
        },
        v2: {
          id: "v2",
          name: "Ink",
          variableCollectionId: "c",
          valuesByMode: { l: { r: 0, g: 0, b: 0 }, d: { r: 0, g: 0, b: 0 } },
        },
      },
    },
  };
  const json = (value) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
  const asset = "https://figma-alpha-api.s3.us-west-2.amazonaws.com/sample.png";
  const send = async (input, init = {}) => {
    const url = new URL(input),
      params = url.searchParams,
      route = url.pathname,
      headers = new Headers(init.headers);
    calls.push({ url, headers, method: init.method ?? "GET", redirect: init.redirect });
    if (init.redirect !== "error") throw Error("Unsafe redirect policy");
    if (url.href === asset) {
      if (headers.has("authorization") || headers.has("x-figma-token")) throw Error("Credential on asset request");
      return new Response(imageBytes());
    }
    if (url.origin !== "https://api.figma.com" || (!headers.has("x-figma-token") && !headers.has("authorization")))
      throw Error("Unexpected host or missing auth");
    const d = rawDesign(params.get("version") ?? "v2");
    if (route === "/v1/files/DemoKey") return json(d);
    if (route === "/v1/files/DemoKey/nodes") {
      const nodes = {};
      const find = (n, key) => (n.id === key ? n : n.children?.map((c) => find(c, key)).find(Boolean));
      for (const id of (params.get("ids") ?? "").split(",")) {
        const hit = find(d.document, id);
        nodes[id] = hit ? { document: hit } : null;
      }
      return json({ ...d, document: undefined, nodes });
    }
    if (route === "/v1/files/DemoKey/variables/local") return json(vars);
    if (route === "/v1/files/DemoKey/images")
      return json({ meta: { images: { logo: asset, missing: "https://not-figma.invalid/file" } } });
    if (route === "/v1/images/DemoKey") return json({ images: { [params.get("ids")]: asset } });
    if (route === "/v1/files/DemoKey/versions")
      return json({
        versions: [
          { id: "v2", label: "Current" },
          { id: "v1", label: "Earlier" },
        ],
        pagination: { next: "cursor" },
      });
    if (route === "/v1/files/DemoKey/comments") {
      if (init.method === "POST") {
        const body = JSON.parse(init.body);
        const c = { id: "m" + comments.length, ...body };
        comments.push(c);
        return json(c);
      }
      return json({ comments });
    }
    throw Error("Unexpected route in test: " + route);
  };
  return { calls, comments, send };
}
