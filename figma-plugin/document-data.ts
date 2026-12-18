// Development manifests may omit an ID. Figma rejects private document data in
// that case. Only local, generated metadata may go into the shared namespace.
const namespace = "xd_mcp";

export function readCheckpoint(batch: string) {
  const key = "xdBatch" + batch;
  return figma.pluginId ? figma.root.getPluginData(key) : figma.root.getSharedPluginData(namespace, key);
}

export function writeCheckpoint(batch: string, stamp: string) {
  const key = "xdBatch" + batch;
  if (figma.pluginId) figma.root.setPluginData(key, stamp);
  else figma.root.setSharedPluginData(namespace, key, stamp);
}

export function storedKey() {
  if (figma.pluginId) return figma.root.getPluginData("xdLocalKey");
  const id = figma.root.getSharedPluginData(namespace, "xdLocalKey");
  return /^local-[a-z0-9]+-[a-z0-9]+$/.test(id) ? id : "";
}

export function ensureLocalKey(supplied?: string) {
  if (storedKey()) return;
  const generated = "local-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 9);
  if (figma.pluginId) figma.root.setPluginData("xdLocalKey", supplied || generated);
  else figma.root.setSharedPluginData(namespace, "xdLocalKey", generated);
}
