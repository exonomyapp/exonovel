#!/usr/bin/env python3
"""Runtime launcher wrapping upstream Excalidraw-rs ladybug_memory_mcp.py for ExoNovel."""

from __future__ import annotations

import importlib.util
import os
import sys
from pathlib import Path

MEM_ROOT = Path(os.environ.get("EXONOVEL_MEMORY_ROOT", "/root/.exonovel-memory"))
RUNTIME_DIR = MEM_ROOT / "runtime"
CACHE_DIR = MEM_ROOT / "cache"
DB_PATH = Path(os.environ.get("LADYBUG_DB_PATH", str(CACHE_DIR / "exonovel.lbug")))
PID_FILE = Path("/tmp/exonovel-ladybug-mcp.pid")
APPLET_ROOT = Path(os.environ.get("APPLET_ROOT", "/app/applet"))


def _exo_watched_fingerprint() -> tuple:
    items: list[tuple[str, int, int]] = []
    if not APPLET_ROOT.exists():
        return ()
    for rel in ("AGENTS.md", "workspace.md", "README.md", "Cargo.toml", "sync-console/README.md"):
        p = APPLET_ROOT / rel
        if p.is_file():
            st = p.stat()
            items.append((str(p), st.st_mtime_ns, st.st_size))
    for sub, exts in (
        (APPLET_ROOT / "docs", (".md", ".json")),
        (APPLET_ROOT / "crates", (".toml",)),
        (APPLET_ROOT / ".agents" / "skills", (".md",)),
    ):
        if not sub.exists():
            continue
        for p in sorted(sub.rglob("*")):
            if p.is_file() and p.suffix in exts:
                st = p.stat()
                items.append((str(p), st.st_mtime_ns, st.st_size))
    return tuple(items)


def main() -> None:
    os.environ.setdefault("APPLET_ROOT", str(APPLET_ROOT))
    os.environ.setdefault("EXONOVEL_REPO_DIR", str(APPLET_ROOT))
    os.environ.setdefault("LADYBUG_DB_PATH", str(DB_PATH))

    upstream_script = RUNTIME_DIR / "ladybug_memory_mcp.py"
    if not upstream_script.is_file():
        upstream_script = APPLET_ROOT / "scripts" / "memory" / "upstream" / "ladybug_memory_mcp.py"

    sys.path.insert(0, str(RUNTIME_DIR))
    spec = importlib.util.spec_from_file_location("upstream_ladybug_memory_mcp", upstream_script)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Unable to load {upstream_script}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    if hasattr(mod, "DB_DIR"):
        mod.DB_DIR = CACHE_DIR
    if hasattr(mod, "DB_PATH"):
        mod.DB_PATH = DB_PATH
    if hasattr(mod, "_watched_fingerprint"):
        mod._watched_fingerprint = _exo_watched_fingerprint

    PID_FILE.write_text(str(os.getpid()), encoding="utf-8")
    mod.main()


if __name__ == "__main__":
    main()
