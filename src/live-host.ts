import { createXDLiveBridge } from "./live.js";
const bridge = createXDLiveBridge();
try { await bridge.start(); }
catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
}
