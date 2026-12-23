#!/usr/bin/env node
/**
 * Dimillian 3D Studio 自动化门禁 1 — 命名机位锚点拍图 & 通用通道隔离 A/B 对照
 *
 * 特性：
 * - 不再写死只对比 bouncedLight，支持通过 `--ab-toggle bouncedLight,reflections,haze,aa`
 *   或机位自身的 `compareToggles` 对任意渲染通道拍锁曝光 A/B 图 + 差分热力图；
 * - 拍摄前自动隐藏导演 HUD（setHudVisible(false)），确保画面纯净。
 *
 * 用法:
 *   node dimillian-studio/qa/capture_views.mjs --url http://127.0.0.1:5173 --out dimillian-studio/runs/r1/views [--ab-toggle bouncedLight,reflections]
 */
import fs from "node:fs";
import path from "node:path";
import { diffPngFiles, launchBrowser, parseCliArgs, waitForDimillianProbe } from "./lib.mjs";

const args = parseCliArgs(process.argv.slice(2));
if (args.help) {
  console.log(
    "Usage: node capture_views.mjs --url <preview_url> --out <dir> [--width 1920] [--height 1080] [--ab-toggle bouncedLight,reflections] [--min-ab-mae 0.8]"
  );
  process.exit(0);
}

const url = args.url || "http://127.0.0.1:5173";
const outDir = path.resolve(args.out || "./dimillian-studio/runs/latest/views");
const width = Number(args.width || 1920);
const height = Number(args.height || 1080);
const minAbMae = Number(args["min-ab-mae"] ?? args["min-bounce-mae"] ?? 0.8);
const globalAbToggles =
  typeof args["ab-toggle"] === "string"
    ? args["ab-toggle"]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

fs.mkdirSync(outDir, { recursive: true });

const { browser, page, errors } = await launchBrowser({ width, height });
const manifest = { url, width, height, views: [], errors: [], pass: true };

try {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
  await waitForDimillianProbe(page);
  await page.evaluate(() => {
    window.__DIMILLIAN__.freezeDeterministic(true);
    window.__DIMILLIAN__.setHudVisible?.(false);
    window.__DIMILLIAN__.setToggle("nativeResolution", true);
    window.__DIMILLIAN__.setToggle("bouncedLight", true);
  });

  const viewSpecs = await page.evaluate(() => window.__DIMILLIAN__.getViewSpecs());
  if (!viewSpecs.length) {
    throw new Error("window.__DIMILLIAN__.getViewSpecs() 为空，请先注册命名机位");
  }

  for (const spec of viewSpecs) {
    await page.evaluate((name) => window.__DIMILLIAN__.teleport(name), spec.name);
    await page.evaluate(() => window.__DIMILLIAN__.setFixedExposure(null));

    const mainShot = path.join(outDir, `${spec.name}.png`);
    await page.screenshot({ path: mainShot });
    const telemetry = await page.evaluate(() => window.__DIMILLIAN__.getTelemetry());

    const togglesToCompare = new Set(globalAbToggles);
    if (spec.compareBounce) togglesToCompare.add("bouncedLight");
    for (const t of spec.compareToggles || []) togglesToCompare.add(t);

    const abComparisons = [];
    for (const toggleName of togglesToCompare) {
      const ev = typeof spec.fixedExposure === "number" ? spec.fixedExposure : 0.0;
      const origVal = await page.evaluate((t) => Boolean(window.__DIMILLIAN__.getToggles()[t]), toggleName);

      await page.evaluate(
        ({ fixedEv, t }) => {
          window.__DIMILLIAN__.setFixedExposure(fixedEv);
          window.__DIMILLIAN__.setToggle(t, true);
        },
        { fixedEv: ev, t: toggleName }
      );
      const onPath = path.join(outDir, `${spec.name}_${toggleName}_on.png`);
      await page.screenshot({ path: onPath });

      await page.evaluate((t) => window.__DIMILLIAN__.setToggle(t, false), toggleName);
      const offPath = path.join(outDir, `${spec.name}_${toggleName}_off.png`);
      await page.screenshot({ path: offPath });

      await page.evaluate(
        ({ t, restore }) => {
          window.__DIMILLIAN__.setToggle(t, restore);
          window.__DIMILLIAN__.setFixedExposure(null);
        },
        { t: toggleName, restore: origVal }
      );

      const diffPath = path.join(outDir, `${spec.name}_${toggleName}_diff.png`);
      const diff = await diffPngFiles(onPath, offPath, diffPath);
      const ok = diff.mae >= minAbMae;
      if (toggleName === "bouncedLight" && !ok) manifest.pass = false;

      abComparisons.push({
        toggle: toggleName,
        fixedExposure: ev,
        onPath,
        offPath,
        diffPath,
        ...diff,
        minAbMae,
        pass: ok,
      });
    }

    manifest.views.push({
      name: spec.name,
      room: spec.room,
      shot: mainShot,
      telemetry,
      abComparisons,
    });
  }

  manifest.errors = errors;
  if (errors.length > 0) manifest.pass = false;
  fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(
    `[capture_views] ${manifest.pass ? "PASS" : "FAIL"} | views=${manifest.views.length} | errors=${errors.length} -> ${outDir}`
  );
  process.exit(manifest.pass ? 0 : 1);
} finally {
  await browser.close();
}
