#!/usr/bin/env python3
"""将 Dimillian 3D 浏览器工作室模板一键接入任意项目目录（可选 --scaffold 极速生成 Vite+Three.js 起步骨架）。"""
from __future__ import annotations

import argparse
import os
import re
import shutil
import sys
from pathlib import Path

PLUGIN_ROOT = Path(__file__).resolve().parent.parent
TEMPLATE_DIR = PLUGIN_ROOT / "template" / "dimillian-studio"
STARTER_DIR = PLUGIN_ROOT / "template" / "starter"


def copy_if_missing(src: Path, dst: Path) -> bool:
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.exists():
        return False
    shutil.copy2(src, dst)
    return True


def sync_file(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dst)


def init_project(
    target_dir: Path,
    engine_mode: str = "codex",
    codex_model: str = "default",
    scaffold: bool = False,
) -> dict:
    target_dir = target_dir.resolve()
    target_dir.mkdir(parents=True, exist_ok=True)
    studio_dir = target_dir / "dimillian-studio"
    studio_dir.mkdir(parents=True, exist_ok=True)
    (studio_dir / "anchors").mkdir(parents=True, exist_ok=True)
    (studio_dir / "runs").mkdir(parents=True, exist_ok=True)

    created = []
    updated = []
    scaffolded = []

    # 1. 项目独有文档：仅首次创建，绝不覆盖已有内容
    for rel in ["BRIEF.md", "ENGINE_LOG.md"]:
        dst = studio_dir / rel
        if copy_if_missing(TEMPLATE_DIR / rel, dst):
            created.append(rel)
            if rel == "BRIEF.md":
                text = dst.read_text(encoding="utf-8")
                text = re.sub(r"(engine_mode:\s*)(\S+)", rf"\g<1>{engine_mode}", text, count=1)
                text = re.sub(r"(codex_model:\s*)(\S+)", rf"\g<1>{codex_model}", text, count=1)
                dst.write_text(text, encoding="utf-8")

    # 2. 探针协议与 QA 门禁四件套 + 音频录制器：始终同步最新通用件
    for sub in ["probe", "qa"]:
        src_sub = TEMPLATE_DIR / sub
        for src_file in sorted(src_sub.rglob("*")):
            if src_file.is_dir():
                continue
            rel_path = src_file.relative_to(TEMPLATE_DIR)
            dst_file = studio_dir / rel_path
            sync_file(src_file, dst_file)
            if dst_file.suffix in {".mjs", ".sh", ".py"}:
                os.chmod(dst_file, 0o755)
            updated.append(str(rel_path))

    # 3. C++ 烘焙器模板：首次拷入（项目后续会按场景几何定制 path_tracer.cpp，故不强覆盖）
    for src_file in sorted((TEMPLATE_DIR / "baker").rglob("*")):
        if src_file.is_dir():
            continue
        rel_path = src_file.relative_to(TEMPLATE_DIR)
        if copy_if_missing(src_file, studio_dir / rel_path):
            created.append(str(rel_path))

    # 4. 可选 --scaffold：为空目录生成 5 分钟起跑的 Vite + Three.js + Vitest + 探针接入骨架（不覆盖已有文件）
    if scaffold and STARTER_DIR.exists():
        for src_file in sorted(STARTER_DIR.rglob("*")):
            if src_file.is_dir():
                continue
            rel_path = src_file.relative_to(STARTER_DIR)
            if copy_if_missing(src_file, target_dir / rel_path):
                scaffolded.append(str(rel_path))

    return {
        "project": str(target_dir),
        "studio_dir": str(studio_dir),
        "engine_mode": engine_mode,
        "codex_model": codex_model,
        "created": created,
        "synced": updated,
        "scaffolded": scaffolded,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="将 Dimillian 3D 工作室接入目标项目")
    parser.add_argument("--target", required=True, help="目标 3D 浏览器项目根目录")
    parser.add_argument(
        "--engine",
        choices=["codex", "swarm"],
        default="codex",
        help="默认核心构建引擎（默认 codex，可随时双引擎切换）",
    )
    parser.add_argument("--codex-model", default="default", help="写入 BRIEF.md 的 Codex 模型名（default = 沿用 Codex 自身配置）")
    parser.add_argument(
        "--scaffold",
        action="store_true",
        help="为空目录生成 5 分钟起跑的 Vite + Three.js + Vitest + dimillian-probe.ts 骨架（不覆盖已有文件）",
    )
    args = parser.parse_args()

    res = init_project(
        Path(args.target),
        engine_mode=args.engine,
        codex_model=args.codex_model,
        scaffold=args.scaffold,
    )
    print(f"[dimillian-init] Studio ready at: {res['studio_dir']}")
    print(f"  engine_mode : {res['engine_mode']} (codex_model={res['codex_model']})")
    print(f"  created     : {', '.join(res['created']) or '(none - kept existing)'}")
    print(f"  synced      : {', '.join(res['synced'])}")
    if args.scaffold:
        print(f"  scaffolded  : {', '.join(res['scaffolded']) or '(none - kept existing)'}")
    print("  next step   : 若首次使用 Playwright QA，在 dimillian-studio/qa 目录执行 `npm install && npm run install-browser`。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
