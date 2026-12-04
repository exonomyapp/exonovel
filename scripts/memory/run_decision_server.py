#!/usr/bin/env python3
"""Runtime launcher wrapping upstream Excalidraw-rs decision_mcp.py (Julia-1-ONNX) for ExoNovel."""

from __future__ import annotations

import importlib.util
import os
import sys
from pathlib import Path

MEM_ROOT = Path(os.environ.get("EXONOVEL_MEMORY_ROOT", "/root/.exonovel-memory"))
RUNTIME_DIR = MEM_ROOT / "runtime"
MODEL_DIR = Path(
    os.environ.get(
        "DECISION_MODEL_DIR",
        str(MEM_ROOT / "decision-model" / "julia-1-onnx"),
    )
)
PID_FILE = Path("/tmp/exonovel-decision-mcp.pid")
APPLET_ROOT = Path(os.environ.get("APPLET_ROOT", "/app/applet"))


def main() -> None:
    os.environ.setdefault("APPLET_ROOT", str(APPLET_ROOT))
    os.environ.setdefault("DECISION_MODEL_DIR", str(MODEL_DIR))

    upstream_script = RUNTIME_DIR / "decision_mcp.py"
    if not upstream_script.is_file():
        upstream_script = APPLET_ROOT / "scripts" / "memory" / "upstream" / "decision_mcp.py"

    sys.path.insert(0, str(RUNTIME_DIR))
    spec = importlib.util.spec_from_file_location("upstream_decision_mcp", upstream_script)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Unable to load {upstream_script}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    if hasattr(mod, "MODEL_DIR"):
        mod.MODEL_DIR = MODEL_DIR

    PID_FILE.write_text(str(os.getpid()), encoding="utf-8")
    mod.main()


if __name__ == "__main__":
    main()
