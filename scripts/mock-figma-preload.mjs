// Enabled explicitly in a child test process. Never used by the MCP server itself.
import { mockAPI } from "./figma-rest-fixture.mjs";
if (process.env.XD_MCP_FIGMA_TEST_ONLY !== "1") throw Error("This fixture can only run in its test process.");
const localFetch = globalThis.fetch;
const fake = mockAPI();
globalThis.fetch = (input, init) => {
  const u = new URL(input);
  if (u.origin === "http://127.0.0.1:" + process.env.XD_MCP_BRIDGE_PORT) return localFetch(input, init);
  return fake.send(u, init);
};
