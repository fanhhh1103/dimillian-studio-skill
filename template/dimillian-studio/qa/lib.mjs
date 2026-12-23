import fs from "node:fs";
import path from "node:path";

const BROWSER_ENV_VARS = ["DIMILLIAN_BROWSER", "PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH", "CHROME_PATH"];
const PATH_BROWSERS = ["chrome-headless-shell", "chromium", "chromium-browser"];

/** 显式指定的浏览器：任一环境变量指向可执行文件即优先使用；填错路径直接报错，不静默回退。 */
export function findBrowserFromEnv() {
  for (const name of BROWSER_ENV_VARS) {
    const value = process.env[name];
    if (!value) continue;
    if (!fs.existsSync(value)) throw new Error(`${name} 指向的浏览器不存在: ${value}`);
    return value;
  }
  return undefined;
}

/** 回退：在 PATH 中查找独立的 Chromium。 */
export function findBrowserOnPath() {
  for (const dir of (process.env.PATH || "").split(path.delimiter).filter(Boolean)) {
    for (const name of PATH_BROWSERS) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

export function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      args[key] = true;
    } else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

export async function launchBrowser({ headless = true, width = 1920, height = 1080 } = {}) {
  let pw;
  try {
    pw = await import("playwright-core");
  } catch {
    try {
      pw = await import("playwright");
    } catch {
      throw new Error(
        "未找到 playwright-core 或 playwright。请在 dimillian-studio/qa 目录运行: npm install"
      );
    }
  }

  const launchOpts = {
    headless,
    args: [
      "--enable-unsafe-webgpu",
      "--use-gl=angle",
      "--ignore-gpu-blocklist",
      `--window-size=${width},${height}`,
    ],
  };

  // 顺序：环境变量 → Playwright 自带 Chromium → PATH 中的 Chromium
  const envBrowser = findBrowserFromEnv();
  let browser;
  if (envBrowser) {
    browser = await pw.chromium.launch({ ...launchOpts, executablePath: envBrowser });
  } else {
    try {
      browser = await pw.chromium.launch(launchOpts);
    } catch (err) {
      if (!/Executable doesn't exist/i.test(String(err?.message))) throw err;
      const pathBrowser = findBrowserOnPath();
      if (!pathBrowser) {
        throw new Error(
          "未找到 Chromium。请在 dimillian-studio/qa 目录运行: npm run install-browser，或用 DIMILLIAN_BROWSER 指定可执行文件。"
        );
      }
      browser = await pw.chromium.launch({ ...launchOpts, executablePath: pathBrowser });
    }
  }
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();

  const errors = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
  });

  return { browser, context, page, errors };
}

export async function waitForDimillianProbe(page, timeoutMs = 20000) {
  await page.waitForFunction(() => Boolean(window.__DIMILLIAN__), null, { timeout: timeoutMs });
  const ready = await page.evaluate((ms) => window.__DIMILLIAN__.waitReady(ms), timeoutMs);
  if (!ready) {
    throw new Error("window.__DIMILLIAN__.waitReady() 超时未就绪");
  }
}

/**
 * 纯函数：对比两块 RGBA 像素缓冲（长度相同），返回 MAE、p99、maxDiff 以及可选的放大差分 RGBA buffer。
 */
