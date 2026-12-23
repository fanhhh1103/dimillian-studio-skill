#!/usr/bin/env python3
"""检测 Dimillian 3D 浏览器工作室所需的本机工具链状态。

退出码：核心工具（node / npm / C++ 编译器）齐全为 0，否则为 1。
浏览器仅 Playwright QA 需要，缺失时提示但不影响退出码。
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

BROWSER_ENV_VARS = ("DIMILLIAN_BROWSER", "PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH", "CHROME_PATH")
PATH_BROWSERS = ("chrome-headless-shell", "chromium", "chromium-browser")


def get_version(path: str | None, flag: str = "--version") -> str | None:
    if not path:
        return None
    try:
        r = subprocess.run([path, flag], capture_output=True, text=True, timeout=5)
        text = (r.stdout or r.stderr).strip()
        return text.splitlines()[0] if text else "ok"
    except Exception:
        return "installed"


def playwright_cache_dirs() -> list[Path]:
    custom = os.environ.get("PLAYWRIGHT_BROWSERS_PATH")
    if custom and custom != "0":
        return [Path(custom)]
    dirs = [Path.home() / "Library" / "Caches" / "ms-playwright", Path.home() / ".cache" / "ms-playwright"]
    if os.environ.get("LOCALAPPDATA"):
        dirs.append(Path(os.environ["LOCALAPPDATA"]) / "ms-playwright")
    return dirs


def find_browser() -> str | None:
    for name in BROWSER_ENV_VARS:
        value = os.environ.get(name)
        if value and os.path.exists(value):
            return value
    for cache in playwright_cache_dirs():
        for pattern in ("chromium_headless_shell-*", "chromium-*"):
            hits = sorted(cache.glob(pattern)) if cache.is_dir() else []
            if hits:
                return str(hits[-1])
    return next((p for p in map(shutil.which, PATH_BROWSERS) if p), None)


def check_environment() -> dict:
    specs = [
        ("node", ("node",), "-v", True),
        ("npm", ("npm",), "-v", True),
        ("c++", ("clang++", "g++"), "--version", True),
        ("codex", ("codex",), "--version", False),
        ("claude", ("claude",), "--version", False),
        ("ffmpeg", ("ffmpeg",), "-version", False),
    ]
    tools = {}
    for name, candidates, flag, required in specs:
        path = next((p for p in map(shutil.which, candidates) if p), None)
        tools[name] = {"path": path, "version": get_version(path, flag), "required": required}
    browser = find_browser()
    return {
        "ok": all(v["path"] is not None for v in tools.values() if v["required"]),
        "qa_ready": browser is not None,
        "tools": tools,
        "browser": browser,
        "recommended_engine": "codex" if tools["codex"]["path"] else "swarm",
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="检查 Dimillian 3D 工作室本机工具链")
    parser.add_argument("--json", action="store_true", help="输出 JSON")
    args = parser.parse_args()

    info = check_environment()
    if args.json:
        print(json.dumps(info, ensure_ascii=False, indent=2))
        return 0 if info["ok"] else 1

    print("=== Dimillian 3D Studio Environment Check ===")
    for name, meta in info["tools"].items():
        status = "OK" if meta["path"] else ("MISSING [REQ]" if meta["required"] else "MISSING [OPT]")
        ver = f" ({meta['version']})" if meta["version"] else ""
        print(f"  {name:<10} : {status}{ver}")
    browser = f"OK ({info['browser']})" if info["browser"] else "MISSING [QA] -> cd dimillian-studio/qa && npm install && npm run install-browser"
    print(f"  {'browser':<10} : {browser}")
    print(f"  default engine : {info['recommended_engine']}")
    return 0 if info["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
