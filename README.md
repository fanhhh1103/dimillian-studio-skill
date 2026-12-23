# dimillian-studio-skill

> **v0.1 · Early Public Release** — 公开初版，仍在实战中持续打磨。欢迎试用、提 Issue 和 PR。
> Still being refined on real projects. Issues and PRs are welcome.

一套给编码代理用的浏览器 3D 工作流，附带可运行的脚本和模板。先定剧本与锚图，再做可走动的灰盒，然后离线烘焙光照、打磨材质与声音，最后用 Playwright 检查画面。

An agent skill plus a runnable toolkit for building walkable 3D scenes in the browser with Three.js. Lock the script and concept anchors, get a playable grey-box, bake lighting offline, refine materials and sound, then verify the result with Playwright.

## 实机 Demo · Live demos

用这套流程做出来的两个场景，浏览器直接打开。

Two scenes built with this workflow. Both run in the browser.

- **Afterlight 6-Room Exhibition** — <https://fanhhh1103.github.io/afterlight-3wing-exhibition-3d/>
- **Afterlight Abandoned Pool** — <https://fanhhh1103.github.io/afterlight-abandoned-pool-3d/>

## 致谢 · Credits

灵感来自 OpenAI 开发者 **Thomas Ricouard ([@Dimillian](https://github.com/Dimillian))** 公开分享的 [*Afterlight*](https://developers.openai.com/showcase/afterlight) 与 [*Void Explorer*](https://developers.openai.com/showcase/void-explorer)，尤其是从第一性原理构建浏览器 3D 的思路。本仓库是独立的社区实现，与他本人及 OpenAI 无隶属或背书关系，也不包含这两个项目的源码或素材。

Inspired by OpenAI developer **Thomas Ricouard ([@Dimillian](https://github.com/Dimillian))** and the first-principles approach to browser 3D he shared publicly through *Afterlight* and *Void Explorer*. This is an independent community implementation. It is not affiliated with or endorsed by him or OpenAI, and it contains no source code or assets from those projects.

## 六个阶段 · Six stages

| | 阶段 Stage | 产出 Output |
|---|---|---|
| 1 | 剧本与锚图 · Script and concept anchors | 逐房间剧本，3–5 张锁定的概念图 · Room-by-room script, 3–5 locked concept images |
| 2 | 探针底座 · Probe-first grey-box | 可走动的灰盒与 `window.__DIMILLIAN__` 调试接口 · Walkable grey-box with a debug API |
| 3 | 离线 GI 烘焙 · Offline GI bake | C++17 多反弹路径追踪，直射与反弹分通道，外加 3D 光照探针 · Multi-bounce path tracing, split direct/bounce channels, 3D light probes |
| 4 | Anti-Sticker PBR | 贴图只管底色，砖缝、粗糙度和菲涅尔交给 Shader · Flat albedo only; grout, roughness and Fresnel live in shaders |
| 5 | 空间声景 · Spatial Web Audio | 程序化环境声，脚步由真实位移触发 · Procedural ambience, footsteps driven by actual movement |
| 6 | Playwright 门禁 · Playwright gates | 机位截图与 A/B 差分、10 µm 门框防闪屏、真实按键行走、90 帧性能采样 · View capture and A/B diffs, 10 µm doorway flicker test, real-input journey, 90-frame sampling |

## 安装 · Install

**完整工具包（推荐） · Full toolkit (recommended)**

```sh
git clone https://github.com/fanhhh1103/dimillian-studio-skill.git
cd dimillian-studio-skill

# 链接到所用代理的技能目录，例如 Claude Code：
# Link it into your agent's skills directory, e.g. Claude Code:
mkdir -p ~/.claude/skills
ln -s "$PWD/skills/dimillian-studio" ~/.claude/skills/dimillian-studio
```

其他代理换成对应目录即可，如 `~/.agents/skills/`。需要专职角色时，把 `agents/*.md` 复制到代理的子代理目录。

For other agents, use their own skills directory, such as `~/.agents/skills/`. To use the four studio roles, copy `agents/*.md` into your agent's subagent directory.

**只装 Skill · Skill only**

```sh
npx skills add https://github.com/fanhhh1103/dimillian-studio-skill
```

这种方式只复制 `skills/dimillian-studio/`，不含 `scripts/` 和 `template/`。需要烘焙器和 QA 时，Skill 会引导代理再克隆完整仓库。

This copies `skills/dimillian-studio/` only, without `scripts/` or `template/`. The skill tells the agent to clone the full repository when it needs the baker or QA tools.

## 上手 · Quick start

需要 Python 3.9+、Node.js 20+，以及 `clang++` 或 `g++`。`ffmpeg` 可选，用于导出 PNG/WebP 和 WAV。

Requires Python 3.9+, Node.js 20+ and `clang++` or `g++`. `ffmpeg` is optional and enables PNG/WebP and WAV export.

```sh
# 1. 检查环境，运行自测 · Check the toolchain and run the selftest
python3 scripts/check_env.py
python3 selftest.py

# 2. 新建项目 · Scaffold a project
python3 scripts/init_project.py --target ../my-scene --scaffold

# 3. 离线烘焙 · Bake lighting
python3 scripts/bake_lighting.py --project ../my-scene --spp 256 --bounces 5 --webp

# 4. 启动预览 · Start the preview
cd ../my-scene
npm install
npm run dev
```

另开一个终端，在项目目录运行 QA。

In a second terminal, run QA from the project directory.

```sh
(cd dimillian-studio/qa && npm install && npm run install-browser)

URL=http://127.0.0.1:5173
OUT=dimillian-studio/runs/r1
node dimillian-studio/qa/capture_views.mjs  --url $URL --out $OUT/views
node dimillian-studio/qa/threshold_test.mjs --url $URL --out $OUT/thresholds
node dimillian-studio/qa/journey_test.mjs   --url $URL --out $OUT/journey.json
node dimillian-studio/qa/perf_probe.mjs     --url $URL --out $OUT/perf.json
```

默认使用 Playwright 管理的无头 Chromium。要换浏览器，设置 `DIMILLIAN_BROWSER=/path/to/chromium`。

QA uses Playwright's headless Chromium by default. Set `DIMILLIAN_BROWSER=/path/to/chromium` to use another build.

## 配合编码代理 · Use with a coding agent

装好后直接描述想做的场景：

Once installed, describe the scene you want:

```text
/dimillian-studio 一座黄昏时分的废弃温室，能低头看见积水里的倒影
/dimillian-studio An abandoned greenhouse at dusk, with reflections in the puddles underfoot
```

`dispatch_builder.py` 可选。`codex` 模式调用本机 Codex CLI，`swarm` 模式只生成分工计划 `swarm_plan.json`，交给任意多代理工具执行。先加 `--dry-run` 可查看完整命令。

`dispatch_builder.py` is optional. `codex` mode runs your local Codex CLI. `swarm` mode only writes a `swarm_plan.json` for whichever multi-agent tool you use. Add `--dry-run` to inspect the command first.

```sh
python3 scripts/dispatch_builder.py --project ../my-scene --engine codex --task "Add wet floor reflections" --dry-run
python3 scripts/dispatch_builder.py --project ../my-scene --engine swarm --task "Add a second room"
```

用 `--model` 指定模型，不填则沿用 Codex 自身配置。`--persistent` 与 `--steer` 依赖较新的 Codex CLI。

Pass `--model` to choose a model; otherwise Codex uses its own configuration. `--persistent` and `--steer` need a recent Codex CLI.

## 目录 · Layout

```text
dimillian-studio-skill/
├── skills/dimillian-studio/
│   ├── SKILL.md                  # 主流程 · main workflow
│   └── references/               # 渲染、材质与声音、QA、提示词 · rendering, PBR/audio, QA, prompts
├── agents/                       # 导演、图形、视听、QA 四个角色 · four studio roles
├── scripts/
│   ├── check_env.py              # 环境检查 · toolchain check
│   ├── init_project.py           # 项目接入与脚手架 · project setup
│   ├── bake_lighting.py          # 编译并运行烘焙器 · build and run the baker
│   └── dispatch_builder.py       # 可选的任务调度 · optional agent dispatch
├── template/
│   ├── dimillian-studio/         # 探针、path_tracer.cpp、QA 脚本 · probe, baker, QA scripts
│   └── starter/                  # Vite + Three.js 起步工程 · starter project
├── selftest.py
└── plugin.json
```

## 当前限制 · Known limits

- `path_tracer.cpp` 自带一个演示场景。用于自己的项目时，要替换其中的几何与 Lightmap UV。
  The baker ships with a hard-coded demo scene. Replace its geometry and lightmap UVs for your own project.
- 起步工程是灰盒，尚未自动加载烘焙结果，也没有内置反射和 PBR Shader。
  The starter is a grey-box. It does not load baked output yet, and it has no reflection or PBR shaders built in.
- `perf_probe.mjs` 只采样和对比基线，不设帧率及格线。
  `perf_probe.mjs` samples and compares against a baseline. It does not enforce a frame-rate threshold.
- Skill 正文和脚本提示目前以中文为主。
  The skill body and script messages are mostly in Chinese for now.
- 目前只在 macOS 上测试过。
  Tested on macOS only so far.

## License

[MIT](LICENSE)
