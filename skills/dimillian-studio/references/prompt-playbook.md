# 提示词模板库（Prompt Playbook）

受 Thomas Ricouard（`@Dimillian`）公开分享的构建过程启发，按阶段整理成可改写的模板。第 1 节开头两句引自他在 OpenAI 开发者博客介绍 Afterlight 的文章，其余为本仓库的改写与扩展，不代表他的原话。核心原则：**只描述物理、材质、体验与视角约束，把引擎和算法实现空间交给强模型从第一性原理推导。**

---

## 1. 开局体验总单（Phase 0 → Phase 2）

```text
Build me the most photorealistic first-person experience you can get running in a browser.
I want to see how far we can push a custom game engine with HDR and a global illumination system built from first principles (Three.js + WebGL2/WebGPU, custom C++ CPU path tracer for static daylight baking, real-time shaders for dynamic reflections and local bounce).

Scene vision:
<用感官画面描述你想走进去的地方：破损/整洁、时间点、光线穿过什么开口打在什么表面、背光面想看到什么反弹色>

Feel & Camera:
It should feel like walking around with a body camera. Let me walk right up to things, look down at my feet, and turn around. The view back into the room should be just as convincing as the opening shot.

Working rules:
1. Study the locked concept anchors in dimillian-studio/anchors/ for scale, materials, and light.
2. Build the scene in code. Work out what we can bake ahead of time and what needs to react as I move.
3. Wire up window.__DIMILLIAN__ from day one (named views, ?start=<room>, G/F toggles, fixed exposure, deterministic freeze, telemetry).
4. Give me a playable local preview within 28 minutes so I can walk around and steer early.
```

---

## 2. 概念锚图纠偏（Phase 1）

```text
The first concept is too simplistic / too clean. We need a middle ground: richer wear, stronger bounced light contrast, and believable scale.
Show me three anchored views before we code:
1. Opening view from the entry looking across the main light shafts.
2. Looking straight down at the floor: intact glaze vs chipped edges vs standing puddle reflecting the windows.
3. Turning around toward the shaded wall illuminated only by light bouncing off the sunlit floor.
```

---

## 3. 去重与材质/碎屑暴力升级（Phase 3）

```text
The wall textures are too repetitive — I can spot the exact same damaged patch repeating down the hall.
Use the building geometry itself to decide where wear shows up: rain streaks under windows, rust stains below metal fittings, missing tiles along the old waterline.

Make the picture truly crisp on a 4K display: add a Native Resolution option and display the actual rendered pixel dimensions in the menu.
Give the glazed tiles a proper physically based finish (Fresnel + roughness variation + recessed grout in GLSL — keep AI albedo textures completely flat diffuse with zero joints, shine, or shadows).

And give me 100x more small rubble and debris underfoot, with room/distance culling so distant areas stay fast while only larger chunks cast shadows and join the bake.
```

---

## 4. 截图 + 移动方向排障（Phase 4）

### 案例 A：静态画面异常（如 Z-fighting / 漏光）
```text
[Attached screenshot]
Look at the wet floor reflection beneath the radiator: parts of the reflection disappear in dark squares.
Find this exact spot, diagnose the underlying rendering root cause (don't blindly tweak lighting if it's geometry/depth), fix it, and verify from three camera angles.
```

### 案例 B：动态跨门闪烁（截图拍不出来的 Bug）
```text
[Attached screenshot showing the doorway]
The light blinks in this corridor as I walk in and out across this threshold.
Reproduce it by adding a permanent Playwright test in threshold_test.mjs that places the camera on both sides of this doorway 10 micrometers apart (deterministic mode, no grain/motion) facing both ways, diagnose the visibility/reflection-portal/haze discontinuity, fix it, and keep the regression test green.
```

---

## 5. 新增空间先过剧本不动手（Phase 5 · 引擎复利扩张）

```text
Walk me through the transition into the new wing and what I'd see and hear room by room.
I want it <pristine / eerie / surreal / stained-glass marble / studio backstage>, with <具体过渡线索>.
Don't implement it yet.

Also rework the sound across both areas: no music, nothing physically hunting the player. I want to hear the space, hidden water/machinery through openings, room-dependent reverb, and once in a while an unsettling crack behind me.
```

*(用户点头剧本后再发执行单：)*
```text
Love this walkthrough. Go ahead and build it on top of our existing src/engine/ stack so it inherits all GI, planar reflections, PBR shaders, and Web Audio systems.
Make sure dynamic flashlight bounce occlusion covers the new partitions too, and register all new doorways in window.__DIMILLIAN__.listThresholds().
```

---

## 6. Hero 资产 Blender 精雕单（Void Explorer / Sunwake 范式）

```text
Generate clean orthographic views (top, side, 3/4) of the hero <vehicle / sculpture>.
Once I pick the reference, build the editable source mesh in Blender (via Blender MCP), review silhouette and materials, and export a runtime GLB strictly budgeted under <15,000 triangles / 8 material batches> so draw calls drop instead of spiking.
```

---

## 7. 性能与 4K 流畅度专项（Void Explorer 范式）

```text
Measure why frames slow down during <descent / corridor walk / 4K native mode>.
Run perf_probe.mjs for 90 frames before and after, inspect drawCalls, triangles, buffer transfers, and discarded Worker jobs.
Then push 4K smoothness without dropping visual fidelity (indexed meshes, screen-size LOD budget, 4ms main-thread yield, custom FXAA / temporal reconstruction).
```
