# 调试探针合约与多模态硬门禁手册（Debug & QA）

Dimillian 工作流最核心的工程护城河：**让 AI 能自己传送机位、自己开关通道、自己量 10 微米门框差分、自己采样 90 帧性能、自己听实机录音调混音**，彻底告别“靠猜修渲染 Bug”。

---

## 1. 统一调试探针合约 `window.__DIMILLIAN__`

任何项目在 Phase 2（28 分钟灰盒阶段）必须接入 `dimillian-studio/probe/dimillian-probe.ts`，把对象挂载到 `window.__DIMILLIAN__`，对外暴露以下标准方法：

```ts
export interface DimillianDebugAPI {
  version: string;
  /** 返回所有命名测试机位（含开场、脚下、背光墙、各房间入口） */
  listViews(): string[];
  /** 瞬间传送到指定命名机位，并等待一帧渲染就绪 */
  teleport(viewName: string): Promise<void>;
  /** 按精确世界坐标与欧拉角设置相机（供 10µm 门框测试与截图反推） */
  setPose(pose: { x: number; y: number; z: number; yaw: number; pitch: number }): Promise<void>;
  /** 返回所有门洞/区域交界清单（供 threshold_test.mjs 自动巡检） */
  listThresholds(): Array<{
    name: string;
    pos: [number, number, number];
    normal: [number, number, number]; // 指向 B 室的单位法向量
    pitch?: number;
  }>;
  /** 开关渲染特性，返回生效状态 */
  setToggle(name: string, enabled: boolean): boolean;
  getToggles(): Record<string, boolean>;
  /** 锁死曝光值（null 表示恢复自动曝光），拍反弹光对比图必用 */
  setFixedExposure(ev: number | null): void;
  /** 导演曝光偏置（支持适度电影过曝高光） */
  setExposureBias(bias: number): void;
  /** 冻结噪点/呼吸抖动/随机微粒，自动隐藏导演 HUD，确保确定性帧输出 */
  freezeDeterministic(enabled: boolean): void;
  setHudVisible(visible: boolean): void;
  /** 游戏内 4K 拍照工具（P 键触发）：自动隐藏 HUD 导出干净原图并复制精确机位坐标 */
  captureCleanPhoto(options?: { download?: boolean; copyPose?: boolean }): Promise<unknown>;
  /** 录制浏览器 Web Audio Master 混音流（供 record_audio.mjs 落盘听感验片） */
  recordAudio(durationMs?: number): Promise<{ mimeType: string; durationMs: number; base64: string }>;
  /** 等待地形/资源/烘焙贴图全部加载就绪 */
  waitReady(timeoutMs?: number): Promise<boolean>;
  /** 实时读取渲染器、流式任务与碰撞脚步硬指标 */
  getTelemetry(): {
    room: string;
    pose: { x: number; y: number; z: number; yaw: number; pitch: number };
    renderWidth: number;
    renderHeight: number;
    dpr: number;
    drawCalls: number;
    triangles: number;
    geometries: number;
    textures: number;
    workerQueue?: number;
    workerDiscards?: number;
    footstepCount: number;
    grounded: boolean;
  };
}
```

### URL 直达与导演快捷键约定
- URL 参数：`?start=<viewName>`、`?deterministic=1`、`?hud=0`。
- 浏览器内导演快捷键：`G` 开关间接反弹光、`F` 开关手电、`H` 开关导演 HUD（直显真实像素尺寸如 `3840×2160`、曝光偏置与机位下拉）、**`P` 一键拍无 HUD 4K 干净照片并复制精确机位坐标**。

---

## 2. 用户截图排障铁律（Screenshot + Motion → Root Cause + Regression）

当用户在浏览器里逛场景并丢来一句模糊吐槽（如“湿地板上有奇怪黑方块”“进出门灯光会闪”“手电照穿了隔壁墙”）：

1. **补齐三要素**：
   - 截图本身（通过地标如暖气片/门框/海报反推精确机位）；
   - **怎么走的**（例如“正往门洞里外反复跨步”“低头横移”）；
   - **朝哪看的**（正面进 / 背面退）。
