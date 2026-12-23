#!/usr/bin/env node
/**
 * Dimillian 3D Studio 交付拼图器 — 4K 锁曝光通道 A/B 四宫格高清对照图 (`make_bounce_compare.mjs`)
 *
 * 自动读取 capture_views.mjs 产出的 manifest.json，选取指定或前 2 个带 A/B 对比的机位，
 * 用原生浏览器排版导出 3840×2160 高清四宫格（OFF vs ON），零 libfreetype 依赖。
 *
 * 用法:
 *   node dimillian-studio/qa/make_bounce_compare.mjs --views-dir <views_dir> --out <compare.png> [--toggle bouncedLight] [--views opening,reverse_bounce]
 */
import fs from "node:fs";
import path from "node:path";
import { launchBrowser, parseCliArgs } from "./lib.mjs";

const args = parseCliArgs(process.argv.slice(2));
if (args.help) {
  console.log(
    "Usage: node make_bounce_compare.mjs --views-dir <dir> --out <out.png> [--toggle bouncedLight] [--views v1,v2]"
  );
  process.exit(0);
}

const viewsDir = path.resolve(args["views-dir"] || "./dimillian-studio/runs/latest/views");
const outFile = path.resolve(args.out || path.join(viewsDir, "..", "bounce_ab_4k_compare.png"));
const toggleName = typeof args.toggle === "string" ? args.toggle : "bouncedLight";
const manifest = JSON.parse(fs.readFileSync(path.join(viewsDir, "manifest.json"), "utf-8"));

const requested =
  typeof args.views === "string"
    ? args.views
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : null;

const candidates = (manifest.views || [])
  .map((v) => ({
    name: v.name,
    ab: (v.abComparisons || []).find((c) => c.toggle === toggleName),
  }))
  .filter((x) => x.ab && fs.existsSync(x.ab.offPath) && fs.existsSync(x.ab.onPath));

const picked = requested
  ? requested.map((name) => candidates.find((c) => c.name === name)).filter(Boolean)
  : candidates.slice(0, 2);

if (!picked.length) {
  console.error(`[make_bounce_compare] ERROR: 未找到包含 toggle="${toggleName}" A/B 图片的机位`);
  process.exit(1);
}

const toDataUri = (filePath) => `data:image/png;base64,${fs.readFileSync(filePath).toString("base64")}`;
const rows = picked.length;
const totalH = rows * 1080;

const cellsHtml = picked
  .map(
    ({ name, ab }) => `
    <div class="cell">
      <img src="${toDataUri(ab.offPath)}" />
      <div class="badge off">${name.toUpperCase()} (LOCKED ${ab.fixedExposure.toFixed(1)} EV) · ${toggleName}: OFF</div>
    </div>
    <div class="cell">
      <img src="${toDataUri(ab.onPath)}" />
      <div class="badge on">${name.toUpperCase()} (LOCKED ${ab.fixedExposure.toFixed(1)} EV) · ${toggleName}: ON (MAE ${ab.mae.toFixed(2)})</div>
    </div>`
  )
  .join("\n");

const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 3840px; height: ${totalH}px; overflow: hidden; background: #0c0f14; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .grid { display: grid; grid-template-columns: 1920px 1920px; grid-template-rows: repeat(${rows}, 1080px); width: 3840px; height: ${totalH}px; }
  .cell { position: relative; width: 1920px; height: 1080px; overflow: hidden; border: 1.5px solid rgba(255,255,255,0.22); }
  .cell img { width: 1920px; height: 1080px; display: block; object-fit: cover; }
  .badge {
    position: absolute; top: 24px; left: 26px; padding: 10px 18px; border-radius: 10px;
    background: rgba(10, 14, 20, 0.80); border: 1px solid rgba(255, 255, 255, 0.22);
    color: #f4f7fb; font-size: 22px; font-weight: 700; letter-spacing: 0.02em;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
  }
  .badge.on { border-color: rgba(110, 231, 183, 0.55); color: #d8fff0; }
  .badge.off { border-color: rgba(248, 113, 113, 0.45); color: #ffe2e2; }
</style>
</head>
<body><div class="grid">${cellsHtml}</div></body>
</html>`;

fs.mkdirSync(path.dirname(outFile), { recursive: true });
const { browser, page } = await launchBrowser({ width: 3840, height: totalH });
try {
  await page.setContent(html, { waitUntil: "load" });
  await page.screenshot({ path: outFile });
  console.log(`[make_bounce_compare] Wrote 3840x${totalH} comparison (${picked.length} views) -> ${outFile}`);
} finally {
  await browser.close();
}
