#!/usr/bin/env node
/**
 * Dimillian 3D Studio 自动化门禁 3 — 90 帧分位性能与渲染遥测采样
 *
 * 参考 Void Explorer 的 90 帧对比方法：
 * - 在指定机位（默认全部命名机位，或 --view <name>）连续采集 90 帧 requestAnimationFrame 间隔；
 * - 输出 avg / p50 / p95 / p99 帧耗时 + drawCalls / triangles / geometries / textures / workerDiscards / 真实渲染像素；
 * - 支持 --baseline <prev_perf.json> 输出直观的前后对比表。
 *
 * 用法:
 *   node dimillian-studio/qa/perf_probe.mjs --url http://127.0.0.1:5173 --out dimillian-studio/runs/r1/perf.json [--frames 90] [--baseline prev.json]
 */
import fs from "node:fs";
import path from "node:path";
import { launchBrowser, parseCliArgs, waitForDimillianProbe } from "./lib.mjs";

const args = parseCliArgs(process.argv.slice(2));
if (args.help) {
  console.log(
    "Usage: node perf_probe.mjs --url <preview_url> --out <perf.json> [--frames 90] [--width 1920] [--height 1080] [--view <name>] [--baseline <prev.json>]"
  );
  process.exit(0);
}

const url = args.url || "http://127.0.0.1:5173";
const outFile = path.resolve(args.out || "./dimillian-studio/runs/latest/perf.json");
const frameCount = Number(args.frames || 90);
const width = Number(args.width || 1920);
const height = Number(args.height || 1080);
const targetView = typeof args.view === "string" ? args.view : null;
const baselineFile = typeof args.baseline === "string" ? path.resolve(args.baseline) : null;

fs.mkdirSync(path.dirname(outFile), { recursive: true });

function summarizeIntervals(intervals) {
  const sorted = [...intervals].sort((a, b) => a - b);
  const pick = (q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0;
  const avg = intervals.reduce((s, v) => s + v, 0) / Math.max(1, intervals.length);
  return {
    frames: intervals.length,
    avgMs: Number(avg.toFixed(2)),
    p50Ms: Number(pick(0.5).toFixed(2)),
    p95Ms: Number(pick(0.95).toFixed(2)),
    p99Ms: Number(pick(0.99).toFixed(2)),
    estFps: avg > 0 ? Number((1000 / avg).toFixed(1)) : 0,
  };
}

const { browser, page, errors } = await launchBrowser({ width, height });
const result = {
  url,
  viewport: { width, height },
  frameCount,
  samples: [],
  errors: [],
  pass: true,
};

try {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
  await waitForDimillianProbe(page);
  await page.evaluate(() => window.__DIMILLIAN__.setToggle("nativeResolution", true));

  const views = targetView
    ? [targetView]
    : await page.evaluate(() => window.__DIMILLIAN__.listViews());

  for (const viewName of views) {
    await page.evaluate((v) => window.__DIMILLIAN__.teleport(v), viewName);
    const { intervals, telemetry } = await page.evaluate(
      (n) =>
        new Promise((resolve) => {
          const deltas = [];
          let prev = null;
          const step = (ts) => {
            if (prev !== null) deltas.push(ts - prev);
            prev = ts;
            if (deltas.length >= n) {
              resolve({ intervals: deltas, telemetry: window.__DIMILLIAN__.getTelemetry() });
            } else {
              requestAnimationFrame(step);
            }
          };
          requestAnimationFrame(step);
        }),
      frameCount
    );

    const timing = summarizeIntervals(intervals);
    const nativeMatch = telemetry.renderWidth >= width && telemetry.renderHeight >= height;
    result.samples.push({
      view: viewName,
      timing,
      telemetry,
      nativeResolutionVerified: nativeMatch,
    });
  }

  result.errors = errors;
  if (errors.length > 0) result.pass = false;
  fs.writeFileSync(outFile, JSON.stringify(result, null, 2));

  console.log(`[perf_probe] ${result.pass ? "PASS" : "FAIL"} | views=${result.samples.length} | errors=${errors.length}`);
  for (const s of result.samples) {
    console.log(
      `  - ${s.view}: avg=${s.timing.avgMs}ms (p95=${s.timing.p95Ms}ms, ~${s.timing.estFps}fps) | drawCalls=${s.telemetry.drawCalls} | tris=${s.telemetry.triangles} | res=${s.telemetry.renderWidth}x${s.telemetry.renderHeight}`
    );
  }

  if (baselineFile && fs.existsSync(baselineFile)) {
    const prev = JSON.parse(fs.readFileSync(baselineFile, "utf-8"));
    const prevMap = new Map((prev.samples || []).map((x) => [x.view, x]));
    console.log("[perf_probe] Baseline comparison:");
    for (const s of result.samples) {
      const b = prevMap.get(s.view);
      if (!b) continue;
      console.log(
        `  Δ ${s.view}: avgMs ${b.timing.avgMs} -> ${s.timing.avgMs} | drawCalls ${b.telemetry.drawCalls} -> ${s.telemetry.drawCalls} | tris ${b.telemetry.triangles} -> ${s.telemetry.triangles}`
      );
    }
  }

  process.exit(result.pass ? 0 : 1);
} finally {
  await browser.close();
}
