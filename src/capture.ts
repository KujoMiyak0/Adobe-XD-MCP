import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execute = promisify(execFile);
const captureScript = fileURLToPath(new URL("../scripts/capture-xd.exe", import.meta.url));
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

type CaptureRunner = () => Promise<string>;

async function runCapture(): Promise<string> {
  if (process.platform !== "win32") throw new Error("XD window capture is only available on Windows.");
  try {
    const { stdout } = await execute(captureScript, [], {
      timeout: 15000, maxBuffer: 40 * 1024 * 1024, windowsHide: true, encoding: "utf8"
    });
    return stdout;
  } catch (error) {
    const failure = error as Error & { stderr?: string };
    throw new Error(failure.stderr?.trim() || failure.message);
  }
}

export async function captureXDWindow(run: CaptureRunner = runCapture) {
  const result = JSON.parse(await run()) as { image?: unknown; width?: unknown; height?: unknown };
  if (typeof result.image !== "string") throw new Error("Capture returned invalid PNG data.");
  const image = Buffer.from(result.image, "base64");
  if (image.length < 24 || !image.subarray(0, 8).equals(signature) || image.toString("ascii", 12, 16) !== "IHDR") {
    throw new Error("Capture returned invalid PNG data.");
  }
  const width = image.readUInt32BE(16);
  const height = image.readUInt32BE(20);
  if (!width || !height || width !== result.width || height !== result.height) throw new Error("Capture returned invalid PNG dimensions.");
  return { image, width, height, mimeType: "image/png" as const };
}

