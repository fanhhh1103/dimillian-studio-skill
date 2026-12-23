/**
 * Dimillian 3D Studio — 统一浏览器调试探针协议 (`window.__DIMILLIAN__`)
 *
 * 参考 Void Explorer + Afterlight + Dimillian 4K 游戏内摄影工具：
 * 1. 命名机位传送与 URL `?start=<view>&deterministic=1` 直达；
 * 2. 门洞/区域交界清单（供 10 微米防闪屏测试）；
 * 3. 通用渲染通道开关（G 反弹光 / F 手电 / 反射 / 体积雾 / AA / Native 4K）；
 * 4. 锁死曝光 + 电影过曝偏置控制（Exposure Bias）；
 * 5. 确定性帧冻结（自动隐藏 HUD、关闭噪点与镜头呼吸抖动）；
 * 6. 游戏内 4K 干净拍照工具（P 键一键下载无 HUD 原生分辨率 PNG + 自动复制精确机位坐标）；
 * 7. 轻量导演 HUD（H 键切换：直显真实像素尺寸、drawCalls、快捷机位、曝光微调与拍照按钮）；
 * 8. Web Audio 实机混音录制钩子 `recordAudio(ms)` 与 `footstepCount` 遥测（供 journey_test 验顶墙不空踏）。
 *
 * 零外部依赖，可直接 import 到任意 Three.js (WebGL2 / WebGPU) 项目。
 */

export interface DimillianPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
}

export interface DimillianViewSpec {
  name: string;
  room: string;
  pose: DimillianPose;
  /** 是否在 capture_views.mjs 中加拍锁曝光的反弹光 A/B 对照图 */
  compareBounce?: boolean;
  /** 额外需要拍开关 A/B 对比图的通道名（如 ["reflections", "haze", "aa"]） */
  compareToggles?: string[];
  /** 锁死曝光时的推荐 EV（可选） */
  fixedExposure?: number;
}

export interface DimillianThresholdSpec {
  name: string;
  /** 门洞中心点世界坐标（相机视线高度） */
  pos: [number, number, number];
  /** 指向 B 侧空间的单位法向量，测试器将在 pos ± 5e-6 * normal 处双向抓帧 */
  normal: [number, number, number];
  pitch?: number;
  /** 允许的最大像素平均绝对误差（0-255 空间，默认 2.5） */
  maxMae?: number;
}

export interface DimillianTelemetry {
  room: string;
  pose: DimillianPose;
  renderWidth: number;
  renderHeight: number;
  dpr: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  workerQueue: number;
  workerDiscards: number;
  /** 碰撞后真实位移触发的累计脚步数（供 journey_test 验证顶墙不空踏） */
  footstepCount: number;
  grounded: boolean;
}

export interface DimillianPhotoResult {
  filename: string;
  width: number;
  height: number;
  room: string;
  pose: DimillianPose;
  toggles: Record<string, boolean>;
  exposureBias: number;
  dataUrl: string;
}

export interface DimillianAudioCapture {
  mimeType: string;
  durationMs: number;
  base64: string;
}

export interface DimillianDebugAPI {
  version: string;
  listViews(): string[];
  getViewSpecs(): DimillianViewSpec[];
  teleport(viewName: string): Promise<void>;
  setPose(pose: DimillianPose): Promise<void>;
  listThresholds(): DimillianThresholdSpec[];
  setToggle(name: string, enabled: boolean): boolean;
  getToggles(): Record<string, boolean>;
  setFixedExposure(ev: number | null): void;
  setExposureBias(bias: number): void;
  getExposureBias(): number;
  freezeDeterministic(enabled: boolean): void;
  setHudVisible(visible: boolean): void;
  /** 游戏内 4K 拍照工具：自动隐藏 HUD、导出干净原图并复制精确机位信息 */
  captureCleanPhoto(options?: { download?: boolean; copyPose?: boolean; prefix?: string }): Promise<DimillianPhotoResult>;
  /** 录制 Web Audio 混音流（需业务引擎提供 hooks.getAudioStream，支持同步或异步 resume） */
  recordAudio(durationMs?: number): Promise<DimillianAudioCapture>;
  /** 获取同源 Web Audio MediaStream（供漫游录屏器合成音画使用） */
  getAudioStream(): Promise<MediaStream | null>;
  waitReady(timeoutMs?: number): Promise<boolean>;
  getTelemetry(): DimillianTelemetry;
}

