#!/usr/bin/env python3
"""dimillian-studio-skill 仓库自测（7 项检查，在临时目录内运行，不调用任何外部模型）。

用法（在仓库根目录）:
  python3 selftest.py
"""
from __future__ import annotations

import ast
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

PLUGIN = Path(__file__).resolve().parent


def check(cond: bool, msg: str) -> None:
    if not cond:
        raise AssertionError(msg)


def test_structure() -> None:
    meta = json.loads((PLUGIN / "plugin.json").read_text(encoding="utf-8"))
    check(meta["name"] == "dimillian-studio" and bool(meta["version"]), f"plugin.json 异常: {meta}")

    required_files = [
        "README.md",
        "LICENSE",
        "skills/dimillian-studio/SKILL.md",
        "skills/dimillian-studio/references/rendering-architecture.md",
        "skills/dimillian-studio/references/pbr-assets-audio.md",
        "skills/dimillian-studio/references/debug-and-qa.md",
        "skills/dimillian-studio/references/prompt-playbook.md",
        "agents/dimillian-director.md",
        "agents/dimillian-graphics.md",
        "agents/dimillian-art-audio.md",
        "agents/dimillian-qa.md",
        "scripts/check_env.py",
        "scripts/init_project.py",
        "scripts/dispatch_builder.py",
        "scripts/bake_lighting.py",
        "template/dimillian-studio/BRIEF.md",
        "template/dimillian-studio/ENGINE_LOG.md",
        "template/dimillian-studio/probe/dimillian-probe.ts",
        "template/dimillian-studio/baker/path_tracer.cpp",
        "template/dimillian-studio/baker/Makefile",
        "template/dimillian-studio/qa/package.json",
        "template/dimillian-studio/qa/lib.mjs",
        "template/dimillian-studio/qa/capture_views.mjs",
        "template/dimillian-studio/qa/threshold_test.mjs",
        "template/dimillian-studio/qa/journey_test.mjs",
        "template/dimillian-studio/qa/perf_probe.mjs",
        "template/dimillian-studio/qa/record_audio.mjs",
        "template/dimillian-studio/qa/make_bounce_compare.mjs",
        "template/starter/package.json",
        "template/starter/index.html",
        "template/starter/tsconfig.json",
        "template/starter/src/main.ts",
        "template/starter/src/engine/math.test.ts",
    ]
    for rel in required_files:
        p = PLUGIN / rel
        check(p.is_file() and p.stat().st_size > 0, f"缺少或为空: {rel}")

    for md_rel in [
        "skills/dimillian-studio/SKILL.md",
        "agents/dimillian-director.md",
        "agents/dimillian-graphics.md",
        "agents/dimillian-art-audio.md",
        "agents/dimillian-qa.md",
    ]:
        text = (PLUGIN / md_rel).read_text(encoding="utf-8")
        check(text.startswith("---\n") and "\nname:" in text[:400] and "\ndescription:" in text[:800], f"frontmatter 无效: {md_rel}")

    print("[PASS] 1. 仓库结构、starter 脚手架与 Skill / 角色卡 frontmatter")


def test_syntax_and_probe_contract() -> None:
    for py in sorted(PLUGIN.rglob("*.py")):
        ast.parse(py.read_text(encoding="utf-8"), filename=str(py))

    for mjs in sorted((PLUGIN / "template" / "dimillian-studio" / "qa").glob("*.mjs")):
        r = subprocess.run(["node", "--check", str(mjs)], capture_output=True, text=True)
        check(r.returncode == 0, f"Node 语法校验失败 {mjs}: {r.stderr}")

    probe_ts = (PLUGIN / "template" / "dimillian-studio" / "probe" / "dimillian-probe.ts").read_text(encoding="utf-8")
    for token in [
        "attachDimillianProbe",
        "__DIMILLIAN__",
        "listViews",
        "teleport",
        "setPose",
        "listThresholds",
        "setToggle",
        "setFixedExposure",
        "setExposureBias",
        "freezeDeterministic",
        "setHudVisible",
        "captureCleanPhoto",
        "photoSize",
        "getAudioStream",
        "recordAudio",
        "footstepCount",
        "mountDirectorHud",
    ]:
        check(token in probe_ts, f"dimillian-probe.ts 缺少契约符号: {token}")
    print("[PASS] 2. Python/Node 语法与 window.__DIMILLIAN__ 探针（含 4K 拍照/HUD/音频录制）")