2. **先查图形学根因，严禁头痛医头**：
   - 地板反光出现整齐方块 → 优先查 **Z-fighting（基层与表层等高深度冲突）**，别瞎调灯光；
   - 进出走廊瞬间闪屏 → 优先查 **房间可见性裁剪（尤其地板下虚拟镜像反射相机的门洞裁剪下沿）** 与 **跨房间体积雾射线距离跳变**；
   - 新房间手电反弹光穿墙 → 查 **手电单次反弹遮挡列表是否漏注册了新翼墙体**；
   - 靠近星球/大地块瞬间变透明 → 查 **LOD 父子交接是否没等全部分裂块就绪就提前隐藏了父网格**。
3. **修完必须沉淀永久防回归用例**：
   - 把触发该 Bug 的机位或门框注册进 `listViews()` / `listThresholds()`，让后续每次 `capture_views.mjs` 与 `threshold_test.mjs` 永久看门。

---

## 3. 自动化门禁四件套 + 音频录制器（`dimillian-studio/qa/`）

### 3.1 `capture_views.mjs` — 锚点对照 & 通用通道隔离 A/B
- 遍历 `listViews()`，开启 `freezeDeterministic(true)` 并隐藏 HUD，输出全机位 PNG；
- 支持 `--ab-toggle bouncedLight,reflections,haze,aa`（以及机位 `compareToggles`）在**锁死固定曝光**下拍任意通道的 `on` vs `off` + 差分热力图，直观隔离定位某层效果是否生效或导致穿帮。

### 3.2 `threshold_test.mjs` — 10 微米门框防闪屏测试（Afterlight 绝招）
- 遍历 `listThresholds()` 中所有门洞与区域交界点；
- 开启 `freezeDeterministic(true)`（关掉胶片噪点与镜头呼吸抖动）；
- 将相机分别置于门框正反两侧相距仅 **`10 微米`（`±5e-6` 米）** 的位置，**面朝正向测一组、转身 180° 反向再测一组**；
- 逐像素计算平均绝对误差（MAE）与 99 分位最大通道跳变：两侧相距 10 微米的画面几乎必须完全一致，超阈值立刻报 `FAIL` 并输出差分热力图。

### 3.3 `journey_test.mjs` — 真实操控旅程测试（Void Explorer 绝招）
- **瞬移不能替代真实走一遍**：用真实键盘输入驱动行走、平移、穿门与顶墙测试；
- 连续采样轨迹，断言：**不掉出地板（`y >= -5`）、无异常坐标瞬移跳变、且顶墙死按前进键时 `footstepCount` 增量必须严格为 `0`**（严防 Bodycam 顶墙空踏步）。

### 3.4 `perf_probe.mjs` — 90 帧分位性能与调度采样
- 在每个重点机位或自动巡航路径上连续采样 **90 帧 `requestAnimationFrame` 间隔**；
- 输出 `avg / p50 / p95 / p99` 帧耗时、`drawCalls`、`triangles`、`geometries`、`textures`、`workerDiscards` 与 `renderWidth × renderHeight`；
- 支持 `--baseline <prev.json>` 输出直观的前后对比表。

---

## 4. 实机 Web Audio 混音直录与听感验收（`record_audio.mjs`）

当实机散步时觉得“脚步声盖过机器声”或“混响断层”：
1. 直接运行 `node dimillian-studio/qa/record_audio.mjs --url <URL> --out <RUN>/walk_mix.wav --duration-ms 8000 --walk`；
   - 脚本会自动点击 canvas 解锁 Web Audio、边模拟真实走动边录制浏览器 Master 音频流，并用本机 `ffmpeg` 转为标准 48kHz `.wav`；
2. 将 `.wav` 直接喂给 `dimillian-art-audio`（或带音频理解的多模态模型）**亲耳听一遍**，指出具体哪几秒脚步压过环境机械声、哪个门洞混响切得太生硬；
3. 按实测反馈微调 Web Audio Gain / Convolver / 滤波曲线，再跑一次 `record_audio.mjs` 复听确认。
