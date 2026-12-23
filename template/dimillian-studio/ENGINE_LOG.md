# ENGINE_LOG — 引擎底座复利台账

> 核心原则：每项技术都沉淀进同一个 `src/engine/` 底座，让每个新房间直接继承上一个房间的画质能力。
> 每次新增渲染、物理、烘焙、抗锯齿或声景能力，登记于此。

| 日期 | 版本/里程碑 | 新增沉淀进 `src/engine/` 的能力 | 探针开关 / 参数 | 实测收益（画质或 90 帧数据） |
|---|---|---|---|---|
| YYYY-MM-DD | M0 · 28分钟灰盒 | Three.js 场景骨架 + `window.__DIMILLIAN__` 探针 + Bodycam 碰撞移动 | `?start=` / `freezeDeterministic` | 首个本地可逛版本上线 |