def test_env_check() -> None:
    r = subprocess.run([sys.executable, str(PLUGIN / "scripts" / "check_env.py"), "--json"], capture_output=True, text=True)
    check(r.returncode == 0, f"check_env.py 失败: {r.stdout} {r.stderr}")
    data = json.loads(r.stdout)
    check(data["ok"] is True and data["tools"]["c++"]["path"] and data["tools"]["node"]["path"], f"环境异常: {data}")
    print(f"[PASS] 3. 本机工具链检查 (browser={bool(data['browser'])}, ffmpeg={bool(data['tools']['ffmpeg']['path'])}, default={data['recommended_engine']})")


def test_scaffold_baker_and_dispatcher() -> None:
    with tempfile.TemporaryDirectory(prefix="dimillian_selftest_") as tmp:
        proj = Path(tmp) / "demo-pool"
        r = subprocess.run(
            [
                sys.executable,
                str(PLUGIN / "scripts" / "init_project.py"),
                "--target", str(proj),
                "--engine", "codex",
                "--scaffold",
            ],
            capture_output=True,
            text=True,
        )
        check(r.returncode == 0, f"init_project.py --scaffold 失败: {r.stdout} {r.stderr}")
        for rel in ["package.json", "index.html", "tsconfig.json", "src/main.ts", "src/engine/math.test.ts"]:
            check((proj / rel).is_file(), f"缺少 scaffold 文件: {rel}")
        check('rel="icon"' in (proj / "index.html").read_text(encoding="utf-8"), "starter index.html 缺少空 favicon 防 404")

        brief = proj / "dimillian-studio" / "BRIEF.md"
        brief.write_text(brief.read_text(encoding="utf-8") + "\n<!-- custom-keep -->\n", encoding="utf-8")
        r2 = subprocess.run(
            [sys.executable, str(PLUGIN / "scripts" / "init_project.py"), "--target", str(proj), "--scaffold"],
            capture_output=True,
            text=True,
        )
        check(r2.returncode == 0 and "<!-- custom-keep -->" in brief.read_text(encoding="utf-8"), "二次 init 误覆盖 BRIEF.md")
        print("[PASS] 4. init_project.py --scaffold 极速起步脚手架与不覆盖保护")

        # 5. C++17 Path Tracer 实编实跑（2D Lightmap + 3D Light Probes + PNG/WebP 导出）
        bake_out = proj / "dimillian-studio" / "runs" / "baked"
        rb = subprocess.run(
            [
                sys.executable,
                str(PLUGIN / "scripts" / "bake_lighting.py"),
                "--project", str(proj),
                "--width", "64",
                "--height", "48",
                "--spp", "64",
                "--bounces", "4",
                "--probe-grid", "3x2x3",
                "--probe-spp", "32",
                "--webp",
                "--out-dir", str(bake_out),
                "--no-caffeinate",
            ],
            capture_output=True,
            text=True,
        )
        check(rb.returncode == 0, f"C++ Path Tracer 失败:\n{rb.stdout}\n{rb.stderr}")
        # ffmpeg 为可选依赖：缺失时只校验 .ppm 与 JSON
        exts = ["ppm"]
        if shutil.which("ffmpeg"):
            exts.append("png")
            if shutil.which("cwebp"):
                exts.append("webp")
        expected = [f"{stem}.{ext}" for ext in exts for stem in ("direct", "bounce", "combined")]
        for fname in [*expected, "light_probes.json", "bake_stats.json"]:
            p = bake_out / fname
            check(p.is_file() and p.stat().st_size > 0, f"缺少烘焙产物: {fname}")

        stats = json.loads((bake_out / "bake_stats.json").read_text(encoding="utf-8"))
        br, bg, bb = stats["mean_bounce_rgb"]
        check(bg > 0.05 and bg > bb, f"2D 绿地砖反弹光物理断言失败: {stats['mean_bounce_rgb']}")

        probes = json.loads((bake_out / "light_probes.json").read_text(encoding="utf-8"))
        check(probes["grid"] == [3, 2, 3] and len(probes["probes"]) == 18, f"3D Light Probes 网格异常: {probes['grid']}")
        # 校验低空探针朝下(-y)采样绿色池底时，绿通道反射强于蓝通道
        down_bounce = probes["probes"][0]["bounce"]["-y"]
        check(down_bounce[1] > down_bounce[2], f"3D Light Probe 朝下绿反光断言失败: {down_bounce}")
        print(
            f"[PASS] 5. C++17 Path Tracer 实编实跑 ({stats['elapsed_sec']:.3f}s, "
            f"18x6向 3D Light Probes, 纹理={'/'.join(exts)}, 2D & 3D G>B verified)"
        )

        # 6. 双引擎调度器（持久模式 + thread_id 自动落盘 + 精准 resume + steer queue + swarm）
        anchor_img = proj / "dimillian-studio" / "anchors" / "01-opening.png"
        anchor_img.write_bytes(b"\x89PNG\r\n\x1a\n")

        fake_bin = Path(tmp) / "fake_bin"
        fake_bin.mkdir()
        args_dump = Path(tmp) / "codex_calls.jsonl"
        fake_codex = fake_bin / "codex"
        fake_codex.write_text(
            "#!/usr/bin/env python3\n"
            "import json, sys, time\n"
            "stdin_prompt = sys.stdin.read() if (len(sys.argv) > 1 and sys.argv[-1] == '-') else ''\n"
            f"open({str(args_dump)!r}, 'a').write(json.dumps({{'argv': sys.argv[1:], 'stdin': stdin_prompt}}) + '\\n')\n"
            "if '-o' in sys.argv:\n"
            "    out = sys.argv[sys.argv.index('-o') + 1]\n"
            "    open(out, 'w').write('mock codex done\\n')\n"
            "print(json.dumps({'type': 'thread.started', 'thread_id': 'thr_dimillian_001'}), flush=True)\n"
            "time.sleep(0.05)\n"
            "print(json.dumps({'type': 'turn.completed'}), flush=True)\n",
            encoding="utf-8",
        )
        os.chmod(fake_codex, 0o755)
        env = {**os.environ, "PATH": f"{fake_bin}{os.pathsep}{os.environ.get('PATH', '')}"}

        # 6a. --persistent 首轮（应启用 prevent_idle_sleep、附带锚图、自动保存 thread_id）
        d1 = subprocess.run(
            [
                sys.executable,
                str(PLUGIN / "scripts" / "dispatch_builder.py"),
                "--project", str(proj),
                "--persistent",
                "--task", "搭建废弃泳池 4K 混合光照灰盒",
                "--out-dir", str(proj / "dimillian-studio" / "runs" / "d1"),
            ],
            capture_output=True,
            text=True,
            env=env,
        )
        check(d1.returncode == 0, f"persistent 调度失败: {d1.stdout} {d1.stderr}")
        sess = json.loads((proj / "dimillian-studio" / "runs" / "codex_session.json").read_text(encoding="utf-8"))
        check(sess["thread_id"] == "thr_dimillian_001", f"thread_id 未落盘: {sess}")

        # 6b. --steer 运行中插话（走原生 codex queue --thread thr_dimillian_001 --resume）
        d2 = subprocess.run(
            [
                sys.executable,
                str(PLUGIN / "scripts" / "dispatch_builder.py"),
                "--project", str(proj),
                "--steer", "把客厅电视机接上泳池监控画面",
                "--out-dir", str(proj / "dimillian-studio" / "runs" / "d2"),
            ],
            capture_output=True,
            text=True,
            env=env,
        )
        check(d2.returncode == 0, f"steer 调度失败: {d2.stdout} {d2.stderr}")

        # 6c. --resume 精准续跑项目 thread_id（而非盲用 --last）
        d3 = subprocess.run(
            [
                sys.executable,
                str(PLUGIN / "scripts" / "dispatch_builder.py"),
                "--project", str(proj),
                "--resume",
                "--persistent",
                "--task", "补充 2 号泳池门框测试",
                "--out-dir", str(proj / "dimillian-studio" / "runs" / "d3"),
            ],
            capture_output=True,
            text=True,
            env=env,
        )
        check(d3.returncode == 0, f"resume 调度失败: {d3.stdout} {d3.stderr}")

        calls = [json.loads(line) for line in args_dump.read_text(encoding="utf-8").splitlines()]
        check(len(calls) == 3, f"期望 3 次 codex 调用，实际 {len(calls)}")
        c1, c2, c3 = calls
        check(c1["argv"][0] == "exec" and "prevent_idle_sleep" in c1["argv"] and c1["argv"][-1] == "-", f"c1 应走 stdin '-': {c1}")
        check("-m" not in c1["argv"], f"默认模型不应传 -m: {c1}")
        check(c1["stdin"].startswith("/persistent\n") and "-i" in c1["argv"], f"c1 stdin/images 异常: {c1}")
        check(c2["argv"][0] == "queue" and "thr_dimillian_001" in c2["argv"] and "--resume" in c2["argv"], f"c2 steer 异常: {c2}")
        check(c3["argv"][:3] == ["exec", "resume", "thr_dimillian_001"] and c3["argv"][-1] == "-", f"c3 未精准按 thread_id 走 stdin 续跑: {c3}")

        # 6d. 切换 swarm
        d4 = subprocess.run(
            [
                sys.executable,
                str(PLUGIN / "scripts" / "dispatch_builder.py"),
                "--project", str(proj),
                "--engine", "swarm",
                "--model", "my-model",
                "--task", "并行扩展 2 号泳池",
                "--out-dir", str(proj / "dimillian-studio" / "runs" / "d4"),
            ],
            capture_output=True,
            text=True,
        )
        check(d4.returncode == 0, f"swarm 失败: {d4.stderr}")
        plan = json.loads((proj / "dimillian-studio" / "runs" / "d4" / "swarm_plan.json").read_text(encoding="utf-8"))
        check(plan["engine_mode"] == "swarm" and len(plan["lanes"]) == 5 and plan["lanes"][0]["suggested_model"] == "my-model", f"swarm_plan 异常: {plan}")
        print("[PASS] 6. 双引擎调度器（--persistent + thread_id + --steer queue + 精准 --resume & swarm）")