export function diffRgbaBuffers(bufA, bufB, width, height, { amplify = 8 } = {}) {
  if (bufA.length !== bufB.length) {
    throw new Error(`图像尺寸不一致: ${bufA.length} vs ${bufB.length}`);
  }
  const pixelCount = width * height;
  const diffRgba = Buffer.allocUnsafe(bufA.length);
  const hist = new Uint32Array(256);

  let sumAbs = 0;
  let maxDiff = 0;
  let changedPixels = 0;

  for (let i = 0; i < pixelCount; i += 1) {
    const o = i * 4;
    const dr = Math.abs(bufA[o] - bufB[o]);
    const dg = Math.abs(bufA[o + 1] - bufB[o + 1]);
    const db = Math.abs(bufA[o + 2] - bufB[o + 2]);
    const pxMean = (dr + dg + db) / 3;
    const pxMax = Math.max(dr, dg, db);

    sumAbs += pxMean;
    if (pxMax > maxDiff) maxDiff = pxMax;
    if (pxMax >= 4) changedPixels += 1;
    hist[pxMax] += 1;

    // 差分热力图：差异越亮越红，无差异呈暗灰
    const vis = Math.min(255, Math.round(pxMax * amplify));
    diffRgba[o] = vis;
    diffRgba[o + 1] = Math.min(255, Math.round(vis * 0.25));
    diffRgba[o + 2] = Math.min(255, Math.round(vis * 0.1));
    diffRgba[o + 3] = 255;
  }

  let acc = 0;
  const target99 = Math.floor(pixelCount * 0.99);
  let p99 = 0;
  for (let v = 0; v < 256; v += 1) {
    acc += hist[v];
    if (acc >= target99) {
      p99 = v;
      break;
    }
  }

  return {
    mae: Number((sumAbs / Math.max(1, pixelCount)).toFixed(4)),
    p99,
    maxDiff,
    changedRatio: Number((changedPixels / Math.max(1, pixelCount)).toFixed(5)),
    diffRgba,
  };
}

export async function diffPngFiles(fileA, fileB, diffOutPath = null) {
  const { PNG } = await import("pngjs");
  const pngA = PNG.sync.read(fs.readFileSync(fileA));
  const pngB = PNG.sync.read(fs.readFileSync(fileB));
  if (pngA.width !== pngB.width || pngA.height !== pngB.height) {
    throw new Error(`PNG 分辨率不一致: ${pngA.width}x${pngA.height} vs ${pngB.width}x${pngB.height}`);
  }
  const metrics = diffRgbaBuffers(pngA.data, pngB.data, pngA.width, pngA.height);
  if (diffOutPath) {
    fs.mkdirSync(path.dirname(diffOutPath), { recursive: true });
    const out = new PNG({ width: pngA.width, height: pngA.height });
    metrics.diffRgba.copy(out.data);
    fs.writeFileSync(diffOutPath, PNG.sync.write(out));
  }
  return {
    mae: metrics.mae,
    p99: metrics.p99,
    maxDiff: metrics.maxDiff,
    changedRatio: metrics.changedRatio,
  };
}

/**
 * 纯函数：分析真实操作旅程轨迹（journey_test.mjs），检测：
 * 1. 总位移距离与单步最大跳变（防止上载具/跨门瞬间坐标乱飞）；
 * 2. 是否掉出地板（y < minY）；
 * 3. 若标记为 wallTest（顶墙死按 W），断言位移极小且 footstepDelta === 0（禁止顶墙空踏步）。
 */
export function evaluateJourneySegment(samples, { maxStepJump = 2.5, minY = -5.0, wallTest = false } = {}) {
  if (!samples || samples.length < 2) {
    return { pass: false, reason: "采样点不足 2 个" };
  }
  let totalDist = 0;
  let maxJump = 0;
  let fellOut = false;
  let ungroundedCount = 0;

  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i];
    if (s.pose.y < minY) fellOut = true;
    if (s.grounded === false) ungroundedCount += 1;
    if (i > 0) {
      const p = samples[i - 1].pose;
      const c = s.pose;
      const d = Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z);
      totalDist += d;
      if (d > maxJump) maxJump = d;
    }
  }

  const footstepDelta = (samples[samples.length - 1].footstepCount ?? 0) - (samples[0].footstepCount ?? 0);
  const reasons = [];
  if (fellOut) reasons.push(`角色掉出地面 (y < ${minY})`);
  if (maxJump > maxStepJump) reasons.push(`检测到异常位置跳变 (${maxJump.toFixed(3)}m > ${maxStepJump}m)`);
  if (wallTest) {
    if (totalDist > 0.15) reasons.push(`顶墙测试位移过大 (${totalDist.toFixed(3)}m)`);
    if (footstepDelta > 0) reasons.push(`顶墙空踏步违规：静止顶墙却触发了 ${footstepDelta} 次脚步声`);
  }

  return {
    pass: reasons.length === 0,
    totalDist: Number(totalDist.toFixed(4)),
    maxJump: Number(maxJump.toFixed(4)),
    footstepDelta,
    fellOut,
    ungroundedCount,
    reasons,
  };
}

