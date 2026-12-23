#!/usr/bin/env node
/**
 * Dimillian 3D Studio 音频混音验收录制器 (`record_audio.mjs`)
 *
 * 参考 Afterlight 音频调校闭环：
 * - 在浏览器内激活 Web Audio 后，调用 window.__DIMILLIAN__.recordAudio(durationMs)
 *   录制纯程序化空间声景（期间可自动模拟行走，测试“脚步声 vs 机械/水流背景声”混音平衡）；
 * - 导出 .webm，并在本机有 ffmpeg 时自动转为 48kHz .wav，直接交给 dimillian-art-audio 或任意支持音频输入的多模态代理做听感验片。
 *
 * 用法:
 *   node dimillian-studio/qa/record_audio.mjs --url http://127.0.0.1:5173 --out dimillian-studio/runs/r1/walk_mix.wav [--duration-ms 8000] [--walk]
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { launchBrowser, parseCliArgs, waitForDimillianProbe } from "./lib.mjs";

const args = parseCliArgs(process.argv.slice(2));
if (args.help) {
  console.log(
    "Usage: node record_audio.mjs --url <preview_url> --out <audio.wav|audio.webm> [--view <name>] [--duration-ms 8000] [--walk]"
  );
  process.exit(0);
}

const url = args.url || "http://127.0.0.1:5173";
const outPath = path.resolve(args.out || "./dimillian-studio/runs/latest/walk_mix.wav");
const durationMs = Number(args["duration-ms"] || 8000);
const viewName = typeof args.view === "string" ? args.view : null;
const simulateWalk = Boolean(args.walk);

fs.mkdirSync(path.dirname(outPath), { recursive: true });

const { browser, page, errors } = await launchBrowser({ width: 1280, height: 720 });

try {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
  await waitForDimillianProbe(page);

  if (viewName) {
    await page.evaluate((v) => window.__DIMILLIAN__.teleport(v), viewName);
  }

  // 用户手势点击页面以解锁浏览器 Web Audio AudioContext
  const canvas = await page.$("canvas");
  if (canvas) await canvas.click().catch(() => {});
  await new Promise((r) => setTimeout(r, 300));

  const recPromise = page.evaluate((ms) => window.__DIMILLIAN__.recordAudio(ms), durationMs);

  if (simulateWalk) {
    // 录屏中途模拟走动 2.5s -> 停下听混响与机器声 2s -> 再走 2s
    await new Promise((r) => setTimeout(r, 600));
    await page.keyboard.down("KeyW");
    await new Promise((r) => setTimeout(r, Math.min(2500, durationMs * 0.35)));
    await page.keyboard.up("KeyW");
    await new Promise((r) => setTimeout(r, Math.min(1800, durationMs * 0.25)));
    await page.keyboard.down("KeyW");
    await new Promise((r) => setTimeout(r, Math.min(1800, durationMs * 0.25)));
    await page.keyboard.up("KeyW");
  }

  const captured = await recPromise;
  const webmPath = outPath.endsWith(".wav") ? outPath.replace(/\.wav$/i, ".webm") : outPath;
  fs.writeFileSync(webmPath, Buffer.from(captured.base64, "base64"));

  let finalPath = webmPath;
  if (outPath.endsWith(".wav")) {
    try {
      execFileSync("ffmpeg", ["-y", "-i", webmPath, "-ar", "48000", "-ac", "2", outPath], { stdio: "ignore" });
      finalPath = outPath;
    } catch {
      console.log(`[record_audio] WARN: ffmpeg 转 wav 失败，已保留原始音频: ${webmPath}`);
    }
  }

  console.log(
    `[record_audio] ${errors.length === 0 ? "PASS" : "WARN"} | duration=${durationMs}ms | walk=${simulateWalk} | file=${finalPath}`
  );
  process.exit(errors.length === 0 ? 0 : 1);
} finally {
  await browser.close();
}
