#!/usr/bin/env python3
"""Dimillian 3D Studio 双引擎调度器：默认 codex（持久 + 实时插话引导），支持一键切换 swarm。

实现要点：
1. 避免 codex-cli 变长 `-i <FILE>...` 吞掉位置参数 `<prompt>`：
   所有 exec / resume 调用统一末尾传 `"-"` 并通过 stdin 管道喂入 prompt（彻底隔离 `-i` 并消除 ARG_MAX 限制）；
2. 用 Popen 逐行流式读取 JSONL 事件：首条出现 `thread_id` 时立即落盘 `codex_session.json`，
   真正支持首轮长跑中途直接 `--steer`（`codex queue`）！
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
from datetime import datetime
from pathlib import Path

DEFAULT_LANES = [
    ("rooms", "建筑空间几何、门洞结构、碰撞体与 window.__DIMILLIAN__ 机位/门框注册"),
    ("water-reflections", "水体波纹、湿滑地面 Planar Reflection 镜像相机与门洞裁剪下沿修正"),
    ("props-rubble", "场景道具、微观生活刻度、百万级微碎屑实例化生成器与房间/视距剔除"),
    ("lighting-shaders", "C++ Path Tracer 烘焙/Light Probes 接管、Anti-Sticker PBR Shader、手电单次反弹、HDR 与时间重建/FXAA"),
    ("web-audio", "Web Audio API 纯程序化空间声景、房间混响、Master 录制挂钩与碰撞位移耦合 Bodycam 体感"),
]

DEFAULT_MODEL = "default"  # 不传 -m，沿用 Codex CLI 自身配置

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}


def read_brief_config(project_dir: Path) -> tuple[str, str]:
    brief_path = project_dir / "dimillian-studio" / "BRIEF.md"
    engine_mode = "codex"
    codex_model = DEFAULT_MODEL
    if not brief_path.exists():
        return engine_mode, codex_model
    text = brief_path.read_text(encoding="utf-8")
    m_eng = re.search(r"^\s*engine_mode:\s*(codex|swarm)\b", text, re.MULTILINE)
    if m_eng:
        engine_mode = m_eng.group(1)
    m_mod = re.search(r"^\s*codex_model:\s*([A-Za-z0-9._-]+)", text, re.MULTILINE)
    if m_mod:
        codex_model = m_mod.group(1)
    return engine_mode, codex_model


def session_file(project_dir: Path) -> Path:
    return project_dir / "dimillian-studio" / "runs" / "codex_session.json"


def load_saved_thread_id(project_dir: Path) -> str | None:
    sf = session_file(project_dir)
    if not sf.exists():
        return None
    try:
        data = json.loads(sf.read_text(encoding="utf-8"))
        tid = data.get("thread_id")
        return str(tid).strip() if tid else None
    except Exception:
        return None


def save_thread_id(project_dir: Path, thread_id: str, model: str) -> None:
    sf = session_file(project_dir)
    sf.parent.mkdir(parents=True, exist_ok=True)
    sf.write_text(
        json.dumps(
            {
                "thread_id": thread_id,
                "model": model,
                "updated_at": datetime.now().isoformat(timespec="seconds"),
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )


def extract_thread_id_from_line(line: str) -> str | None:
    line = line.strip()
    if not line.startswith("{"):
        return None
    try:
        obj = json.loads(line)
    except Exception:
        return None
    for key in ("thread_id", "session_id", "conversation_id"):
        val = obj.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
    thread = obj.get("thread")
    if isinstance(thread, dict) and isinstance(thread.get("id"), str) and thread["id"].strip():
        return thread["id"].strip()
    return None


def collect_images(project_dir: Path, explicit_images: list[str], include_anchors: bool) -> list[str]:
    seen = set()
    result = []
    if include_anchors:
        anchors_dir = project_dir / "dimillian-studio" / "anchors"
        if anchors_dir.exists():
            for p in sorted(anchors_dir.iterdir()):
                if p.is_file() and p.suffix.lower() in IMAGE_EXTS:
                    rp = str(p.resolve())
                    if rp not in seen:
                        seen.add(rp)
                        result.append(rp)
    for item in explicit_images:
        p = Path(item).expanduser().resolve()
        if not p.exists():
            raise FileNotFoundError(f"附带图片不存在: {p}")
        rp = str(p)
        if rp not in seen:
            seen.add(rp)
            result.append(rp)
    return result


def build_prompt(task_text: str, persistent: bool) -> str:
    prefix = "/persistent\n" if persistent else ""
    persistent_hint = (
        "你处于 Persistent 持久迭代模式：可以自主分阶段推进、拆分内部子代理并行协作、检查本地浏览器画面并多轮自我打磨，直到全部硬门禁指标达标。\n"
        if persistent
        else ""
    )
    return (
        f"{prefix}{persistent_hint}"
        "你正在执行 Dimillian 3D 浏览器工作室工程任务。严格遵守以下硬规则：\n"
        "1. 先读 dimillian-studio/BRIEF.md 与 dimillian-studio/ENGINE_LOG.md；视觉目标以 dimillian-studio/anchors/ 锚图为准。\n"
        "2. 维护并扩展 window.__DIMILLIAN__ 探针（命名机位、listThresholds 门框登记、G/F/H/P 快捷键与导演 4K 拍照 HUD、固定曝光、确定性冻结、异步 Audio 录制钩子、遥测与 footstepCount）。\n"
        "3. Anti-Sticker PBR 与反塑料感红线：严禁在 Albedo 纹理里带砖缝/高光/阴影；砖缝/法线/粗糙度/Fresnel 必须走 GLSL/TSL Shader；FXAA 须位于 Tone Mapping 之后（sRGB 空间）；建筑几何驱动做旧并保留微观生活刻度。\n"
        "4. 底座复利：通用渲染/声景能力写进 src/engine/ 并更新 dimillian-studio/ENGINE_LOG.md。\n"
        "5. 完成后运行项目构建、Vitest 契约测试与可用 Playwright 门禁，简洁汇报改动文件、新增探针机位/门框与实测数据。\n\n"
        "=== 本轮任务工单 ===\n"
        f"{task_text.strip()}\n"
    )


def build_codex_command(
    project_dir: Path,
    codex_bin: str,
    model: str,
    images: list[str],
    output_file: Path,
    resume: bool,
    thread_id: str | None,
    worktree: bool,
    persistent: bool,
    multi_agent: bool,
) -> list[str]:
    """构建 codex 命令，固定末尾传 `"-"` 通过 stdin 喂入 prompt，彻底避免变长 `-i` 吞参数。"""
    is_git = (project_dir / ".git").exists()
    model_flags = [] if model == DEFAULT_MODEL else ["-m", model]
    feature_flags: list[str] = []
    if persistent:
        feature_flags.extend(["--enable", "prevent_idle_sleep"])
    if multi_agent:
        feature_flags.extend(["--enable", "multi_agent_v2"])

    if resume:
        cmd = [codex_bin, "exec", "resume"]
        if thread_id:
            cmd.append(thread_id)
        else:
            cmd.append("--last")
        cmd.extend([*model_flags, "--json", "-o", str(output_file), *feature_flags])
        for img in images:
            cmd.extend(["-i", img])
        cmd.append("-")
        return cmd

    cmd = [codex_bin, "exec", "-C", str(project_dir), *model_flags, "--json", "-o", str(output_file), *feature_flags]
    if worktree and is_git:
        cmd.append("--worktree")
    if not is_git:
        cmd.append("--skip-git-repo-check")
    for img in images:
        cmd.extend(["-i", img])
    cmd.append("-")
    return cmd


def build_steer_command(
    project_dir: Path,
    codex_bin: str,
    thread_id: str,
    message: str,
    resume_daemon: bool = True,
) -> list[str]:
    cmd = [codex_bin, "queue", "-C", str(project_dir), "--thread", thread_id, "--message", message]
    if resume_daemon:
        cmd.append("--resume")
    return cmd


def generate_swarm_plan(
    project_dir: Path, task_text: str, lanes_arg: str | None, out_dir: Path, model: str = "inherit"
) -> Path:
    lane_map = dict(DEFAULT_LANES)
    if lanes_arg:
        lane_names = [x.strip() for x in lanes_arg.split(",") if x.strip()]
    else:
        lane_names = [name for name, _ in DEFAULT_LANES]

    lanes = []
    for name in lane_names:
        scope = lane_map.get(name, f"专项模块 {name}（与其他 lane 保持文件写入边界隔离）")
        lanes.append(
            {
                "name": name,
                "workspace": "worktree",
                "suggested_model": model,
                "ownership": scope,
                "brief": (
                    f"[Dimillian 3D Studio Swarm Lane: {name}]\n"
                    f"负责边界：{scope}\n"
                    f"全局工单：\n{task_text.strip()}\n\n"
                    "规则：仅修改自己职责边界内的文件；遵守 BRIEF.md、Anti-Sticker PBR 与反塑料感红线、以及 window.__DIMILLIAN__ 探针契约；"
                    f"完成后在当前分支提交并汇报一行 `[done] lane={name} summary=<一句话>`。"
                ),
            }
        )

    out_dir.mkdir(parents=True, exist_ok=True)
    plan_path = out_dir / "swarm_plan.json"
    plan = {
        "engine_mode": "swarm",
        "project": str(project_dir),
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "lanes": lanes,
    }
    plan_path.write_text(json.dumps(plan, ensure_ascii=False, indent=2), encoding="utf-8")
    return plan_path


def run_codex_streaming(
    cmd: list[str],
    prompt: str,
    project_dir: Path,
    model: str,
    events_log: Path,
    stderr_log: Path,
    fallback_tid: str | None,
) -> tuple[int, str | None]:
    """启动 Codex 并通过 stdin 送入 prompt；按行实时监听 stdout，发现首条 thread_id 立即落盘支持中途 --steer。"""
    proc = subprocess.Popen(
        cmd,
        cwd=str(project_dir),
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        bufsize=1,
    )
    assert proc.stdin is not None and proc.stdout is not None and proc.stderr is not None
    try:
        proc.stdin.write(prompt)
        proc.stdin.close()
    except BrokenPipeError:
        pass

    saved_tid: str | None = None
    with events_log.open("w", encoding="utf-8") as ev_fp:
        for line in proc.stdout:
            ev_fp.write(line)
            ev_fp.flush()
            if saved_tid is None:
                tid = extract_thread_id_from_line(line)
                if tid:
                    saved_tid = tid
                    save_thread_id(project_dir, tid, model)
                    print(f"[dimillian-dispatch] Live thread_id={tid} saved -> {session_file(project_dir)}", flush=True)

    stderr_text = proc.stderr.read()
    if stderr_text:
        stderr_log.write_text(stderr_text, encoding="utf-8")

    rc = proc.wait()
    if saved_tid is None and fallback_tid:
        saved_tid = fallback_tid
        save_thread_id(project_dir, fallback_tid, model)
    return rc, saved_tid


def main() -> int:
    parser = argparse.ArgumentParser(description="Dimillian 3D Studio 双引擎调度器（codex 持久+实时插话 | swarm）")
    parser.add_argument("--project", required=True, help="目标 3D 浏览器项目根目录")
    parser.add_argument("--engine", choices=["codex", "swarm"], help="显式覆盖 BRIEF.md 中的 engine_mode")
    parser.add_argument("--model", help="覆盖 Codex 模型名（默认读 BRIEF.md；default = 沿用 Codex 自身配置）；swarm 模式下写入各 lane 的 suggested_model")
    parser.add_argument("--task", help="单行任务描述（与 --task-file / --steer 互斥）")
    parser.add_argument("--task-file", help="任务工单文件路径")
    parser.add_argument("--steer", help="向运行中或已保存的 Codex 线程插话（走原生 codex queue --resume）")
    parser.add_argument("--thread", help="显式指定 Codex thread/session ID（默认自动读取 codex_session.json）")
    parser.add_argument("--image", action="append", default=[], help="附加给 Codex 的参考图/Bug 截图（可重复）")
    parser.add_argument("--no-anchors", action="store_true", help="不自动附加 dimillian-studio/anchors/ 里的图片")
    parser.add_argument("--persistent", action="store_true", help="开启 Persistent 持久迭代模式 + 防休眠（需所用模型与 Codex 版本支持）")
    parser.add_argument("--multi-agent", action="store_true", help="附加 --enable multi_agent_v2 允许 Codex 内部多子代理")
    parser.add_argument("--resume", action="store_true", help="codex 模式续跑项目会话（优先精准 thread_id）")
    parser.add_argument("--worktree", action="store_true", help="codex 模式在隔离 Git worktree 中运行")
    parser.add_argument("--lanes", help="swarm 模式下的并行 lane 逗号列表")
    parser.add_argument("--out-dir", help="产物与日志目录（默认写入项目 dimillian-studio/runs/<timestamp>）")
    parser.add_argument("--dry-run", action="store_true", help="仅打印计划与命令，不实际调用外部模型")
    args = parser.parse_args()

    project_dir = Path(args.project).expanduser().resolve()
    if not project_dir.exists():
        print(f"ERROR: 项目目录不存在: {project_dir}", file=sys.stderr)
        return 2

    brief_engine, brief_model = read_brief_config(project_dir)
    engine = args.engine or brief_engine
    model = args.model or brief_model

    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    out_dir = Path(args.out_dir).expanduser().resolve() if args.out_dir else (project_dir / "dimillian-studio" / "runs" / f"dispatch-{stamp}")
    out_dir.mkdir(parents=True, exist_ok=True)

    if args.steer:
        codex_bin = shutil.which("codex")
        if not codex_bin:
            print("ERROR: 未找到本机 codex CLI，无法执行 --steer。", file=sys.stderr)
            return 1
        tid = args.thread or load_saved_thread_id(project_dir)
        if not tid:
            print("ERROR: 未找到该项目已保存的 Codex thread_id，请先传 --thread <id> 或先运行一次主任务。", file=sys.stderr)
            return 2
        cmd = build_steer_command(project_dir, codex_bin, tid, args.steer)
        meta = {"action": "steer", "thread_id": tid, "message": args.steer, "argv": cmd}
        (out_dir / "steer_meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
        if args.dry_run:
            print(json.dumps(meta, ensure_ascii=False, indent=2))
            return 0
        proc = subprocess.run(cmd, cwd=str(project_dir))
        print(f"[dimillian-dispatch] Steered thread={tid} | exit={proc.returncode}")
        return proc.returncode

    if args.task_file:
        task_text = Path(args.task_file).expanduser().read_text(encoding="utf-8")
    elif args.task:
        task_text = args.task
    else:
        print("ERROR: 必须提供 --task、--task-file 或 --steer", file=sys.stderr)
        return 2

    if engine == "swarm":
        plan_path = generate_swarm_plan(project_dir, task_text, args.lanes, out_dir, model=args.model or "inherit")
        print(f"[dimillian-dispatch] engine=swarm | swarm_plan={plan_path}")
        return 0

    codex_bin = shutil.which("codex")
    if not codex_bin:
        print("ERROR: 未找到本机 codex CLI，可切 --engine swarm 或先安装 codex。", file=sys.stderr)
        return 1

    images = collect_images(project_dir, args.image, include_anchors=not args.no_anchors)
    prompt = build_prompt(task_text, persistent=args.persistent)
    last_msg = out_dir / "codex_last_message.md"
    events_log = out_dir / "codex_events.jsonl"
    stderr_log = out_dir / "codex_stderr.log"
    target_tid = args.thread or (load_saved_thread_id(project_dir) if args.resume else None)

    cmd = build_codex_command(
        project_dir=project_dir,
        codex_bin=codex_bin,
        model=model,
        images=images,
        output_file=last_msg,
        resume=args.resume,
        thread_id=target_tid,
        worktree=args.worktree,
        persistent=args.persistent,
        multi_agent=args.multi_agent,
    )

    meta = {
        "engine_mode": "codex",
        "model": model,
        "persistent": args.persistent,
        "multi_agent": args.multi_agent,
        "resume": args.resume,
        "thread_id": target_tid,
        "worktree": args.worktree,
        "images": images,
        "prompt_via": "stdin (-)",
        "output_file": str(last_msg),
        "events_log": str(events_log),
        "argv": cmd,
    }
    (out_dir / "dispatch_meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")

    if args.dry_run:
        print(json.dumps(meta, ensure_ascii=False, indent=2))
        return 0

    print(
        f"[dimillian-dispatch] Running codex ({model}) | persistent={args.persistent} "
        f"| images={len(images)} | resume={args.resume} (tid={target_tid or 'auto'}) | prompt=stdin"
    )
    rc, _ = run_codex_streaming(
        cmd=cmd,
        prompt=prompt,
        project_dir=project_dir,
        model=model,
        events_log=events_log,
        stderr_log=stderr_log,
        fallback_tid=target_tid,
    )
    print(f"[dimillian-dispatch] Exit={rc} | last_message={last_msg}")
    return rc


if __name__ == "__main__":
    sys.exit(main())