def test_qa_core_algorithms() -> None:
    lib_mjs = str(PLUGIN / "template" / "dimillian-studio" / "qa" / "lib.mjs")
    js = (
        f"import {{ diffRgbaBuffers, evaluateJourneySegment }} from {json.dumps(lib_mjs)};\n"
        # 1) 10 微米像素差分测试
        "const w = 16, h = 16, n = w * h * 4;\n"
        "const a = Buffer.alloc(n, 100);\n"
        "const rSame = diffRgbaBuffers(a, Buffer.alloc(n, 100), w, h);\n"
        "const rBlink = diffRgbaBuffers(a, Buffer.alloc(n, 160), w, h);\n"
        "if (rSame.mae !== 0 || rBlink.mae !== 60) process.exit(11);\n"
        # 2) journey_test 轨迹判定测试：正常走 / 瞬移跳变 / 顶墙空踏违规 / 顶墙静默合格
        "const okWalk = evaluateJourneySegment([\n"
        "  { pose: {x:0,y:1.65,z:0}, grounded: true, footstepCount: 0 },\n"
        "  { pose: {x:0,y:1.65,z:-0.8}, grounded: true, footstepCount: 1 },\n"
        "  { pose: {x:0,y:1.65,z:-1.6}, grounded: true, footstepCount: 2 },\n"
        "]);\n"
        "const badJump = evaluateJourneySegment([\n"
        "  { pose: {x:0,y:1.65,z:0}, grounded: true, footstepCount: 0 },\n"
        "  { pose: {x:0,y:1.65,z:-9.0}, grounded: true, footstepCount: 0 },\n"
        "]);\n"
        "const badWall = evaluateJourneySegment([\n"
        "  { pose: {x:0,y:1.65,z:-5.4}, grounded: true, footstepCount: 2 },\n"
        "  { pose: {x:0,y:1.65,z:-5.4}, grounded: true, footstepCount: 5 },\n"
        "], { wallTest: true });\n"
        "const okWall = evaluateJourneySegment([\n"
        "  { pose: {x:0,y:1.65,z:-5.4}, grounded: true, footstepCount: 2 },\n"
        "  { pose: {x:0,y:1.65,z:-5.4}, grounded: true, footstepCount: 2 },\n"
        "], { wallTest: true });\n"
        "if (!okWalk.pass || badJump.pass || badWall.pass || !okWall.pass) process.exit(12);\n"
        "console.log(JSON.stringify({ diffMae: rBlink.mae, okWalkDist: okWalk.totalDist, badWallFail: !badWall.pass }));\n"
    )
    r = subprocess.run(["node", "--input-type=module", "-e", js], capture_output=True, text=True)
    check(r.returncode == 0, f"QA 核心算法单测失败: {r.stdout} {r.stderr}")
    print(f"[PASS] 7. Playwright 10 微米差分引擎 + 真实操控 journey_test 轨迹/顶墙空踏判定 ({r.stdout.strip()})")


def main() -> int:
    test_structure()
    test_syntax_and_probe_contract()
    test_env_check()
    test_scaffold_baker_and_dispatcher()
    test_qa_core_algorithms()
    print("\nALL DIMILLIAN-STUDIO SELFTESTS PASSED (7/7)!")
    return 0


if __name__ == "__main__":
    sys.exit(main())
