#!/usr/bin/env node
/**
 * Dimillian 3D Studio 自动化门禁 4 — 真实操控旅程测试 (`journey_test.mjs`)
 *
 * 参考 Void Explorer 的思路：瞬移到机位拍图，不能代替真正用键鼠走一遍。
 * 检测截图永远看不出来的交互与物理 Bug：
 * - 碰撞体未就绪导致掉出地板；
 * - 跨门/切换载具瞬间坐标突变跳帧；
 * - 顶墙死按前进键时仍空响脚步声（违背 Bodycam 碰撞后真实位移驱动铁律）。
 *
 * 用法:
 *   node dimillian-studio/qa/journey_test.mjs --url http://127.0.0.1:5173 --out dimillian-studio/runs/r1/journey.json [--script journey.json]
 *
 * 可选 journey.json 格式:
 *   [
 *     { "name": "walk_forward", "startView": "opening", "key": "KeyW", "durationMs": 1200, "wallTest": false },
 *     { "name": "push_wall_no_step", "pose": {"x":0.2,"y":1.65,"z":0.2,"yaw":0,"pitch":0}, "key": "KeyW", "durationMs": 1000, "wallTest": true }
 *   ]
 */
import fs from "node:fs";
import path from "node:path";
import { evaluateJourneySegment, launchBrowser, parseCliArgs, waitForDimillianProbe } from "./lib.mjs";

const args = parseCliArgs(process.argv.slice(2));
if (args.help) {
  console.log(
    "Usage: node journey_test.mjs --url <preview_url> --out <journey.json> [--script <steps.json>] [--sample-ms 120]"
  );
  process.exit(0);
}

const url = args.url || "http://127.0.0.1:5173";
const outFile = path.resolve(args.out || "./dimillian-studio/runs/latest/journey.json");
const sampleMs = Number(args["sample-ms"] || 120);
const scriptFile = typeof args.script === "string" ? path.resolve(args.script) : null;

fs.mkdirSync(path.dirname(outFile), { recursive: true });

const { browser, page, errors } = await launchBrowser({ width: 1280, height: 720 });
const report = { url, segments: [], errors: [], pass: true };

try {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
  await waitForDimillianProbe(page);
  await page.evaluate(() => window.__DIMILLIAN__.setHudVisible?.(false));

  // 点击 canvas 获取键盘焦点
  const canvas = await page.$("canvas");
  if (canvas) await canvas.click().catch(() => {});

  let steps;
  if (scriptFile && fs.existsSync(scriptFile)) {
    steps = JSON.parse(fs.readFileSync(scriptFile, "utf-8"));
  } else {
    const views = await page.evaluate(() => window.__DIMILLIAN__.listViews());
    const startView = views[0] || null;
    steps = [
      { name: "default_walk_forward", startView, key: "KeyW", durationMs: 1200, wallTest: false },
      { name: "default_strafe_right", startView: null, key: "KeyD", durationMs: 800, wallTest: false },
    ];
  }

  for (const step of steps) {
    if (step.startView) {
      await page.evaluate((v) => window.__DIMILLIAN__.teleport(v), step.startView);
    } else if (step.pose) {
      await page.evaluate((p) => window.__DIMILLIAN__.setPose(p), step.pose);
    }

    const samples = [];
    samples.push(await page.evaluate(() => window.__DIMILLIAN__.getTelemetry()));

    const key = step.key || "KeyW";
    const durationMs = Number(step.durationMs || 1000);
    await page.keyboard.down(key);
    const t0 = Date.now();
    while (Date.now() - t0 < durationMs) {
      await new Promise((r) => setTimeout(r, sampleMs));
      samples.push(await page.evaluate(() => window.__DIMILLIAN__.getTelemetry()));
    }
    await page.keyboard.up(key);
    await new Promise((r) => setTimeout(r, 150));
    samples.push(await page.evaluate(() => window.__DIMILLIAN__.getTelemetry()));

    const evalRes = evaluateJourneySegment(samples, {
      maxStepJump: Number(step.maxStepJump || 2.5),
      minY: Number(step.minY ?? -5.0),
      wallTest: Boolean(step.wallTest),
    });
    if (!evalRes.pass) report.pass = false;

    report.segments.push({
      name: step.name,
      key,
      durationMs,
      wallTest: Boolean(step.wallTest),
      ...evalRes,
      startRoom: samples[0].room,
      endRoom: samples[samples.length - 1].room,
    });
  }

  report.errors = errors;
  if (errors.length > 0) report.pass = false;
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2));

  console.log(`[journey_test] ${report.pass ? "PASS" : "FAIL"} | segments=${report.segments.length} | errors=${errors.length}`);
  for (const seg of report.segments) {
    console.log(
      `  - ${seg.name}: ${seg.pass ? "PASS" : "FAIL"} | dist=${seg.totalDist}m | maxJump=${seg.maxJump}m | stepsΔ=${seg.footstepDelta}` +
        (seg.reasons.length ? ` | ${seg.reasons.join("; ")}` : "")
    );
  }
  process.exit(report.pass ? 0 : 1);
} finally {
  await browser.close();
}
