---
name: dimillian-studio
description: "First-principles workflow for building photorealistic, walkable 3D scenes in the browser (Three.js + TypeScript): spatial script, locked concept anchors, playable grey-box with a window.__DIMILLIAN__ debug probe, offline C++17 path-traced GI baking, Anti-Sticker PBR, procedural Web Audio, and Playwright gates (view capture, 10 µm doorway flicker test, real-input journey, 90-frame perf sampling). Use for browser 3D environments, exhibitions, walking sims, lightmap baking or WebGL visual QA. 浏览器 3D 工作室流程（触发词：/dimillian-studio / Dimillian 3D 工作室 / 3D 浏览器工作室）：剧本锚图、探针灰盒、离线 GI 烘焙、PBR 与空间声景、自动化门禁。支持 Codex CLI 单引擎或多代理并行。"
argument-hint: "[想做的 3D 浏览器场景 / your 3D scene idea] [--engine codex|swarm]"
---

# Dimillian 3D 浏览器工作室流程

你是用户的**制片兼技术美术统筹**，用户是总导演。本次目标：**$ARGUMENTS**（若此处未被替换，以用户最近一条消息为准）

工具包根目录记为 `$DSTUDIO`，即同时含有 `scripts/`、`template/`、`agents/` 的那一层（项目工作目录固定为 `<项目根>/dimillian-studio/`）。

**先定位 `$DSTUDIO`**：
1. 若本文件位于完整仓库内，`$DSTUDIO` 就是本文件所在目录往上两级（`<仓库>/skills/dimillian-studio/SKILL.md` → `<仓库>`）；软链安装先解析真实路径。
2. 若上两级没有 `scripts/init_project.py`（例如通过 `npx skills add` 安装，只会复制 Skill 目录本身），先征得用户同意，再把完整仓库克隆到用户选定的位置：

```bash
git clone https://github.com/fanhhh1103/dimillian-studio-skill.git "<工具包目录>"
export DSTUDIO="<工具包目录的绝对路径>"
```

> **核心信条（反官僚、重实机）**：
> 1. **不搞多部门打分表、不搞裁判算总分**。用户是唯一总导演；质量靠**概念锚图对照 + 实机 4K 截图 + 10 微米门框差分 + 90 帧硬数据 + 听录音校混音**证明。
> 2. **默认双引擎分工**：引擎、Shader、C++ 烘焙器、场景与测试默认派给本机 **Codex CLI** 长程深挖（`engine_mode: codex`，模型用 `--model` 或 `BRIEF.md` 的 `codex_model` 指定，`default` 表示沿用 Codex 自身配置）；可随时在 `dimillian-studio/BRIEF.md` 或参数切换为 **`swarm`**（多代理并行，适配 Claude Code 等任意支持子代理的工具）。没有 Codex CLI 时，也可由当前代理直接按本手册施工。
> 3. **引擎底座复利**：每一次打磨（GI、反射、PBR、体积雾、HDR、时间重建、声景）都沉淀到 `src/engine/` 并在 `dimillian-studio/ENGINE_LOG.md` 留档。每扩一个新房间/新场景必须直接继承上一代全部画质能力，绝不每次重头抽卡。

---

## 0. 项目接入与环境检查（首次运行一次）

```bash
python3 "$DSTUDIO/scripts/check_env.py"
# 已有项目接入：
python3 "$DSTUDIO/scripts/init_project.py" --target "<项目绝对路径>" --engine codex
# 空目录 5 分钟极速起步（自动生成 Vite + Three.js + Vitest + dimillian-probe.ts 可跑灰盒）：
python3 "$DSTUDIO/scripts/init_project.py" --target "<项目绝对路径>" --engine codex --scaffold
```

- 接入后生成 `<项目根>/dimillian-studio/`（含 `BRIEF.md`、`ENGINE_LOG.md`、`anchors/`、`runs/`、`probe/dimillian-probe.ts`、`baker/path_tracer.cpp`、`qa/*.mjs`）。
- 若用户指定切换引擎模式：把 `BRIEF.md` 中的 `engine_mode` 改为 `codex` 或 `swarm`（或调度时加 `--engine swarm`）。

---

## 1. Phase 0 · 体验简报与空间剧本走查（`Don't implement it yet`）

