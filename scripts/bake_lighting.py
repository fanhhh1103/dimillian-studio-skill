#!/usr/bin/env python3
"""编译并运行项目的 C++17 CPU Path Tracer 离线全局光照烘焙器（0 LLM Token 消耗）。

功能：
- 支持导出 3D Light Probe 网格 (`light_probes.json`)；
- 烘焙后自动调用本机 `ffmpeg` 将 `.ppm` 转为浏览器可直接加载的 `.png`（及可选 `.webp`）。
"""
from __future__ import annotations

import argparse
import json
import platform
import shutil
import subprocess
import sys
from pathlib import Path


def convert_textures(out_dir: Path, also_webp: bool = False) -> list[str]:
    ffmpeg = shutil.which("ffmpeg")
    cwebp = shutil.which("cwebp")
    produced = []
    for stem in ("direct", "bounce", "combined"):
        ppm = out_dir / f"{stem}.ppm"
        if not ppm.exists():
            continue
        png = out_dir / f"{stem}.png"
        if ffmpeg:
            r = subprocess.run([ffmpeg, "-y", "-i", str(ppm), str(png)], capture_output=True, text=True)
            if r.returncode == 0 and png.exists():
                produced.append(png.name)
        if also_webp:
            webp = out_dir / f"{stem}.webp"
            if cwebp and png.exists():
                r2 = subprocess.run([cwebp, "-quiet", "-lossless", str(png), "-o", str(webp)], capture_output=True, text=True)
                if r2.returncode == 0 and webp.exists():
                    produced.append(webp.name)
            elif ffmpeg:
                r2 = subprocess.run(
                    [ffmpeg, "-y", "-i", str(ppm), "-frames:v", "1", "-c:v", "libwebp", "-lossless", "1", str(webp)],
                    capture_output=True,
                    text=True,
                )
                if r2.returncode == 0 and webp.exists():
                    produced.append(webp.name)
    return produced


def main() -> int:
    parser = argparse.ArgumentParser(description="编译并运行 Dimillian 离线 C++ 光照烘焙器")
    parser.add_argument("--project", required=True, help="项目根目录")
    parser.add_argument("--width", type=int, default=256, help="Lightmap 宽度")
    parser.add_argument("--height", type=int, default=192, help="Lightmap 高度")
    parser.add_argument("--spp", type=int, default=256, help="每像素采样数（草稿 64-128，终版 512-768）")
    parser.add_argument("--bounces", type=int, default=5, help="最大光线反弹次数")
    parser.add_argument("--probe-grid", default="4x3x4", help="3D Light Probe 网格尺寸（默认 4x3x4）")
    parser.add_argument("--probe-spp", type=int, default=64, help="每个 3D 探针每个方向的采样数")
    parser.add_argument("--webp", action="store_true", help="同时导出无损 .webp 供浏览器加载")
    parser.add_argument("--out-dir", help="烘焙输出目录（默认 <project>/dimillian-studio/runs/baked）")
    parser.add_argument("--no-caffeinate", action="store_true", help="macOS 下不使用 caffeinate 防休眠")
    args = parser.parse_args()

    project_dir = Path(args.project).expanduser().resolve()
    baker_dir = project_dir / "dimillian-studio" / "baker"
    src_cpp = baker_dir / "path_tracer.cpp"
    bin_path = baker_dir / "path_tracer"

    if not src_cpp.exists():
        print(f"ERROR: 未找到烘焙器源码: {src_cpp}", file=sys.stderr)
        return 2

    cxx = shutil.which("clang++") or shutil.which("g++")
    if not cxx:
        print("ERROR: 未找到 clang++ 或 g++ 编译器", file=sys.stderr)
        return 2

    if not bin_path.exists() or src_cpp.stat().st_mtime > bin_path.stat().st_mtime:
        compile_cmd = [cxx, "-O3", "-std=c++17", "-pthread", str(src_cpp), "-o", str(bin_path)]
        print(f"[dimillian-baker] Compiling: {' '.join(compile_cmd)}")
        r = subprocess.run(compile_cmd, capture_output=True, text=True)
        if r.returncode != 0:
            print(r.stdout + r.stderr, file=sys.stderr)
            return r.returncode

    out_dir = Path(args.out_dir).expanduser().resolve() if args.out_dir else (project_dir / "dimillian-studio" / "runs" / "baked")
    out_dir.mkdir(parents=True, exist_ok=True)

    run_cmd = [
        str(bin_path),
        "--width", str(args.width),
        "--height", str(args.height),
        "--spp", str(args.spp),
        "--bounces", str(args.bounces),
        "--probe-grid", str(args.probe_grid),
        "--probe-spp", str(args.probe_spp),
        "--out-dir", str(out_dir),
    ]
    if platform.system() == "Darwin" and not args.no_caffeinate and shutil.which("caffeinate"):
        run_cmd = ["caffeinate", "-i", *run_cmd]

    print(f"[dimillian-baker] Running: {' '.join(run_cmd)}")
    proc = subprocess.run(run_cmd)
    if proc.returncode != 0:
        return proc.returncode

    converted = convert_textures(out_dir, also_webp=args.webp)
    if converted:
        print(f"[dimillian-baker] Browser textures ready: {', '.join(converted)}")

    stats_path = out_dir / "bake_stats.json"
    if stats_path.exists():
        stats = json.loads(stats_path.read_text(encoding="utf-8"))
        print(f"[dimillian-baker] Stats: {json.dumps(stats, ensure_ascii=False)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