export interface DimillianProbeHooks {
  applyPose(pose: DimillianPose): void;
  readPose(): { room: string; pose: DimillianPose };
  renderNow(): void;
  onToggle(name: string, enabled: boolean): void;
  onFixedExposure(ev: number | null): void;
  /** 可选：响应导演曝光偏置（如轻微电影过曝 +0.35 EV） */
  onExposureBias?: (bias: number) => void;
  onDeterministic(enabled: boolean): void;
  readRendererStats(): Omit<DimillianTelemetry, "room" | "pose" | "footstepCount" | "grounded"> & {
    footstepCount?: number;
    grounded?: boolean;
  };
  /** 可选：返回渲染 Canvas，用于 P 键游戏内 4K 干净拍照 */
  getCanvas?: () => HTMLCanvasElement | null;
  /** 可选：小窗口按 P 拍照时瞬切真 4K 渲染尺寸并在拍完后无感恢复原视口 */
  photoSize?: (enabled: boolean) => void;
  /** 可选：返回 Web Audio Master 节点的 MediaStream（支持异步 AudioContext.resume()） */
  getAudioStream?: () => MediaStream | Promise<MediaStream | null> | null;
  isReady?: () => boolean;
}

const DEFAULT_TOGGLES: Record<string, boolean> = {
  bouncedLight: true,
  flashlight: false,
  reflections: true,
  haze: true,
  grain: true,
  cameraMotion: true,
  aa: true,
  nativeResolution: true,
};