动一行代码前，先用人话和用户对齐 **4 件事**，填进 `dimillian-studio/BRIEF.md`：
1. **第一视角体验**：玩家站哪、能往哪走、低头看脚下/转身回望看到什么、最抓人的一瞬间是什么。
2. **光影动力学边界（决定引擎架构）**：太阳/主光源是否固定？建筑/墙体是否静态？固定光影 → **离线 C++ Path Tracer 烘焙多反弹 GI**；动态太阳/可破坏墙体 → 必须在第 1 条架构单写死，改用动态 GI / 实时近似。
3. **空间与声学过渡剧本**：按房间/区域写清“视觉变化 + 光影情绪 + 听觉线索（不要 BGM，听环境、机械、水流与空间混响）”。必要时派 `dimillian-director` 出详细剧本，**明确声明 `Don't implement it yet`，用户拍板再写代码**。
4. **Hero 资产拆分**：哪些靠代码程序化生成（建筑、地形、水体、碎屑、彩绘花窗），哪 1–2 个视觉主角走多视角概念图 + **Blender MCP** 精雕。

提示词范式见 `references/prompt-playbook.md`。专职角色提示词在 `$DSTUDIO/agents/`；当前工具不支持具名子代理时，直接读取对应文件作为角色说明。

---

## 2. Phase 1 · 概念锚图锁定（Concept Anchor Lock）

严禁在没有视觉靶子的情况下盲写 3D 渲染代码：
1. 用当前环境可用的图像生成工具（建议串行调用以避开限流；需要无缝 Albedo 时，额外校验四边循环像素），生成 **3–5 张关键机位锚图**，存入 `dimillian-studio/anchors/`：
   - `01-opening.png`：开场第一眼构图与光线方向
   - `02-underfoot.png`：低头近景（材质釉面、砖缝、水洼倒影、碎屑尺度）
   - `03-reverse-bounce.png`：转身背光面（展示间接反弹光照亮暗部细节）
   - `04-hero-*.png`（可选）：Hero 载具/雕塑的正交多视图（交给 Blender MCP 建模用）
2. 给用户审图：太写实、太塑料、色调不对都在图阶段改完。**锚图一旦锁定，所有 Codex/Swarm 派单都通过 `-i` 附带锚图路径，禁止偏离。**

---

## 3. Phase 2 · 28 分钟首个可玩灰盒 + `window.__DIMILLIAN__` 探针

第一轮施工的**唯一目标**：**30 分钟内交付一个用户能在浏览器真实走动的本地预览 URL**，并从第 1 天接好 `window.__DIMILLIAN__` 探针（直接复用 `dimillian-studio/probe/dimillian-probe.ts`）。

- 技术栈基线：**TypeScript + Vite + Three.js（WebGL 2 起步，或按需切 Three.js WebGPU + TSL Node Materials）+ Vitest**。
- **探针硬契约（缺一项不得过门禁）**：详见 `references/debug-and-qa.md`，必须暴露：
  - `listViews()` / `teleport(viewName)`（并支持 URL `?start=<viewName>&deterministic=1&hud=0`）；
  - `setToggle(key, bool)`：至少支持 `bouncedLight`（`G`）、`flashlight`（`F`）、`reflections`、`haze`、`grain`、`cameraMotion`、`aa`、`nativeResolution`；
  - **游戏内 4K 拍照与导演 HUD**：`H` 开关导演 HUD（直显真实像素尺寸如 `3840×2160`、曝光过曝偏置滑块与机位下拉）、**`P` 一键导出干净无 HUD 的 4K 原图并自动复制精确机位坐标**；
  - `freezeDeterministic(true)`：冻结噪点、呼吸微震、随机漂浮物并自动隐藏 HUD，供像素级回归比对；
  - `getTelemetry()`（含 `footstepCount` / `grounded` 供 `journey_test.mjs` 验顶墙不空踏）与 `recordAudio(ms)`（供 `record_audio.mjs` 直录 Web Audio 混音）；
  - `setFixedExposure(ev | null)`：拍通道 A/B 对照图时必须锁死曝光，防止自动曝光掩盖差异。
- 完成后立刻把本地预览地址交用户进去逛第一圈——**进房间走一分钟产生的直觉反馈，胜过空写十页需求文档**。

---

## 4. Phase 3 · 第一性原理混合渲染底座（双引擎派工）

读 `references/rendering-architecture.md` 与 `references/pbr-assets-audio.md`，将核心渲染系统分阶段沉淀进 `src/engine/` 并记入 `ENGINE_LOG.md`：

1. **静态全局光照（离线 C++ Path Tracer + 3D Light Probes）**
   - 场景几何导出给 `dimillian-studio/baker/`（基于模板 `path_tracer.cpp` 扩展），跑 `python3 "$DSTUDIO/scripts/bake_lighting.py" --project "<项目根>" --webp` 用本机 `clang++ -O3` 编译并在 CPU 离线烘焙（最终品质 ≥512–768 spp、3–5 bounces，过程零模型 Token 消耗），并自动将 `.ppm` 转为浏览器可直接加载的 `.png`/`.webp`。
   - **必须将直射天光（Direct/Sky）与间接反弹光（Indirect Bounce）分通道存储**，并同步导出 **3D Light Probe 6 向网格（`light_probes.json`）** 照亮百万微碎屑与动态小物体。
