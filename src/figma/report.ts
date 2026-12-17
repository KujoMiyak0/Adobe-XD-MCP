import { PNG } from "pngjs";
import JSZip from "jszip";
import { digest, readBytes, writeNew } from "./files.js";
import { type Snapshot, round } from "./model.js";
import { compare, type Issue } from "./quality.js";
import { fonts, themes } from "./design.js";
import { prototype } from "./prototype.js";

function escape(value: unknown) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (c) => (({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }) as Record<string, string>)[c]
  );
}
const safeHTML = (title: string, body: string, js: string) =>
  '<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; base-uri \'none\'"><title>' +
  escape(title) +
  "</title><style>" +
  'body{font:15px/1.6 system-ui,"Microsoft YaHei",sans-serif;color:#282436;background:#faf9fc;max-width:1080px;margin:auto;padding:24px}h1{font-size:24px;color:#6d154b}a{color:#8b1453}summary{cursor:pointer;font-weight:600;overflow-wrap:anywhere}details,section{background:white;border:1px solid #e7e1ec;border-radius:10px;margin:10px 0;padding:16px}pre{white-space:pre-wrap;overflow-wrap:anywhere}input,select,button{font:inherit;margin:4px;border:1px solid #cdc4d0;border-radius:6px;padding:6px;max-width:95%}label{display:inline-flex;gap:5px}#pair{position:relative;max-width:100%}#pair img{width:100%;display:block}#after{position:absolute;inset:0}#heat{max-width:100%}small{color:#675973}p{overflow-wrap:anywhere}nav{display:flex;flex-wrap:wrap;align-items:center;position:sticky;top:0;background:#faf9fc;padding:6px 0}strong{color:#861856}.previews{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:14px}.previews img{display:block;max-width:100%;max-height:580px;margin:8px auto}figure{margin:0;background:#f6f4f8;padding:12px;border-radius:10px}nav{z-index:1}button{cursor:pointer}button#save{background:#8b1453;color:white;padding-inline:12px;border-color:#8b1453}</style></head><body><h1>' +
  escape(title) +
  "</h1>" +
  body +
  "<script>" +
  js +
  "</script></body></html>";
