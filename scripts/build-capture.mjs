import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

if (process.platform === "win32") {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const compiler = path.join(process.env.SystemRoot || "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  execFileSync(compiler, ["/nologo", "/target:exe", `/out:${path.join(dir, "capture-xd.exe")}`, "/reference:System.Drawing.dll", "/reference:System.Windows.Forms.dll", path.join(dir, "capture-xd.cs")], { stdio: "inherit" });
}