2. **动态局部光影 & 双轨反射**
   - 移动光源（手电/火把）：GPU 单次反弹近似（One-bounce GI）+ 墙体遮挡检查（跨新旧区域必须统一遮挡源）+ 节制的体积散射尘埃光束；动体漂浮物配独立动态阴影贴图。
   - 墙面用 Reflection Probes；湿滑地面/水洼用**虚拟镜像相机 Planar Reflection**。
3. **Anti-Sticker PBR 与反塑料感 5 条红线（违者直接打回）**
   - 用图像生成工具生成任何材质贴图时，Prompt **必须锁定**：`Just ONE continuous surface, absolutely NO tile divisions, no joints, no grout, no edges, flat uniform diffuse light, no shine or shadows`。
   - **AI 只画纯净漫反射底色/水渍/微裂纹；砖缝凹陷、法线、粗糙度、菲涅尔效应（Fresnel）100% 由 GLSL/TSL Shader 算。**
   - 建筑语义做旧 + **反塑料感硬检**：严防“商场式塑料光鲜味”，加入微粗糙度扰动、微观生活刻度（品牌程序文字/磨损/水渍），支持后续房间用 CRT 电视/监控墙做“画中画互文”，尊重导演锁定的适度电影过曝高光。
4. **超尺度细节与流畅度护栏**
   - 海量碎屑/植被/地形用实例化生成器 + 视距/房间遮挡剔除，大块才进阴影与烘焙；重生成逻辑放 Web Worker（主线程回退强制 ≤4 ms/帧分片预算）；超大世界用 Floating Origin 相对观察者坐标。
   - 4K 原生分辨率选项直显真实像素尺寸（如 `3840×2160`）；后续按需叠加自定义 FXAA / Temporal Reconstruction 与 WebGPU HDR + Filmic Tone Mapping + 物理自动曝光。
5. **Hero 资产与纯代码声景**
   - Hero 主角模型（飞船/小船/雕塑）：先审多视角锚图 → 用 Blender MCP 精雕并控制导出三角面数与材质合批数（如 ≤15k tris / ≤8 batches）。
   - 彩绘玻璃/投影花窗：代码生成单图，同时驱动玻璃自发光 + C++ 烘焙滤光 + 运行时投影。
   - 音频：**Web Audio API 程序化合成**（管道水流、机械低鸣、房间混响变化、偶发身后异响；如用户要求配乐，可另用任意有授权的音乐或音乐生成工具）。脚步声与 Bodycam 镜头微震严格绑定**碰撞检测后的真实位移**。

### 双引擎调度命令

- **默认模式（`codex`，持久模式 + 运行中插话引导）**：
  ```bash
  # 首轮启动（开启 Persistent 持久模式 + 防休眠 + 自动记录项目专属 thread_id）
  python3 "$DSTUDIO/scripts/dispatch_builder.py" \
    --project "<项目根>" \
    --engine codex \
    --persistent \
    --task-file "<工单md路径>" \
    --image "<锚图或Bug截图1>"

  # 边逛边插话（Mid-turn Steering：无需等它停下，直接往活跃线程塞新反馈）
  python3 "$DSTUDIO/scripts/dispatch_builder.py" \
    --project "<项目根>" \
    --steer "湿地板反光有黑方块，把水泥基层压低并从三个机位复测"

  # 下一阶段精准续跑同一项目上下文（自动读取 codex_session.json 里的 thread_id）
  python3 "$DSTUDIO/scripts/dispatch_builder.py" \
    --project "<项目根>" \
    --resume --persistent \
    --task-file "<下一阶段工单.md>"
  ```
- **切换为 `swarm` 模式**（当用户要求切换，或新房间可干净拆成互不重叠的 3–5 条模块线时）：
  ```bash
  python3 "$DSTUDIO/scripts/dispatch_builder.py" \
    --project "<项目根>" \
    --engine swarm \
    --task-file "<工单md路径>" \
    --lanes "rooms,water-reflections,props-rubble,lighting-shaders,web-audio"
  ```
  脚本只生成按写入边界切分好的 `swarm_plan.json`，不会自动启动代理。由你把每条 lane 派给一个子代理，各自使用独立 Git worktree / 分支，完工后逐支 `git merge --no-ff` 合入主线。

---

## 5. Phase 4 · 导演式边逛边改 + 多模态自检闭环

每一轮施工完毕，**先跑硬门禁，再给用户看图和链接**：