export function qaHTML(issues: Issue[], title = "XD ↔ Figma 迁移验收", summary?: unknown, previews = "") {
  const opts = [...new Set(issues.map((i) => i.type))].map((t) => "<option>" + escape(t) + "</option>").join("");
  const entries = issues
    .map(
      (i, n) =>
        '<details class="row" data-kind="' +
        escape(i.type) +
        '" data-level="' +
        escape(i.level) +
        '"><summary>' +
        String(n + 1) +
        "　" +
        escape(i.path) +
        " · " +
        escape(i.field) +
        "</summary><p>" +
        (i.url
          ? '<a target="_blank" rel="noopener noreferrer" href="' + escape(i.url) + '">在 Figma 中定位</a>　'
          : "") +
        "XD / 源层 " +
        escape(i.source) +
        "　目标 " +
        escape(i.target) +
        "</p>" +
        "<pre>" +
        escape(JSON.stringify({ expected: i.expected, actual: i.actual }, null, 2)) +
        "</pre><p>" +
        escape(i.cause) +
        "<br>" +
        escape(i.test) +
        "</p>" +
        '<label>处理人<input class="owner" placeholder="可选"></label><label><input type="checkbox" class="done">已复核</label></details>'
    )
    .join("");
  return safeHTML(
    title,
    "<p>静态对照结果，未验证实际播放。图层名与文本可能包含设计稿内容，请仅在授权范围内分享。勾选仅在本页生效，可导出复核记录。</p>" +
      (summary
        ? "<details><summary>结构与可编辑性统计</summary><pre>" +
          escape(JSON.stringify(summary, null, 2)) +
          "</pre></details>"
        : "") +
      previews +
      '<nav><input id="q" placeholder="搜索页面、对象或处理人"><select id="kind"><option value="">所有类型</option>' +
      opts +
      '</select><select id="level"><option value="">所有级别</option><option>high</option><option>review</option></select><button id="save">导出复核记录</button><strong id="count"></strong></nav>' +
      entries,
    'const rows=Array.from(document.querySelectorAll(".row")),el=id=>document.getElementById(id);function filter(){let n=0;for(const r of rows){r.hidden=!(r.textContent+" "+r.querySelector(".owner").value).toLowerCase().includes(el("q").value.toLowerCase())||["level","kind"].some(k=>el(k).value&&r.dataset[k]!==el(k).value);if(!r.hidden)n++}el("count").textContent=n+" / "+rows.length}document.oninput=filter;filter();el("save").onclick=()=>{const link=document.createElement("a");link.download="xd-figma-review.json";link.href=URL.createObjectURL(new Blob([JSON.stringify(rows.map((r,i)=>({index:i+1,label:r.querySelector("summary").textContent,owner:r.querySelector(".owner").value,checked:r.querySelector(".done").checked})),null,2)],{type:"application/json"}));link.click();setTimeout(()=>URL.revokeObjectURL(link.href),2000)};'
  );
}
function dimensions(bytes: Buffer) {
  if (
    bytes.length < 33 ||
    bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" ||
    bytes.toString("ascii", 12, 16) !== "IHDR"
  )
    throw Error("Expected a PNG image.");
  const width = bytes.readUInt32BE(16),
    height = bytes.readUInt32BE(20);
  if (!width || !height || width * height > 16000000) throw Error("PNG must be at most 16 megapixels.");
  return { width, height };
}
export function pixelDiff(left: Buffer, right: Buffer, threshold = 12, background = [255, 255, 255]) {
  const a = dimensions(left),
    b = dimensions(right);
  if (a.width !== b.width || a.height !== b.height)
    return { comparable: false, reason: "Export both frames at the same size, crop and scale.", left: a, right: b };
  const l = PNG.sync.read(left),
    r = PNG.sync.read(right),
    diff = new PNG(a);
  let changed = 0,
    slight = 0,
    max = 0,
    sum = 0,
    x0 = a.width,
    x1 = -1,
    y0 = a.height,
    y1 = -1;
  for (let i = 0; i < l.data.length; i += 4) {
    let delta = 0;
    for (let c = 0; c < 3; c++) {
      const over = (buf: Buffer) => background[c] + ((buf[i + c] - background[c]) * buf[i + 3]) / 255;
      delta = Math.max(delta, Math.abs(over(l.data) - over(r.data)));
    }
    const x = (i / 4) % a.width,
      y = Math.floor(i / 4 / a.width);
    if (delta > threshold) {
      changed++;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    } else if (delta > 0) slight++;
    max = Math.max(delta, max);
    sum += delta;
    diff.data[i] = delta > threshold ? 226 : 239;
    diff.data[i + 1] = delta > threshold ? Math.max(0, 140 - delta) : 236;
    diff.data[i + 2] = delta > threshold ? 85 : 243;
    diff.data[i + 3] = 255;
  }
  const n = a.width * a.height;
  return {
    comparable: true,
    width: a.width,
    height: a.height,
    changed,
    slight,
    ratio: changed / n,
    mean: round(sum / n),
    max: round(max),
    threshold,
    bounds: changed ? { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 } : null,
    heat: PNG.sync.write(diff),
  };
}
export async function visual(
  left: string,
  right: string,
  threshold = 12,
  output?: string,
  background = [255, 255, 255],
  beforeWrite?: (
    bounds: { x: number; y: number; width: number; height: number },
    size: { width: number; height: number }
  ) => Promise<void>
) {
  const [a, b] = await Promise.all([left, right].map((p) => readBytes(p, [".png"], 24 * 1024 * 1024)));
  const { heat, ...stats } = pixelDiff(a, b, threshold, background);
  if (beforeWrite && stats.bounds && stats.width && stats.height)
    await beforeWrite(stats.bounds, { width: stats.width, height: stats.height });
  if (!output || !heat) return stats;
  if (output.toLowerCase().endsWith(".png")) return { ...stats, output: await writeNew(output, heat, ".png") };
  const data = (bytes: Buffer) => "data:image/png;base64," + bytes.toString("base64");
  const body =
    "<p>左侧为源图，右侧为目标图。变化 " +
    stats.changed +
    " 像素，轻微差异 " +
    stats.slight +
    " 像素。通道阈值 " +
    threshold +
    '。</p><input style="width:90%" aria-label="拖动对照" type="range" id="slider" value="50"><div id="pair" style="width:' +
    stats.width +
    "px;background:rgb(" +
    background.join(",") +
    ')"><img alt="目标" src="' +
    data(b) +
    '"><img id="after" alt="源图" src="' +
    data(a) +
    '"></div><h2>差异热图</h2><img id="heat" alt="变化区域" src="' +
    data(heat) +
    '">';
  const html = safeHTML(
    "XD ↔ Figma 画面对照",
    body,
    'const s=document.getElementById("slider");s.oninput=()=>document.getElementById("after").style.clipPath="inset(0 "+(100-s.value)+"% 0 0)";s.oninput()'
  );
  return { ...stats, output: await writeNew(output, html, ".html") };
}
export async function deliver(
  a: Snapshot,
  b: Snapshot,
  output: string,
  mapping?: Record<string, string>,
  tolerance?: number,
  images: { left: string; right: string; label: string }[] = []
) {
  const audit = compare(a, b, mapping, tolerance);
  const zip = new JSZip(),
    files: Record<string, string> = {};
  function put(name: string, content: string | Buffer) {
    files[name] = digest(content);
    zip.file(name, content);
  }
  const json = (name: string, data: unknown) => put(name + ".json", JSON.stringify(data, null, 2));
  const previews: string[] = [];
  let total = 0;
  for (const [i, pair] of images.entries()) {
    const [l, r] = await Promise.all([pair.left, pair.right].map((p) => readBytes(p, [".png"], 24 * 1024 * 1024)));
    const { heat, ...stats } = pixelDiff(l, r);
    if ((total += l.length + r.length + (heat?.length ?? 0)) > 80 * 1024 * 1024)
      throw Error("Use a smaller set of QA images.");
    if (heat) put("images/" + i + "-heat.png", heat);
    const picture = (name: string, bytes: Buffer) =>
      "<figure><figcaption>" +
      name +
      '</figcaption><img alt="' +
      name +
      '" src="data:image/png;base64,' +
      bytes.toString("base64") +
      '"></figure>';
    const label = stats.comparable
      ? "变化 " + stats.changed + " 像素，轻微差异 " + stats.slight + " 像素"
      : "两张图尺寸不同，请统一裁切和倍率后复测";
    previews.push(
      "<details><summary>" +
        escape(pair.label) +
        " · " +
        label +
        '</summary><div class="previews">' +
        picture("来源", l) +
        picture("目标", r) +
        (heat ? picture("差异热图", heat) : "") +
        "</div></details>"
    );
    json("images/" + i, { label: pair.label, ...stats, left: digest(l), right: digest(r) });
  }
  const html = qaHTML(audit.issues, "XD ↔ Figma 迁移验收", audit.summary, previews.join(""));
  if (output.toLowerCase().endsWith(".html"))
    return { summary: audit.summary, output: await writeNew(output, html, ".html") };
  put("index.html", html);
  json("mapping", audit.mapping);
  json("audit", audit);
  json("fonts", { source: fonts(a, b.fonts), target: fonts(b) });
  json("prototype-tests", prototype(a).tests);
  json("theme-pairs", themes(a).pairs);
  json("exceptions", {
    source: a.warnings,
    target: b.warnings,
    missing: audit.missing,
    extra: audit.extra,
    arranged: audit.arranged,
    unmeasured: audit.unmeasured,
    unverified: ["Figma canvas", "XD canvas", "real fonts", "interactive playback"],
  });
  zip.file("sha256.json", JSON.stringify(files, null, 2));
  return {
    summary: audit.summary,
    files: Object.keys(files),
    output: await writeNew(output, await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }), ".zip"),
  };
}
