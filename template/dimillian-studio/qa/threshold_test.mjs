#!/usr/bin/env node
/**
 * Dimillian 3D Studio 自动化门禁 2 — 10 微米门框/交界防闪屏测试
 *
 * 参考 Afterlight 走廊防闪烁回归机制：
 * - 关闭噪点与相机呼吸抖动（freezeDeterministic(true)）；
 * - 对每个已注册门洞/区域边界，将相机置于门框两侧各距 5µm（总间距 10µm = 1e-5 m）的位置；
 * - 面朝正向拍一对，转身 180° 面朝反向再拍一对；
 * - 逐像素计算 MAE 与 p99 Diff：相距 10 微米的画面必须几乎完全一致，防止跨门可见性裁剪、
 *   地板镜像反射相机门洞裁剪下沿不足或体积雾射线距离跳变引起的闪屏。
 *
 * 用法:
 *   node dimillian-studio/qa/threshold_test.mjs --url http://127.0.0.1:5173 --out dimillian-studio/runs/r1/thresholds
 */
import fs from "node:fs";
import path from "node:path";
import { diffPngFiles, launchBrowser, parseCliArgs, waitForDimillianProbe } from "./lib.mjs";

const args = parseCliArgs(process.argv.slice(2));
if (args.help) {
  console.log(
    "Usage: node threshold_test.mjs --url <preview_url> --out <dir> [--offset-m 0.000005] [--default-max-mae 2.5] [--default-max-diff 45]"
  );
  process.exit(0);
}

const url = args.url || "http://127.0.0.1:5173";
const outDir = path.resolve(args.out || "./dimillian-studio/runs/latest/thresholds");
const halfOffset = Number(args["offset-m"] || 5e-6); // 两侧各 5µm，总间距 10µm
const defaultMaxMae = Number(args["default-max-mae"] || 2.5);
const defaultMaxDiff = Number(args["default-max-diff"] || 45);
const width = Number(args.width || 1280);
const height = Number(args.height || 720);

fs.mkdirSync(outDir, { recursive: true });

function normalizeVec3(v) {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

const { browser, page, errors } = await launchBrowser({ width, height });
const report = {
  url,
  totalSeparationMeters: halfOffset * 2,
  checks: [],
  errors: [],
  pass: true,
};

try {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
  await waitForDimillianProbe(page);
  await page.evaluate(() => {
    window.__DIMILLIAN__.freezeDeterministic(true);
    window.__DIMILLIAN__.setFixedExposure(0.0);
  });

  const thresholds = await page.evaluate(() => window.__DIMILLIAN__.listThresholds());
  if (!thresholds.length) {
    console.log("[threshold_test] WARN: listThresholds() 为空，无门洞可检（单房间原型可豁免，多房间必须注册）。");
  }

  for (const th of thresholds) {
    const n = normalizeVec3(th.normal);
    const yawForward = Math.atan2(-n[0], -n[2]); // Three.js 默认 -Z 为前向
    const yawBackward = yawForward + Math.PI;
    const pitch = typeof th.pitch === "number" ? th.pitch : 0;
    const maxMae = typeof th.maxMae === "number" ? th.maxMae : defaultMaxMae;
    const maxDiffLimit = typeof th.maxDiff === "number" ? th.maxDiff : defaultMaxDiff;

    const posA = {
      x: th.pos[0] - n[0] * halfOffset,
      y: th.pos[1] - n[1] * halfOffset,
      z: th.pos[2] - n[2] * halfOffset,
    };
    const posB = {
      x: th.pos[0] + n[0] * halfOffset,
      y: th.pos[1] + n[1] * halfOffset,
      z: th.pos[2] + n[2] * halfOffset,
    };

    for (const [dirName, yaw] of [
      ["forward", yawForward],
      ["backward", yawBackward],
    ]) {
      const shotA = path.join(outDir, `${th.name}_${dirName}_sideA.png`);
      const shotB = path.join(outDir, `${th.name}_${dirName}_sideB.png`);
      const diffImg = path.join(outDir, `${th.name}_${dirName}_diff.png`);

      await page.evaluate((pose) => window.__DIMILLIAN__.setPose(pose), { ...posA, yaw, pitch });
      await page.screenshot({ path: shotA });

      await page.evaluate((pose) => window.__DIMILLIAN__.setPose(pose), { ...posB, yaw, pitch });
      await page.screenshot({ path: shotB });

      const metrics = await diffPngFiles(shotA, shotB, diffImg);
      const ok = metrics.mae <= maxMae && metrics.maxDiff <= maxDiffLimit;
      if (!ok) report.pass = false;

      report.checks.push({
        threshold: th.name,
        direction: dirName,
        maxMae,
        maxDiffLimit,
        ...metrics,
        pass: ok,
        shotA,
        shotB,
        diffImg,
      });
    }
  }

  report.errors = errors;
  if (errors.length > 0) report.pass = false;
  fs.writeFileSync(path.join(outDir, "threshold_report.json"), JSON.stringify(report, null, 2));

  const failed = report.checks.filter((c) => !c.pass).length;
  console.log(
    `[threshold_test] ${report.pass ? "PASS" : "FAIL"} | checks=${report.checks.length} | failed=${failed} | errors=${errors.length} -> ${outDir}`
  );
  process.exit(report.pass ? 0 : 1);
} finally {
  await browser.close();
}
