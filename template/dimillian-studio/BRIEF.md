<!-- dimillian-studio:unfilled -->
# BRIEF — Dimillian 3D 浏览器项目简报

> 首次运行 `/dimillian-studio` 时，制片陪用户聊完 Phase 0 后填写本文件并删掉第一行标记。
> 本文件是 `codex` / `swarm` 与所有多模态验片角色的唯一真理源。

## 1. 引擎与编排模式
```yaml
engine_mode: codex        # codex（默认：Codex CLI 主力构建） | swarm（多代理并行，工具不限）
codex_model: default      # default = 沿用 Codex CLI 自身配置；也可填具体模型名
renderer_backend: webgl2        # webgl2（起步快） | webgpu-tsl（真 HDR + TSL 节点材质）
preview_url: http://127.0.0.1:5173
build_cmd: npm run build
test_cmd: npm test
```

## 2. 一句话体验愿景
<!-- 例：一个夕阳斜射的废弃法国市政泳池，第一人称随身摄像机视角，可低头看湿瓷砖与水洼倒影、转身看地板反弹光照亮的涂鸦墙，最终绕过过滤罐走进完好却空无一人的诡异 2 号泳池。 -->
- 

## 3. 光影动力学边界（Phase 0 必锁，决定渲染架构）
- **太阳 / 主光源**：`static`（固定黄金时刻 → 走离线 C++ Path Tracer 烘焙多反弹 GI） | `dynamic`（日夜变化 → 走实时动态 GI）
- **建筑主体**：`static`（静态可烘焙） | `destructible`（可破坏）
- **动态局部光源**：手电筒（`F` 键，GPU 1-bounce GI + 体积尘埃）/ 移动道具独立动态阴影贴图
- **双轨反射**：墙面 Reflection Probes + 地面水洼/水面 Planar Reflection
- **大尺度需求**：是否需要 Floating Origin / Web Worker 地形流式生成（4ms 预算）

## 4. 概念锚图清单（Phase 1 用户确认后锁死）
<!-- 路径 | 机位说明 | 必须还原的关键光影与材质特征 -->
- `dimillian-studio/anchors/01-opening.png` | 开场主视角 | 
- `dimillian-studio/anchors/02-underfoot.png` | 低头脚下近景 | 
- `dimillian-studio/anchors/03-reverse-bounce.png` | 转身背光反弹面 | 

## 5. 逐房间空间与声学过渡剧本（`Don't implement it yet` 先过审）
<!-- 按玩家行走顺序：房间/区域名 | 进入线索 | 光影与材质反差 | Web Audio 声学线索（无 BGM） -->
1. 

## 6. 资产分工与红线
- **程序化代码构建**：建筑结构、地形、水面、海量微碎屑（带房间/视距剔除）、彩绘玻璃/标牌（一图三用）
- **Anti-Sticker PBR 红线**：AI 生成纹理必须绝对平光漫反射、无砖缝、无高光阴影；砖缝/法线/粗糙度/菲涅尔 100% 走 GLSL/TSL Shader；做旧必须由建筑几何语义驱动（窗下水渍、金属下锈痕、水位线剥落）
- **Blender MCP 精雕 Hero 资产（若有）**：模型名 | 三角面预算（如 ≤15,000） | 材质合批预算（如 ≤8）

## 7. 音频与 Bodycam 体感
- **声景方案**：纯 Web Audio API 实时合成（机械低鸣、管道水流、房间混响、偶发身后异响）；需要配乐时使用有授权的素材或音乐生成工具
- **体感绑定**：脚步声与镜头落地微震严格绑定碰撞检测后的真实位移（顶墙不空踏、跑后喘息回落）

## 8. 门禁与性能红线（QA 强制执行）
- `window.__DIMILLIAN__` 探针全契约就绪（支持 `?start=<room>`、`G/F` 快捷键、固定曝光、确定性冻结、实时遥测）
- **10 微米门框防闪屏测试**：所有已注册 `thresholds` 正反双向 `±5µm` 像素差分 MAE ≤ `2.5 / 255`
- **反弹光硬验证**：锁死曝光下 `bounced_on` vs `bounced_off` 在暗部机位存在清晰非零差异
- **原生 4K 清晰度**：开启 `nativeResolution` 后真实渲染像素与菜单显示 1:1 一致
- **性能目标**：记录 90 帧 `avg / p50 / p95 / p99` 与 `drawCalls / triangles / workerDiscards`，每轮对比基线不退化