function nextFrames(count = 2): Promise<void> {
  return new Promise((resolve) => {
    let left = Math.max(1, count);
    const step = () => {
      left -= 1;
      if (left <= 0) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function mountDirectorHud(api: DimillianDebugAPI, views: DimillianViewSpec[]): {
  setVisible: (v: boolean) => void;
  isVisible: () => boolean;
  flashToast: (msg: string) => void;
  refresh: () => void;
} | null {
  if (typeof document === "undefined") return null;

  const panel = document.createElement("div");
  panel.id = "dimillian-director-hud";
  panel.style.cssText = [
    "position:fixed",
    "top:12px",
    "right:12px",
    "z-index:99999",
    "width:272px",
    "padding:10px 12px",
    "border-radius:10px",
    "background:rgba(12,14,18,0.82)",
    "backdrop-filter:blur(8px)",
    "color:#eef2f7",
    "font:12px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace",
    "box-shadow:0 8px 24px rgba(0,0,0,0.45)",
    "border:1px solid rgba(255,255,255,0.12)",
    "user-select:none",
  ].join(";");

  const statsEl = document.createElement("div");
  statsEl.style.cssText = "margin-bottom:8px;white-space:pre-line;color:#9fd3ff;";

  const viewSelect = document.createElement("select");
  viewSelect.style.cssText =
    "width:100%;margin-bottom:8px;padding:4px 6px;border-radius:6px;background:#1b2029;color:#fff;border:1px solid #353f52;";
  for (const v of views) {
    const opt = document.createElement("option");
    opt.value = v.name;
    opt.textContent = `${v.name} (${v.room})`;
    viewSelect.appendChild(opt);
  }
  viewSelect.addEventListener("change", () => {
    void api.teleport(viewSelect.value);
  });

  const toggleGrid = document.createElement("div");
  toggleGrid.style.cssText = "display:grid;grid-template-columns:1fr 1fr;gap:4px;margin-bottom:8px;";
  const toggleButtons = new Map<string, HTMLButtonElement>();
  for (const [key, label] of [
    ["bouncedLight", "GI Bounce (G)"],
    ["flashlight", "Flashlight (F)"],
    ["reflections", "Reflections"],
    ["haze", "Volumetric Haze"],
    ["aa", "AA / Temporal"],
    ["nativeResolution", "Native Res"],
  ]) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.style.cssText =
      "padding:4px 6px;border-radius:6px;border:1px solid rgba(255,255,255,0.16);cursor:pointer;font:11px ui-monospace,monospace;text-align:left;";
    btn.addEventListener("click", () => {
      const cur = api.getToggles()[key];
      api.setToggle(key, !cur);
      refresh();
    });
    btn.dataset.label = label;
    toggleButtons.set(key, btn);
    toggleGrid.appendChild(btn);
  }

  const expRow = document.createElement("div");
  expRow.style.cssText = "display:flex;align-items:center;gap:6px;margin-bottom:8px;";
  const expLabel = document.createElement("span");
  expLabel.textContent = "Exp +0.00";
  const expSlider = document.createElement("input");
  expSlider.type = "range";
  expSlider.min = "-1.5";
  expSlider.max = "1.5";
  expSlider.step = "0.05";
  expSlider.value = "0";
  expSlider.style.flex = "1";
  expSlider.addEventListener("input", () => {
    const v = Number(expSlider.value);
    api.setExposureBias(v);
    expLabel.textContent = `Exp ${v >= 0 ? "+" : ""}${v.toFixed(2)}`;
  });
  expRow.append(expLabel, expSlider);

  const photoBtn = document.createElement("button");
  photoBtn.type = "button";
  photoBtn.textContent = "4K Clean Photo + Copy Pose (P)";
  photoBtn.style.cssText =
    "width:100%;padding:6px 8px;border-radius:6px;border:none;background:#2f7cf6;color:#fff;font:11px ui-monospace,monospace;cursor:pointer;font-weight:600;";
  photoBtn.addEventListener("click", () => {
    void api.captureCleanPhoto({ download: true, copyPose: true });
  });

  const hint = document.createElement("div");
  hint.textContent = "H: Toggle HUD · G: Bounce · F: Light · P: Photo";
  hint.style.cssText = "margin-top:6px;font-size:10px;color:#8e9ab0;";

  const toast = document.createElement("div");
  toast.style.cssText =
    "position:fixed;bottom:16px;right:16px;z-index:100000;padding:7px 11px;border-radius:8px;background:rgba(15,20,28,0.9);color:#b7f0c8;font:12px ui-monospace,monospace;display:none;";

  panel.append(statsEl, viewSelect, toggleGrid, expRow, photoBtn, hint);
  document.body.append(panel, toast);

  let visible = true;
  let toastTimer: number | null = null;

  const refresh = () => {
    if (!visible) return;
    const t = api.getTelemetry();
    const tg = api.getToggles();
    statsEl.textContent =
      `ROOM: ${t.room} | ${t.renderWidth}x${t.renderHeight} (dpr ${t.dpr})\n` +
      `DRAW: ${t.drawCalls} | TRIS: ${t.triangles.toLocaleString()} | STEPS: ${t.footstepCount}\n` +
      `POSE: (${t.pose.x.toFixed(2)}, ${t.pose.y.toFixed(2)}, ${t.pose.z.toFixed(2)})`;
    for (const [k, btn] of toggleButtons) {
      const on = Boolean(tg[k]);
      btn.textContent = `${on ? "●" : "○"} ${btn.dataset.label}`;
      btn.style.background = on ? "rgba(46,160,96,0.28)" : "rgba(255,255,255,0.06)";
      btn.style.color = on ? "#d5ffe3" : "#9aa4b5";
    }
  };

  const timer = window.setInterval(refresh, 400);
  panel.addEventListener("remove", () => window.clearInterval(timer));
  refresh();

  return {
    setVisible(v: boolean) {
      visible = v;
      panel.style.display = v ? "block" : "none";
      if (v) refresh();
    },
    isVisible: () => visible,
    flashToast(msg: string) {
      toast.textContent = msg;
      toast.style.display = "block";
      if (toastTimer !== null) window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => {
        toast.style.display = "none";
      }, 2200);
    },
    refresh,
  };
}

export function attachDimillianProbe(options: {
  views: DimillianViewSpec[];
  thresholds: DimillianThresholdSpec[];
  hooks: DimillianProbeHooks;
  bindHotkeys?: boolean;
  enableHud?: boolean;
}): DimillianDebugAPI {
  const viewsByName = new Map<string, DimillianViewSpec>();
  for (const v of options.views) viewsByName.set(v.name, v);

  const toggles: Record<string, boolean> = { ...DEFAULT_TOGGLES };
  const { hooks } = options;
  let exposureBias = 0;
  let hudHandle: ReturnType<typeof mountDirectorHud> = null;

  const setToggle = (name: string, enabled: boolean): boolean => {
    toggles[name] = Boolean(enabled);
    hooks.onToggle(name, toggles[name]);
    hooks.renderNow();
    hudHandle?.refresh();
    return toggles[name];
  };

  const api: DimillianDebugAPI = {
    version: "0.1.0",
    listViews: () => options.views.map((v) => v.name),
    getViewSpecs: () => options.views.map((v) => ({ ...v, pose: { ...v.pose } })),
    async teleport(viewName: string) {
      const target = viewsByName.get(viewName);
      if (!target) {
        throw new Error(`[dimillian-probe] Unknown view: "${viewName}". Available: ${[...viewsByName.keys()].join(", ")}`);
      }
      hooks.applyPose(target.pose);
      hooks.renderNow();
      await nextFrames(2);
      hudHandle?.refresh();
    },
    async setPose(pose: DimillianPose) {
      hooks.applyPose(pose);
      hooks.renderNow();
      await nextFrames(2);
    },
    listThresholds: () => options.thresholds.map((t) => ({ ...t })),
    setToggle,
    getToggles: () => ({ ...toggles }),
    setFixedExposure(ev: number | null) {
      hooks.onFixedExposure(ev);
      hooks.renderNow();
    },
    setExposureBias(bias: number) {
      exposureBias = Number(bias) || 0;
      hooks.onExposureBias?.(exposureBias);
      hooks.renderNow();
    },
    getExposureBias: () => exposureBias,
    freezeDeterministic(enabled: boolean) {
      toggles.grain = !enabled;
      toggles.cameraMotion = !enabled;
      hooks.onToggle("grain", toggles.grain);
      hooks.onToggle("cameraMotion", toggles.cameraMotion);
      hooks.onDeterministic(enabled);
      if (enabled) hudHandle?.setVisible(false);
      hooks.renderNow();
    },
    setHudVisible(visible: boolean) {
      hudHandle?.setVisible(visible);
    },
    async captureCleanPhoto({ download = false, copyPose = false, prefix = "dimillian" } = {}) {
      const prevHud = hudHandle?.isVisible() ?? false;
      hudHandle?.setVisible(false);
      hooks.photoSize?.(true);
      hooks.renderNow();
      await nextFrames(1);

      try {
        const canvas =
          hooks.getCanvas?.() ??
          (typeof document !== "undefined" ? (document.querySelector("canvas") as HTMLCanvasElement | null) : null);
        if (!canvas) {
          throw new Error("[dimillian-probe] captureCleanPhoto: 未找到渲染 canvas");
        }

        const dataUrl = canvas.toDataURL("image/png");
        const telemetry = api.getTelemetry();
        const filename = `${prefix}_${telemetry.room}_${telemetry.renderWidth}x${telemetry.renderHeight}.png`;
        const result: DimillianPhotoResult = {
          filename,
          width: telemetry.renderWidth,
          height: telemetry.renderHeight,
          room: telemetry.room,
          pose: telemetry.pose,
          toggles: { ...toggles },
          exposureBias,
          dataUrl,
        };

        if (download && typeof document !== "undefined") {
          const a = document.createElement("a");
          a.href = dataUrl;
          a.download = filename;
          a.click();
        }
        if (copyPose && typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
          const poseNote = JSON.stringify({ room: telemetry.room, pose: telemetry.pose, exposureBias, toggles });
          await navigator.clipboard.writeText(poseNote).catch(() => {});
        }

        hudHandle?.flashToast(`Saved ${filename} (pose copied)`);
        return result;
      } finally {
        hooks.photoSize?.(false);
        hooks.renderNow();
        if (prevHud) hudHandle?.setVisible(true);
      }
    },
    async getAudioStream() {
      const stream = await hooks.getAudioStream?.();
      return stream ?? null;
    },
    async recordAudio(durationMs = 6000) {
      const stream = await api.getAudioStream();
      if (!stream) {
        throw new Error("[dimillian-probe] hooks.getAudioStream 未提供 Web Audio MediaStream");
      }
      if (typeof MediaRecorder === "undefined") {
        throw new Error("[dimillian-probe] 当前浏览器不支持 MediaRecorder");
      }
      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : "audio/webm";
      const chunks: Blob[] = [];
      const rec = new MediaRecorder(stream, { mimeType });

      const done = new Promise<DimillianAudioCapture>((resolve, reject) => {
        rec.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };
        rec.onerror = (ev) => reject(ev);
        rec.onstop = async () => {
          const blob = new Blob(chunks, { type: mimeType });
          const buf = await blob.arrayBuffer();
          resolve({
            mimeType,
            durationMs,
            base64: arrayBufferToBase64(buf),
          });
        };
      });

      rec.start();
      await new Promise((r) => setTimeout(r, durationMs));
      rec.stop();
      return done;
    },
    async waitReady(timeoutMs = 15000) {
      const start = performance.now();
      while (performance.now() - start < timeoutMs) {
        if (!hooks.isReady || hooks.isReady()) {
          await nextFrames(2);
          return true;
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      return false;
    },
    getTelemetry(): DimillianTelemetry {
      const { room, pose } = hooks.readPose();
      const stats = hooks.readRendererStats();
      return {
        room,
        pose,
        renderWidth: stats.renderWidth,
        renderHeight: stats.renderHeight,
        dpr: stats.dpr,
        drawCalls: stats.drawCalls,
        triangles: stats.triangles,
        geometries: stats.geometries,
        textures: stats.textures,
        workerQueue: stats.workerQueue,
        workerDiscards: stats.workerDiscards,
        footstepCount: stats.footstepCount ?? 0,
        grounded: stats.grounded ?? true,
      };
    },
  };

  const globalWin = globalThis as unknown as {
    __DIMILLIAN__?: DimillianDebugAPI;
    location?: { search: string };
    addEventListener?: Window["addEventListener"];
  };
  globalWin.__DIMILLIAN__ = api;

  if (options.enableHud !== false) {
    hudHandle = mountDirectorHud(api, options.views);
  }

  // 解析 URL 参数：?start=<viewName>&deterministic=1&hud=0
  if (globalWin.location?.search) {
    const params = new URLSearchParams(globalWin.location.search);
    const startView = params.get("start");
    if (startView && viewsByName.has(startView)) {
      void api.teleport(startView);
    }
    if (params.get("deterministic") === "1") {
      api.freezeDeterministic(true);
    }
    if (params.get("hud") === "0") {
      hudHandle?.setVisible(false);
    }
  }

  // 导演快捷键：G 切换反弹光 / F 切换手电 / H 开关导演 HUD / P 一键 4K 干净拍照
  if (options.bindHotkeys !== false && globalWin.addEventListener) {
    globalWin.addEventListener("keydown", (e: Event) => {
      const ke = e as KeyboardEvent;
      if (ke.repeat || ke.metaKey || ke.ctrlKey || ke.altKey) return;
      const key = ke.key.toLowerCase();
      if (key === "g") setToggle("bouncedLight", !toggles.bouncedLight);
      else if (key === "f") setToggle("flashlight", !toggles.flashlight);
      else if (key === "h" && hudHandle) hudHandle.setVisible(!hudHandle.isVisible());
      else if (key === "p") void api.captureCleanPhoto({ download: true, copyPose: true });
    });
  }

  return api;
}