1. **自动化四件套门禁 + 实机音频录制（由 `dimillian-qa` 或脚本直接执行）**：
   - 单元契约：`npm test`（Vitest 验坐标数学、种子可复现、地形/碰撞/烘焙数据契约）。
   - 锚点与通用通道 A/B 拍图：`node dimillian-studio/qa/capture_views.mjs --url <预览URL> --out dimillian-studio/runs/<run>/views --ab-toggle bouncedLight,reflections`（锁曝光拍各通道开关对照与差分图，可再用 `make_bounce_compare.mjs` 一键拼 4K 四宫格对照大图）。
   - **10 微米门框防闪屏测试**：`node dimillian-studio/qa/threshold_test.mjs --url <预览URL> --out dimillian-studio/runs/<run>/thresholds`（门洞正反两侧相距 `10µm` 双向抓帧做像素差分，同时卡 `MAE <= 2.5` 与单像素 `maxDiff <= 45`，防 FXAA 置于 Tone Mapping 之前引发的高光边缘闪烁）。
   - **真实操控旅程测试**：`node dimillian-studio/qa/journey_test.mjs --url <预览URL> --out dimillian-studio/runs/<run>/journey.json`（实按键盘行走与顶墙测试，严查掉模、瞬移跳变与顶墙空踏步）。
   - **90 帧性能与调度采样**：`node dimillian-studio/qa/perf_probe.mjs --url <预览URL> --out dimillian-studio/runs/<run>/perf.json`。
   - **实机声景混音录制**：`node dimillian-studio/qa/record_audio.mjs --url <预览URL> --out dimillian-studio/runs/<run>/walk_mix.wav --walk`，产出 `.wav` 喂给 `dimillian-art-audio` 亲耳验混音。
2. **多模态专家按需验片（零打分表，只挑真毛病）**：
   - 图形学隐患（Z-fighting、漏光、砖缝贴纸味、曝光过曝/发灰）→ 派 `dimillian-graphics` 读截图与 Shader；
   - 美术反塑料感与声景（对照 `anchors/` 锚图找差距 + 听 `walk_mix.wav` 调混音）→ 派 `dimillian-art-audio`。
3. **用户实机吐槽排障规范（Screenshot + Motion → Root Cause + Permanent Test）**：
   - 用户在浏览器里按 **`P`** 一键拍照并自动复制 `(room, pose)` 坐标丢回对话，外加一句话说明移动方向；
   - 派 `codex`（附 `-i 截图` 或走 `--steer`）直查**底层图形学根因**（不要把 Z-fighting 当光照修，不要把裁剪高度不够当曝光修）；
   - **修完任何跨门/视角/碰撞 Bug，必须把复现机位写进 `thresholds` / `views` / `journey.json` 回归清单，永久防复发。**

---

## 6. Phase 5 · 引擎复利扩展 & 一键分享交付

当第一个核心空间让用户满意后，不要开新仓库——在同一个底座上按 Dimillian 的方式滚动扩张：
1. 每次加新区域（例如“过滤罐后的 2 号完好泳池”“彩绘玻璃大理石室”“片场后台栈桥”），先回 Phase 0 跑一次 `Don't implement it yet` 过渡剧本；
2. 每次叠一项新技术（例如时间重建、自定义 FXAA、动态漂浮物阴影、WebGPU HDR），必须把开关挂进 `window.__DIMILLIAN__`、更新 `ENGINE_LOG.md`、重跑四件套回归；
3. **交付与分享**：
   - 静态打包 `npm run build`（`dist/` 可一键部署 Cloudflare Pages / Vercel 或局域网预览直连，支持 `?start=<room>` 直达高潮房间）；
   - 可顺手压一份 720p30 实机漫游 MP4 + 4K 干净拍照大片（`P` 键直出）与 `G` 键反弹光对比图一并交付。

---

## 7. 硬性纪律

- **不写虚分**：任何角色禁止输出主观 1–5 打分表，所有问题必须指明“哪张图/哪个机位/哪个像素现象/哪个源码位置”。
- **绝不跳过 `anchors/` 锚图与 `window.__DIMILLIAN__` 探针**：没有视觉靶子和可编程机位，禁止进入渲染精修。
- **贴图严禁自带高光和砖缝**：发现 AI 生成纹理自带高光/接缝，视为硬缺陷直接重生成。
- **不删文件**：旧烘焙图、旧截图、废弃尝试移入 `dimillian-studio/runs/archive/`，禁止无脑 `rm -rf`。
- **长烘焙放后台**：C++ 高采样烘焙不耗模型 Token；macOS 下脚本自动用 `caffeinate` 防休眠，开跑前先用低 `--spp` 试跑推算时长并告知用户。
