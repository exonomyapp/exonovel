#!/usr/bin/env python3
"""Event-driven bootstrapper & hot-swapper for ExoNovel memory tooling and OpenCode v2."""

from __future__ import annotations

import argparse
import datetime
import fcntl
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request
from pathlib import Path

APPLET_ROOT = Path(os.environ.get("APPLET_ROOT", "/app/applet"))
sys.path.insert(0, str(APPLET_ROOT / "scripts" / "memory"))

import upstream_parser as up  # noqa: E402

MEM_ROOT = Path(os.environ.get("EXONOVEL_MEMORY_ROOT", "/root/.exonovel-memory"))
BIN_DIR = MEM_ROOT / "bin"
CACHE_DIR = MEM_ROOT / "cache"
RUNTIME_DIR = MEM_ROOT / "runtime"
LOGS_DIR = MEM_ROOT / "logs"
VENV_DIR = MEM_ROOT / "ladybug-venv"
DECISION_VENV_DIR = MEM_ROOT / "decision-venv"
DECISION_MODEL_DIR = MEM_ROOT / "decision-model" / "julia-1-onnx"
OPENCODE_CFG_DIR = MEM_ROOT / "opencode-config"
OPENCODE_CFG_FILE = OPENCODE_CFG_DIR / "opencode.jsonc"
STATE_FILE = RUNTIME_DIR / "state.json"
PROGRESS_FILE = RUNTIME_DIR / "progress.json"
SCHEMA_EXT_FILE = RUNTIME_DIR / "upstream_schema.json"
PID_FILE = Path("/tmp/exonovel-ladybug-mcp.pid")
DECISION_PID_FILE = Path("/tmp/exonovel-decision-mcp.pid")
LOCK_FILE = Path("/tmp/exonovel-memory-bootstrap.lock")
LADYBUG_HOST = os.environ.get("LADYBUG_HOST", "127.0.0.1")
LADYBUG_PORT = int(os.environ.get("LADYBUG_PORT", "3177"))
DECISION_PORT = int(os.environ.get("DECISION_PORT", "3178"))
MANIFEST_PATH = APPLET_ROOT / "docs" / "memory-upstream.json"
VENDORED_DIR = APPLET_ROOT / "scripts" / "memory" / "upstream"

DEFAULT_MODEL_TIERS: dict[str, str] = {
    "L": "opencode/hy4-flash-free",
    "M": "opencode/deepseek-v4.1-flash-free",
    "S": "opencode/nemotron-3.5-lightning-free",
    "D": "local/julia-1-onnx",
}

TIER_FALLBACK_ORDER: dict[str, tuple[str, ...]] = {
    "L": (
        "opencode/hy4-flash-free",
        "opencode/deepseek-v4.1-flash-free",
        "opencode/big-pickle",
        "opencode/minimax-m2.5-free",
        "opencode/nemotron-3.5-lightning-free",
    ),
    "M": (
        "opencode/deepseek-v4.1-flash-free",
        "opencode/big-pickle",
        "opencode/hy4-flash-free",
        "opencode/minimax-m2.5-free",
        "opencode/nemotron-3.5-lightning-free",
    ),
    "S": (
        "opencode/nemotron-3.5-lightning-free",
        "opencode/big-pickle",
        "opencode/deepseek-v4.1-flash-free",
        "opencode/hy4-flash-free",
        "opencode/minimax-m2.5-free",
    ),
}


def _now_iso() -> str:
    return (
        datetime.datetime.now(datetime.timezone.utc)
        .isoformat()
        .replace("+00:00", "Z")
    )


def _write_progress(
    active: bool,
    percent: int,
    phase: str,
    description: str,
    reason: str = "startup",
    error: str | None = None,
) -> None:
    RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
    payload = {
        "active": bool(active),
        "percent": max(0, min(100, int(percent))),
        "phase": phase,
        "description": description,
        "reason": reason,
        "updated_at": _now_iso(),
        "error": error,
    }
    tmp_path = RUNTIME_DIR / f".progress.{os.getpid()}.tmp"
    tmp_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    tmp_path.replace(PROGRESS_FILE)


def _load_state() -> dict:
    if not STATE_FILE.is_file():
        return {}
    try:
        return json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _save_state(state: dict) -> None:
    RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
    tmp_path = RUNTIME_DIR / f".state.{os.getpid()}.tmp"
    tmp_path.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")
    tmp_path.replace(STATE_FILE)


def _local_tooling_digest() -> str:
    """Hash our own repo scripts & lessons so local updates immediately swap the running version."""
    h = hashlib.sha256()
    watched = [
        APPLET_ROOT / "scripts" / "memory" / "upstream_parser.py",
        APPLET_ROOT / "scripts" / "memory" / "bootstrap_memory.py",
        APPLET_ROOT / "scripts" / "memory" / "run_ladybug_server.py",
        APPLET_ROOT / "scripts" / "memory" / "run_decision_server.py",
        APPLET_ROOT / "scripts" / "memory" / "sync_ladybug_memory.py",
        APPLET_ROOT / "scripts" / "memory" / "mem.py",
        APPLET_ROOT / "docs" / "memory-upstream.json",
        APPLET_ROOT / "docs" / "memory-lessons.json",
    ]
    for p in watched:
        h.update(p.name.encode("utf-8"))
        if p.is_file():
            h.update(p.read_bytes())
    return h.hexdigest()


def _source_code_digest() -> str:
    """Stat digest of source code & build manifests requiring codebase-memory AST re-indexing."""
    h = hashlib.sha256()
    p = APPLET_ROOT / "Cargo.toml"
    if p.is_file():
        st = p.stat()
        h.update(f"Cargo.toml:{st.st_mtime_ns}:{st.st_size};".encode("utf-8"))
    for sub in ("crates", "sync-console"):
        root = APPLET_ROOT / sub
        if not root.is_dir():
            continue
        for item in sorted(root.rglob("*")):
            rel_str = str(item.relative_to(APPLET_ROOT))
            if (
                "node_modules/" in rel_str
                or "/dist/" in rel_str
                or "test-results/" in rel_str
            ):
                continue
            if item.is_file() and item.suffix in (".rs", ".ts", ".tsx", ".toml", ".json"):
                st = item.stat()
                h.update(f"{rel_str}:{st.st_mtime_ns}:{st.st_size};".encode("utf-8"))
    return h.hexdigest()


def _docs_digest() -> str:
    """Stat digest of ADRs, guides, session notes, and skills synced rapidly via LadybugDB /sync."""
    h = hashlib.sha256()
    for rel in ("AGENTS.md", "workspace.md", "README.md", "docs/session.md", "docs/memory-lessons.json"):
        p = APPLET_ROOT / rel
        if p.is_file():
            st = p.stat()
            h.update(f"{rel}:{st.st_mtime_ns}:{st.st_size};".encode("utf-8"))
    for sub in ("docs", ".agents/skills"):
        root = APPLET_ROOT / sub
        if not root.is_dir():
            continue
        for item in sorted(root.rglob("*")):
            if item.is_file() and item.suffix in (".md", ".json"):
                st = item.stat()
                h.update(f"{item.relative_to(APPLET_ROOT)}:{st.st_mtime_ns}:{st.st_size};".encode("utf-8"))
    return h.hexdigest()


def _codebase_digest() -> str:
    """Combined digest of source AST files and Markdown docs for legacy state fields."""
    return hashlib.sha256(f"{_source_code_digest()}:{_docs_digest()}".encode("utf-8")).hexdigest()


def _http_ok(url: str, timeout: float = 1.5) -> bool:
    try:
        req = urllib.request.Request(url, method="GET")
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return 200 <= r.status < 300
    except Exception:
        return False


def _stop_pid_if_running(pid_file: Path = PID_FILE) -> None:
    if not pid_file.is_file():
        return
    try:
        pid = int(pid_file.read_text(encoding="utf-8").strip())
    except Exception:
        return
    if pid <= 1 or pid == os.getpid():
        return
    try:
        os.kill(pid, 15)  # SIGTERM
        for _ in range(15):
            time.sleep(0.2)
            try:
                os.kill(pid, 0)
            except ProcessLookupError:
                break
    except ProcessLookupError:
        pass
    except Exception:
        pass


def _ensure_uv(uv_url: str) -> Path:
    uv_bin = BIN_DIR / "uv"
    if uv_bin.is_file() and os.access(uv_bin, os.X_OK):
        ln = Path("/usr/local/bin/uv")
        if not ln.exists() or ln.resolve() != uv_bin:
            ln.unlink(missing_ok=True)
            ln.symlink_to(uv_bin)
        return uv_bin

    BIN_DIR.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ, UV_UNMANAGED_INSTALL=str(BIN_DIR))
    script_bytes = up.fetch_url(uv_url, timeout=30.0)
    proc = subprocess.run(
        ["sh", "-s"],
        input=script_bytes,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        timeout=90,
        check=False,
    )
    if proc.returncode != 0 or not uv_bin.is_file():
        raise RuntimeError(
            f"uv install failed ({proc.returncode}): {proc.stdout.decode(errors='replace')[-400:]}"
        )
    uv_bin.chmod(0o755)
    ln = Path("/usr/local/bin/uv")
    ln.unlink(missing_ok=True)
    ln.symlink_to(uv_bin)
    return uv_bin


def _ensure_codebase_memory(specs: dict, state: dict) -> tuple[bool, str]:
    target_ver = specs["codebase_memory_version"]
    bin_path = BIN_DIR / "codebase-memory-mcp"
    sys_link = Path("/usr/local/bin/codebase-memory-mcp")
    cur_ver = ""
    if bin_path.is_file() and os.access(bin_path, os.X_OK):
        r = subprocess.run(
            [str(bin_path), "--version"],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            timeout=5,
            check=False,
        )
        if r.returncode == 0:
            cur_ver = r.stdout.strip()

    expected_ver = target_ver.lstrip("v")
    already_matches = bool(
        cur_ver
        and (expected_ver in cur_ver or state.get("codebase_memory_version") == target_ver)
    )
    if already_matches:
        if not sys_link.exists() or sys_link.resolve() != bin_path:
            sys_link.unlink(missing_ok=True)
            sys_link.symlink_to(bin_path)
        return False, cur_ver

    BIN_DIR.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        checksums_txt = up.fetch_url(specs["codebase_memory_checksum_url"], timeout=30.0).decode(
            "utf-8", errors="replace"
        )
        expected_hash = ""
        for line in checksums_txt.splitlines():
            if line.strip().endswith("codebase-memory-mcp-linux-amd64-portable.tar.gz"):
                expected_hash = line.strip().split()[0].lower()
                break
        if not expected_hash:
            raise RuntimeError("Missing SHA-256 entry for portable archive in checksums.txt")

        tar_bytes = up.fetch_url(specs["codebase_memory_tar_url"], timeout=60.0)
        actual_hash = hashlib.sha256(tar_bytes).hexdigest().lower()
        if actual_hash != expected_hash:
            raise RuntimeError(
                f"Checksum mismatch for codebase-memory-mcp ({actual_hash} != {expected_hash})"
            )

        tar_path = tmp / "cbm.tar.gz"
        tar_path.write_bytes(tar_bytes)
        with tarfile.open(tar_path, "r:gz") as tf:
            tf.extractall(tmp)

        extracted = None
        for cand in tmp.rglob("codebase-memory-mcp*"):
            if cand.is_file() and not cand.name.endswith(".tar.gz"):
                extracted = cand
                break
        if extracted is None:
            raise RuntimeError("Binary not found inside codebase-memory-mcp archive")

        shutil.copy2(extracted, bin_path)
        bin_path.chmod(0o755)
        sys_link.unlink(missing_ok=True)
        sys_link.symlink_to(bin_path)
        subprocess.run(
            [str(sys_link), "config", "set", "ui_enabled", "false"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=10,
            check=False,
        )

    cache_cbm = Path("/root/.cache/codebase-memory-mcp")
    if cache_cbm.is_symlink():
        cache_cbm.unlink()
    cache_cbm.mkdir(parents=True, exist_ok=True)

    r = subprocess.run(
        [str(bin_path), "--version"],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        timeout=5,
        check=False,
    )
    return True, (r.stdout.strip() or target_ver)


def _ensure_opencode(specs: dict) -> tuple[bool, str]:
    """Install/upgrade anomalyco/opencode v2.x portable binary (never v1.x) outside /app/applet."""
    target_ver = str(specs.get("opencode_version") or "2.4.3").lstrip("v")
    expected_sha = str(specs.get("opencode_sha256") or "").lower()
    tar_url = str(
        specs.get("opencode_tar_url")
        or f"https://github.com/anomalyco/opencode/releases/download/v{target_ver}/opencode-linux-x64.tar.gz"
    )
    checksum_url = str(
        specs.get("opencode_checksum_url")
        or f"https://github.com/anomalyco/opencode/releases/download/v{target_ver}/SHA256SUMS"
    )
    bin_path = BIN_DIR / "opencode"
    sys_link = Path("/usr/local/bin/opencode")

    cur_ver = ""
    if bin_path.is_file() and os.access(bin_path, os.X_OK):
        r = subprocess.run(
            [str(bin_path), "--version"],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            timeout=5,
            check=False,
        )
        if r.returncode == 0:
            cur_ver = r.stdout.strip()

    if cur_ver and target_ver in cur_ver:
        if not sys_link.exists() or sys_link.resolve() != bin_path:
            sys_link.unlink(missing_ok=True)
            sys_link.symlink_to(bin_path)
        return False, cur_ver

    if not expected_sha and checksum_url:
        try:
            expected_sha = up.resolve_release_sha256(
                checksum_url, "opencode-linux-x64.tar.gz"
            )
        except Exception:
            expected_sha = ""

    BIN_DIR.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        tar_bytes = up.fetch_url(tar_url, timeout=90.0)
        actual_sha = hashlib.sha256(tar_bytes).hexdigest().lower()
        if expected_sha and actual_sha != expected_sha:
            raise RuntimeError(
                f"Checksum mismatch for opencode v{target_ver} ({actual_sha} != {expected_sha})"
            )
        tar_path = tmp / "opencode.tar.gz"
        tar_path.write_bytes(tar_bytes)
        with tarfile.open(tar_path, "r:gz") as tf:
            tf.extractall(tmp)
        extracted = None
        for cand in tmp.rglob("opencode"):
            if cand.is_file():
                extracted = cand
                break
        if extracted is None:
            raise RuntimeError("opencode binary not found in downloaded archive")
        shutil.copy2(extracted, bin_path)
        bin_path.chmod(0o755)
        sys_link.unlink(missing_ok=True)
        sys_link.symlink_to(bin_path)

    r = subprocess.run(
        [str(bin_path), "--version"],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        timeout=5,
        check=False,
    )
    return True, (r.stdout.strip() or target_ver)


def _discover_free_opencode_models(fallback_whitelist: list[str]) -> list[str]:
    """Verify live Free OpenCode models (zero input/output cost on models.dev or -free/big-pickle)."""
    oc_bin = Path("/usr/local/bin/opencode")
    if not oc_bin.is_file():
        return fallback_whitelist

    probe_dir = Path("/tmp/exo-opencode-probe")
    (probe_dir / "opencode").mkdir(parents=True, exist_ok=True)
    env = dict(os.environ, XDG_CONFIG_HOME=str(probe_dir))

    live_catalog: list[str] = []
    try:
        r = subprocess.run(
            [str(oc_bin), "models", "--standalone"],
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=12,
            check=False,
        )
        if r.returncode == 0:
            live_catalog = [
                line.strip()
                for line in r.stdout.splitlines()
                if line.strip().startswith("opencode/")
            ]
    except Exception:
        live_catalog = []

    free_registry: set[str] = set()
    try:
        req = urllib.request.Request(
            "https://models.dev/api.json",
            headers={"User-Agent": "ExoNovel-Memory-Bridge/1.0"},
        )
        with urllib.request.urlopen(req, timeout=6.0) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        oc_models = data.get("opencode", {}).get("models", {})
        if isinstance(oc_models, dict):
            for mid, meta in oc_models.items():
                cost = meta.get("cost") if isinstance(meta, dict) else None
                if isinstance(cost, dict) and cost.get("input") == 0 and cost.get("output") == 0:
                    free_registry.add(f"opencode/{mid}")
    except Exception:
        free_registry = set()

    if live_catalog:
        verified = [
            mid
            for mid in live_catalog
            if (mid in free_registry if free_registry else (mid.endswith("-free") or mid == "opencode/big-pickle"))
        ]
        if verified:
            return [m.removeprefix("opencode/") for m in verified]
    return fallback_whitelist


def _normalize_model_id(raw_id: str) -> str:
    cleaned = str(raw_id or "").strip()
    if not cleaned:
        return ""
    return cleaned if cleaned.startswith("opencode/") else f"opencode/{cleaned}"


def _pick_dynamic_fallback_for_tier(tier: str, available: list[str]) -> str:
    if not available:
        return ""
    if tier == "S":
        keywords = ("lightning", "nano", "mini", "lite", "small", "flash")
    elif tier == "M":
        keywords = ("flash", "deepseek", "qwen", "big-pickle")
    else:
        keywords = ("pro", "large", "coder", "big-pickle", "deepseek", "hy")
    for kw in keywords:
        for mid in available:
            if kw in mid.lower():
                return mid
    return available[0]


def _reconcile_tier_models(
    raw_tiers: dict[str, str],
    free_models: list[str],
) -> tuple[dict[str, str], dict[str, dict[str, str]]]:
    """Verify OpenCode Free L/M/S models and keep D locked to local/julia-1-onnx."""
    available_set = set(free_models)
    resolved: dict[str, str] = {}
    repaired: dict[str, dict[str, str]] = {}

    for tier in ("L", "M", "S"):
        requested = _normalize_model_id(raw_tiers.get(tier) or DEFAULT_MODEL_TIERS[tier])
        if requested and requested in available_set:
            resolved[tier] = requested
            continue

        chosen = ""
        for cand in TIER_FALLBACK_ORDER.get(tier, ()):
            if cand in available_set:
                chosen = cand
                break
        if not chosen:
            chosen = _pick_dynamic_fallback_for_tier(tier, free_models) or requested
        resolved[tier] = chosen
        if chosen != requested:
            repaired[tier] = {
                "requested": requested,
                "resolved": chosen,
                "reason": "upstream model unavailable in live free OpenCode catalog",
            }

    resolved["D"] = "local/julia-1-onnx"
    return resolved, repaired


def _sync_opencode_config(
    bundle: dict,
) -> tuple[bool, list[str], dict[str, str], dict[str, dict[str, str]]]:
    OPENCODE_CFG_DIR.mkdir(parents=True, exist_ok=True)
    root_cfg = Path("/root/.config")
    root_cfg.mkdir(parents=True, exist_ok=True)
    oc_link = root_cfg / "opencode"
    if oc_link.is_dir() and not oc_link.is_symlink():
        shutil.rmtree(oc_link, ignore_errors=True)
    if not oc_link.exists() or oc_link.resolve() != OPENCODE_CFG_DIR:
        oc_link.unlink(missing_ok=True)
        oc_link.symlink_to(OPENCODE_CFG_DIR)

    fallback_whitelist = [
        "big-pickle",
        "deepseek-v4.1-flash-free",
        "nemotron-3.5-lightning-free",
    ]
    raw_oc = bundle["files"].get("scripts/factory/opencode.jsonc")
    if raw_oc:
        try:
            parsed = json.loads(raw_oc.decode("utf-8", errors="replace"))
            wl = parsed.get("provider", {}).get("opencode", {}).get("whitelist")
            if isinstance(wl, list) and wl:
                fallback_whitelist = [str(m).removeprefix("opencode/") for m in wl]
        except Exception:
            pass

    free_short_names = _discover_free_opencode_models(fallback_whitelist)
    free_models_prefixed = [f"opencode/{m}" for m in free_short_names]
    raw_tiers = bundle.get("model_tiers") or dict(DEFAULT_MODEL_TIERS)
    resolved_tiers, repaired_tiers = _reconcile_tier_models(raw_tiers, free_models_prefixed)

    cfg = {
        "$schema": "https://opencode.ai/config.json",
        "model": resolved_tiers.get("L") or free_models_prefixed[0],
        "small_model": resolved_tiers.get("S") or free_models_prefixed[0],
        "enabled_providers": ["opencode"],
        "provider": {
            "opencode": {
                "whitelist": free_short_names,
            }
        },
        "mcp": {
            "ladybug-memory": {
                "type": "remote",
                "url": f"http://{LADYBUG_HOST}:{LADYBUG_PORT}/mcp/",
                "enabled": True,
            },
            "codebase-memory": {
                "type": "local",
                "command": ["/usr/local/bin/codebase-memory-mcp"],
                "enabled": True,
            },
            "decision-model": {
                "type": "remote",
                "url": f"http://{LADYBUG_HOST}:{DECISION_PORT}/mcp/",
                "enabled": True,
            },
        },
    }
    serialized = json.dumps(cfg, indent=2) + "\n"
    changed = not OPENCODE_CFG_FILE.is_file() or OPENCODE_CFG_FILE.read_text(encoding="utf-8") != serialized
    if changed:
        OPENCODE_CFG_FILE.write_text(serialized, encoding="utf-8")
    return changed, free_models_prefixed, resolved_tiers, repaired_tiers


def _ensure_ladybug_venv(uv_bin: Path, pip_specs: list[str], state: dict) -> bool:
    venv_py = VENV_DIR / "bin" / "python"
    changed = False
    if not venv_py.is_file():
        r = subprocess.run(
            [str(uv_bin), "venv", str(VENV_DIR), "--python", "python3"],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            timeout=60,
            check=False,
        )
        if r.returncode != 0 or not venv_py.is_file():
            raise RuntimeError(f"uv venv failed: {r.stdout[-400:]}")
        changed = True

    if changed or state.get("ladybug_pip_specs") != pip_specs:
        r = subprocess.run(
            [str(uv_bin), "pip", "install", "--python", str(venv_py), "--upgrade", *pip_specs],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            timeout=180,
            check=False,
        )
        if r.returncode != 0:
            raise RuntimeError(f"uv pip install failed: {r.stdout[-500:]}")
        changed = True
    return changed


def _fetch_or_fallback(
    offline: bool, state: dict, force: bool, skip_live_etag: bool = False
) -> dict:
    manifest = up.load_manifest(MANIFEST_PATH)
    live_meta: dict[str, str] | None = None
    files: dict[str, bytes] = {}
    used_live = False
    new_etag: str | None = state.get("upstream_etag")
    etag_changed = False
    checked_live = False

    if not offline and (
        not skip_live_etag
        or force
        or not (RUNTIME_DIR / "ladybug_memory_mcp.py").is_file()
        or not (RUNTIME_DIR / "archon-config.yaml").is_file()
    ):
        checked_live = True
        try:
            probe_etag = None if force else state.get("upstream_etag")
            etag_changed, new_etag, live_meta = up.check_upstream_etag(last_etag=probe_etag, timeout=6.0)
            prev_sha = str((state.get("upstream_commit") or {}).get("commit_sha") or "")
            live_sha = str((live_meta or {}).get("commit_sha") or "")
            commit_differs = bool(etag_changed and (not live_sha or live_sha != prev_sha))
            if (
                force
                or commit_differs
                or not (RUNTIME_DIR / "ladybug_memory_mcp.py").is_file()
                or not (RUNTIME_DIR / "archon-config.yaml").is_file()
            ):
                for rel in up.WATCHED_FILES:
                    files[rel] = up.fetch_upstream_raw(rel, timeout=10.0)
                used_live = True
                etag_changed = True
            else:
                etag_changed = False
        except Exception:
            files = {}
            used_live = False

    if not used_live:
        for rel, vend_name in (
            ("scripts/factory/ladybug_memory_mcp.py", "ladybug_memory_mcp.py"),
            ("scripts/factory/sync_ladybug_memory.py", "sync_ladybug_memory.py"),
            ("scripts/factory/decision_mcp.py", "decision_mcp.py"),
            ("scripts/factory/opencode.jsonc", "opencode.jsonc"),
            ("scripts/factory/archon-config.yaml", "archon-config.yaml"),
        ):
            cached = RUNTIME_DIR / vend_name
            vendored = VENDORED_DIR / vend_name
            if cached.is_file() and not force:
                files[rel] = cached.read_bytes()
            elif vendored.is_file():
                files[rel] = vendored.read_bytes()
        specs = state.get("specs") or manifest.get("tooling") or {
            "codebase_memory_version": "v0.12.1",
            "codebase_memory_tar_url": "https://github.com/DeusData/codebase-memory-mcp/releases/download/v0.12.1/codebase-memory-mcp-linux-amd64-portable.tar.gz",
            "codebase_memory_checksum_url": "https://github.com/DeusData/codebase-memory-mcp/releases/download/v0.12.1/checksums.txt",
            "opencode_version": "2.4.4",
            "opencode_sha256": "",
            "opencode_tar_url": "https://github.com/anomalyco/opencode/releases/download/v2.4.4/opencode-linux-x64.tar.gz",
            "uv_installer_url": "https://astral.sh/uv/install.sh",
            "ladybug_pip_specs": ["ladybug", "mcp", "starlette", "uvicorn"],
            "decision_pip_specs": ["onnxruntime", "tokenizers", "numpy", "mcp", "starlette", "uvicorn"],
            "julia_model_id": "local/julia-1-onnx",
            "julia_model_repo": "SupersonicLabs/Julia-1-ONNX",
            "julia_model_sha": "",
            "julia_model_files": ["tokenizer.json", "tokenizer_config.json", "model.onnx", "model.onnx.data"],
        }
    else:
        rehydrate_txt = files["scripts/factory/rehydrate.sh"].decode("utf-8", errors="replace")
        specs = up.parse_memory_specs_from_rehydrate(rehydrate_txt)

    archon_bytes = files.get("scripts/factory/archon-config.yaml")
    if archon_bytes:
        model_tiers = up.parse_model_tiers_from_archon_yaml(
            archon_bytes.decode("utf-8", errors="replace")
        )
    else:
        model_tiers = (
            state.get("upstream_model_tiers")
            or manifest.get("model_tiers")
            or dict(DEFAULT_MODEL_TIERS)
        )
        model_tiers["D"] = "local/julia-1-onnx"

    return {
        "used_live": used_live,
        "checked_live": checked_live,
        "etag_changed": etag_changed,
        "upstream_etag": new_etag,
        "commit": live_meta or state.get("upstream_commit") or manifest.get("upstream", {}),
        "specs": specs,
        "model_tiers": model_tiers,
        "files": files,
    }


def _sync_runtime_scripts(bundle: dict) -> bool:
    RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
    server_changed = False

    mcp_bytes = bundle["files"].get("scripts/factory/ladybug_memory_mcp.py")
    if mcp_bytes:
        mcp_text = mcp_bytes.decode("utf-8", errors="replace")
        valid, _reason = up.validate_ladybug_server_script(mcp_text)
        if not valid:
            fallback = VENDORED_DIR / "ladybug_memory_mcp.py"
            if fallback.is_file():
                mcp_bytes = fallback.read_bytes()
        dest_mcp = RUNTIME_DIR / "ladybug_memory_mcp.py"
        if not dest_mcp.is_file() or dest_mcp.read_bytes() != mcp_bytes:
            dest_mcp.write_bytes(mcp_bytes)
            dest_mcp.chmod(0o755)
            server_changed = True

    sync_up_bytes = bundle["files"].get("scripts/factory/sync_ladybug_memory.py")
    if sync_up_bytes:
        up_text = sync_up_bytes.decode("utf-8", errors="replace")
        extra_ddl = up.extract_extra_ddl_from_sync_py(up_text)
        SCHEMA_EXT_FILE.write_text(
            json.dumps({"extra_ddl": extra_ddl}, indent=2) + "\n",
            encoding="utf-8",
        )
        (RUNTIME_DIR / "upstream_sync_ladybug_memory.py").write_bytes(sync_up_bytes)

    for rel, dest_name in (
        ("scripts/factory/opencode.jsonc", "opencode.jsonc"),
        ("scripts/factory/archon-config.yaml", "archon-config.yaml"),
    ):
        raw = bundle["files"].get(rel)
        if raw:
            dest = RUNTIME_DIR / dest_name
            if not dest.is_file() or dest.read_bytes() != raw:
                dest.write_bytes(raw)

    dec_bytes = bundle["files"].get("scripts/factory/decision_mcp.py")
    if dec_bytes:
        dec_text = dec_bytes.decode("utf-8", errors="replace")
        valid_dec, _reason_dec = up.validate_decision_server_script(dec_text)
        if not valid_dec:
            fallback_dec = VENDORED_DIR / "decision_mcp.py"
            if fallback_dec.is_file():
                dec_bytes = fallback_dec.read_bytes()
        dest_dec = RUNTIME_DIR / "decision_mcp.py"
        if not dest_dec.is_file() or dest_dec.read_bytes() != dec_bytes:
            dest_dec.write_bytes(dec_bytes)
            dest_dec.chmod(0o755)
            server_changed = True

    exo_sync = APPLET_ROOT / "scripts" / "memory" / "sync_ladybug_memory.py"
    dest_sync = RUNTIME_DIR / "sync_ladybug_memory.py"
    exo_bytes = exo_sync.read_bytes()
    if not dest_sync.is_file() or dest_sync.read_bytes() != exo_bytes:
        dest_sync.write_bytes(exo_bytes)
        dest_sync.chmod(0o755)
        server_changed = True

    exo_runner = APPLET_ROOT / "scripts" / "memory" / "run_ladybug_server.py"
    dest_runner = RUNTIME_DIR / "run_ladybug_server.py"
    runner_bytes = exo_runner.read_bytes()
    if not dest_runner.is_file() or dest_runner.read_bytes() != runner_bytes:
        dest_runner.write_bytes(runner_bytes)
        dest_runner.chmod(0o755)
        server_changed = True

    exo_dec_runner = APPLET_ROOT / "scripts" / "memory" / "run_decision_server.py"
    if exo_dec_runner.is_file():
        dest_dec_runner = RUNTIME_DIR / "run_decision_server.py"
        dec_runner_bytes = exo_dec_runner.read_bytes()
        if not dest_dec_runner.is_file() or dest_dec_runner.read_bytes() != dec_runner_bytes:
            dest_dec_runner.write_bytes(dec_runner_bytes)
            dest_dec_runner.chmod(0o755)
            server_changed = True

    return server_changed


def _ensure_decision_venv(uv_bin: Path, pip_specs: list[str], state: dict) -> bool:
    venv_py = DECISION_VENV_DIR / "bin" / "python"
    changed = False
    if not venv_py.is_file():
        r = subprocess.run(
            [str(uv_bin), "venv", str(DECISION_VENV_DIR), "--python", "python3"],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            timeout=60,
            check=False,
        )
        if r.returncode != 0 or not venv_py.is_file():
            raise RuntimeError(f"decision uv venv failed: {r.stdout[-400:]}")
        changed = True

    if changed or state.get("decision_pip_specs") != pip_specs:
        r = subprocess.run(
            [str(uv_bin), "pip", "install", "--python", str(venv_py), "--upgrade", *pip_specs],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            timeout=240,
            check=False,
        )
        if r.returncode != 0:
            raise RuntimeError(f"decision uv pip install failed: {r.stdout[-500:]}")
        changed = True
    return changed


def _ensure_julia_model(specs: dict, reason: str, force: bool = False) -> tuple[bool, str]:
    repo = str(specs.get("julia_model_repo") or "SupersonicLabs/Julia-1-ONNX")
    files = list(
        specs.get("julia_model_files")
        or ["tokenizer.json", "tokenizer_config.json", "model.onnx", "model.onnx.data"]
    )
    target_sha = str(specs.get("julia_model_sha") or "").strip()
    DECISION_MODEL_DIR.mkdir(parents=True, exist_ok=True)
    sha_file = DECISION_MODEL_DIR / ".upstream-sha"
    local_sha = sha_file.read_text(encoding="utf-8").strip() if sha_file.is_file() else ""
    files_ready = all((DECISION_MODEL_DIR / f).is_file() and (DECISION_MODEL_DIR / f).stat().st_size > 0 for f in files)

    if files_ready and not force and (not target_sha or target_sha == local_sha):
        return False, local_sha or target_sha

    updated = False
    all_ok = True
    for idx, fname in enumerate(files):
        dest = DECISION_MODEL_DIR / fname
        need_file = force or (target_sha and target_sha != local_sha) or not dest.is_file() or dest.stat().st_size == 0
        if not need_file:
            continue
        url = f"https://huggingface.co/{repo}/resolve/main/{fname}"
        tmp = DECISION_MODEL_DIR / f"{fname}.tmp"
        _write_progress(
            True,
            76 + min(6, idx * 2),
            "decision-model",
            f"Downloading D: Julia-1-ONNX ({fname})...",
            reason,
        )
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "ExoNovel-Memory-Sync"})
            with urllib.request.urlopen(req, timeout=180.0) as resp, open(tmp, "wb") as fh:
                while True:
                    chunk = resp.read(1024 * 512)
                    if not chunk:
                        break
                    fh.write(chunk)
            if tmp.stat().st_size == 0:
                raise RuntimeError(f"Empty download for {fname}")
            tmp.replace(dest)
            updated = True
        except Exception:
            tmp.unlink(missing_ok=True)
            all_ok = False
    if all_ok and target_sha:
        sha_file.write_text(target_sha + "\n", encoding="utf-8")
    return updated, target_sha or local_sha


def _ensure_decision_daemon(force_restart: bool) -> dict:
    health_url = f"http://{LADYBUG_HOST}:{DECISION_PORT}/health"
    if force_restart:
        _stop_pid_if_running(DECISION_PID_FILE)

    runner = RUNTIME_DIR / "run_decision_server.py"
    dec_script = RUNTIME_DIR / "decision_mcp.py"
    venv_py = DECISION_VENV_DIR / "bin" / "python"
    if not runner.is_file() or not dec_script.is_file() or not venv_py.is_file():
        return {"ok": False, "ready": False, "error": "decision runtime pending"}

    if not _http_ok(health_url, timeout=1.5):
        LOGS_DIR.mkdir(parents=True, exist_ok=True)
        log_path = LOGS_DIR / "decision-mcp.log"
        env = dict(
            os.environ,
            EXONOVEL_MEMORY_ROOT=str(MEM_ROOT),
            DECISION_MODEL_DIR=str(DECISION_MODEL_DIR),
            APPLET_ROOT=str(APPLET_ROOT),
        )
        with open(log_path, "ab") as lf:
            subprocess.Popen(
                [
                    str(venv_py),
                    str(runner),
                    "--transport",
                    "sse",
                    "--host",
                    LADYBUG_HOST,
                    "--port",
                    str(DECISION_PORT),
                ],
                cwd=str(RUNTIME_DIR),
                env=env,
                stdin=subprocess.DEVNULL,
                stdout=lf,
                stderr=lf,
                start_new_session=True,
            )
        for _ in range(45):
            if _http_ok(health_url, timeout=1.0):
                break
            time.sleep(0.25)

    try:
        with urllib.request.urlopen(health_url, timeout=3.0) as r:
            return json.loads(r.read().decode("utf-8"))
    except Exception as exc:
        return {"ok": False, "ready": False, "error": str(exc)}


def _ensure_ladybug_daemon(force_restart: bool, do_sync: bool = True) -> dict:
    health_url = f"http://{LADYBUG_HOST}:{LADYBUG_PORT}/health"
    sync_url = f"http://{LADYBUG_HOST}:{LADYBUG_PORT}/sync"
    if force_restart:
        _stop_pid_if_running(PID_FILE)

    started = False
    if not _http_ok(health_url, timeout=1.5):
        LOGS_DIR.mkdir(parents=True, exist_ok=True)
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        log_path = LOGS_DIR / "ladybug-mcp.log"
        venv_py = VENV_DIR / "bin" / "python"
        runner = RUNTIME_DIR / "run_ladybug_server.py"
        env = dict(
            os.environ,
            EXONOVEL_MEMORY_ROOT=str(MEM_ROOT),
            LADYBUG_DB_PATH=str(CACHE_DIR / "exonovel.lbug"),
            APPLET_ROOT=str(APPLET_ROOT),
            EXONOVEL_REPO_DIR=str(APPLET_ROOT),
        )
        with open(log_path, "ab") as lf:
            subprocess.Popen(
                [
                    str(venv_py),
                    str(runner),
                    "--transport",
                    "sse",
                    "--host",
                    LADYBUG_HOST,
                    "--port",
                    str(LADYBUG_PORT),
                ],
                cwd=str(RUNTIME_DIR),
                env=env,
                stdin=subprocess.DEVNULL,
                stdout=lf,
                stderr=lf,
                start_new_session=True,
            )
        started = True
        for _ in range(30):
            if _http_ok(health_url, timeout=1.0):
                break
            time.sleep(0.25)

    if do_sync and not started:
        try:
            req = urllib.request.Request(sync_url, method="POST", data=b"{}")
            with urllib.request.urlopen(req, timeout=8.0) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception:
            pass
    with urllib.request.urlopen(health_url, timeout=3.0) as r:
        return json.loads(r.read().decode("utf-8"))


def _index_codebase(force: bool) -> dict:
    cbm = Path("/usr/local/bin/codebase-memory-mcp")
    if not cbm.is_file():
        return {"ok": False, "error": "codebase-memory-mcp not installed"}

    if not force:
        proj_out = subprocess.run(
            [str(cbm), "cli", "list_projects"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=10,
            check=False,
        )
        if proj_out.returncode == 0 and str(APPLET_ROOT) in proj_out.stdout:
            return {"ok": True, "skipped": True, "reason": "code digest unchanged"}

    payload = json.dumps({"repo_path": str(APPLET_ROOT), "mode": "fast"})
    r = subprocess.run(
        [str(cbm), "cli", "index_repository", payload],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        timeout=90,
        check=False,
    )
    if r.returncode != 0:
        r2 = subprocess.run(
            [str(cbm), "cli", "index_repository", "--repo_path", str(APPLET_ROOT)],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=90,
            check=False,
        )
        if r2.returncode != 0:
            return {
                "ok": False,
                "error": (r.stderr or r.stdout or r2.stderr or r2.stdout).strip()[:400],
            }
        return {"ok": True, "output": r2.stdout.strip()[:400]}
    try:
        return {"ok": True, **json.loads(r.stdout)}
    except Exception:
        return {"ok": True, "output": r.stdout.strip()[:400]}


def _everything_installed_and_healthy() -> bool:
    return (
        Path("/usr/local/bin/codebase-memory-mcp").is_file()
        and Path("/usr/local/bin/opencode").is_file()
        and (VENV_DIR / "bin" / "python").is_file()
        and (DECISION_VENV_DIR / "bin" / "python").is_file()
        and (DECISION_MODEL_DIR / "model.onnx").is_file()
        and (DECISION_MODEL_DIR / "model.onnx.data").is_file()
        and OPENCODE_CFG_FILE.is_file()
        and _http_ok(f"http://{LADYBUG_HOST}:{LADYBUG_PORT}/health", timeout=1.0)
        and _http_ok(f"http://{LADYBUG_HOST}:{DECISION_PORT}/health", timeout=1.0)
    )


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Event-driven bootstrapper/hot-swapper for ExoNovel memory tooling and OpenCode v2"
    )
    parser.add_argument("--offline", action="store_true", help="Skip GitHub ETag/raw check")
    parser.add_argument("--if-changed", action="store_true", help="Exit immediately doing zero work unless code/versions differ")
    parser.add_argument("--force", action="store_true", help="Bypass ETag & re-sync/re-index cleanly")
    parser.add_argument("--no-block-errors", action="store_true", help="Return 0 cleanly after logging error JSON")
    parser.add_argument("--reason", default="startup", help="Trigger reason displayed in progress telemetry")
    args = parser.parse_args()

    MEM_ROOT.mkdir(parents=True, exist_ok=True)
    LOGS_DIR.mkdir(parents=True, exist_ok=True)
    with open(LOCK_FILE, "w", encoding="utf-8") as lock_fh:
        fcntl.flock(lock_fh, fcntl.LOCK_EX)
        try:
            state = _load_state()
            local_tooling_sha = _local_tooling_digest()
            source_sha = _source_code_digest()
            docs_sha = _docs_digest()
            code_sha = hashlib.sha256(f"{source_sha}:{docs_sha}".encode("utf-8")).hexdigest()

            last_up_ts = float(state.get("last_upstream_check_ts") or 0.0)
            skip_live_etag = (
                args.if_changed
                and not args.force
                and args.reason == "local-file-change"
                and (time.time() - last_up_ts) < 1800.0
            )
            bundle = _fetch_or_fallback(
                offline=args.offline,
                state=state,
                force=args.force,
                skip_live_etag=skip_live_etag,
            )
            upstream_changed = bool(bundle["etag_changed"] or bundle["used_live"])
            local_tooling_changed = state.get("local_tooling_digest") != local_tooling_sha
            prev_source_sha = state.get("source_code_digest")
            prev_docs_sha = state.get("docs_digest")
            source_code_changed = (
                prev_source_sha != source_sha
                if prev_source_sha is not None
                else state.get("codebase_digest") != code_sha
            )
            docs_changed = (
                prev_docs_sha != docs_sha
                if prev_docs_sha is not None
                else False
            )
            code_changed = source_code_changed or docs_changed
            tiers_changed = (
                state.get("upstream_model_tiers") != bundle["model_tiers"]
                or not state.get("model_tiers")
                or (state.get("model_tiers") or {}).get("D") != "local/julia-1-onnx"
            )
            healthy = _everything_installed_and_healthy()

            if (
                args.if_changed
                and not args.force
                and healthy
                and not upstream_changed
                and not local_tooling_changed
                and not source_code_changed
                and not tiers_changed
            ):
                if docs_changed:
                    ladybug_health = _ensure_ladybug_daemon(force_restart=False, do_sync=True)
                    updated_state = {
                        **state,
                        "updated_at": _now_iso(),
                        "source_code_digest": source_sha,
                        "docs_digest": docs_sha,
                        "codebase_digest": code_sha,
                        "ladybug_health": ladybug_health,
                    }
                    if bundle.get("checked_live"):
                        updated_state["last_upstream_check_ts"] = time.time()
                    _save_state(updated_state)
                    print(json.dumps({"ok": True, "changed": True, "docs_synced_only": True}))
                    return 0

                if bundle.get("checked_live"):
                    state["last_upstream_check_ts"] = time.time()
                    _save_state(state)
                if not PROGRESS_FILE.is_file():
                    _write_progress(
                        False,
                        100,
                        "ready",
                        "Memory indexes, L/M/S models & D: Julia-1-ONNX ready",
                        args.reason,
                    )
                print(json.dumps({"ok": True, "changed": False, "noop": True}))
                return 0

            _write_progress(
                True,
                8,
                "checking",
                "Detected changes; preparing memory & model hot-swap...",
                args.reason,
            )

            specs = bundle["specs"]
            _write_progress(
                True,
                18,
                "uv",
                "Verifying uv environment tool...",
                args.reason,
            )
            uv_bin = _ensure_uv(specs["uv_installer_url"])

            _write_progress(
                True,
                30,
                "codebase-memory",
                f"Checking codebase-memory-mcp ({specs['codebase_memory_version']})...",
                args.reason,
            )
            cbm_updated, cbm_actual_ver = _ensure_codebase_memory(specs, state)

            _write_progress(
                True,
                42,
                "opencode",
                f"Checking OpenCode CLI (v{specs.get('opencode_version', '2.4.4')})...",
                args.reason,
            )
            oc_updated, oc_actual_ver = _ensure_opencode(specs)

            _write_progress(
                True,
                54,
                "ladybug-venv",
                "Checking LadybugDB Python environment...",
                args.reason,
            )
            venv_updated = _ensure_ladybug_venv(uv_bin, specs["ladybug_pip_specs"], state)

            _write_progress(
                True,
                64,
                "decision-venv",
                "Checking D: Julia-1-ONNX runtime dependencies...",
                args.reason,
            )
            decision_specs = specs.get("decision_pip_specs") or [
                "onnxruntime",
                "tokenizers",
                "numpy",
                "mcp",
                "starlette",
                "uvicorn",
            ]
            dec_venv_updated = _ensure_decision_venv(uv_bin, decision_specs, state)
            scripts_updated = _sync_runtime_scripts(bundle)

            if venv_updated or scripts_updated:
                _write_progress(
                    True,
                    70,
                    "hot-swap",
                    "Hot-swapping LadybugDB service & syncing docs...",
                    args.reason,
                )
            else:
                _write_progress(
                    True,
                    70,
                    "ladybug-sync",
                    "Syncing LadybugDB ADR, skill & lesson memory...",
                    args.reason,
                )
            ladybug_health = _ensure_ladybug_daemon(
                force_restart=(venv_updated or scripts_updated),
                do_sync=(scripts_updated or code_changed or upstream_changed or args.force),
            )

            julia_updated, julia_sha = _ensure_julia_model(
                specs,
                args.reason,
                force=False,
            )
            _write_progress(
                True,
                82,
                "decision-daemon",
                "Warming D: local/julia-1-onnx decision server on :3178...",
                args.reason,
            )
            decision_health = _ensure_decision_daemon(
                force_restart=(dec_venv_updated or scripts_updated or julia_updated)
            )

            _write_progress(
                True,
                89,
                "opencode-models",
                "Verifying L/M/S OpenCode Free models & D: local/julia-1-onnx...",
                args.reason,
            )
            oc_cfg_changed, free_models, resolved_tiers, repaired_tiers = _sync_opencode_config(bundle)

            _write_progress(
                True,
                95,
                "code-index",
                "Indexing codebase AST & call graph...",
                args.reason,
            )
            code_index = _index_codebase(force=(cbm_updated or source_code_changed or args.force))

            next_state = {
                "updated_at": _now_iso(),
                "last_upstream_check_ts": time.time() if bundle.get("checked_live") else float(state.get("last_upstream_check_ts") or time.time()),
                "upstream_repo": up.UPSTREAM_REPO,
                "upstream_etag": bundle["upstream_etag"],
                "upstream_live_fetched": bundle["used_live"],
                "upstream_commit": bundle["commit"],
                "specs": specs,
                "codebase_memory_version": specs["codebase_memory_version"],
                "codebase_memory_cli_version": cbm_actual_ver,
                "opencode_version": oc_actual_ver,
                "opencode_free_models": free_models,
                "upstream_model_tiers": bundle["model_tiers"],
                "model_tiers": resolved_tiers,
                "model_tiers_repaired": repaired_tiers,
                "ladybug_pip_specs": specs["ladybug_pip_specs"],
                "decision_pip_specs": decision_specs,
                "julia_model_sha": julia_sha,
                "decision_health": decision_health,
                "local_tooling_digest": local_tooling_sha,
                "source_code_digest": source_sha,
                "docs_digest": docs_sha,
                "codebase_digest": code_sha,
                "ladybug_health": ladybug_health,
                "code_index": code_index,
                "reloaded": {
                    "cbm_updated": cbm_updated,
                    "opencode_updated": oc_updated,
                    "venv_updated": venv_updated,
                    "decision_venv_updated": dec_venv_updated,
                    "julia_updated": julia_updated,
                    "scripts_updated": scripts_updated,
                    "opencode_config_updated": oc_cfg_changed,
                },
            }
            _save_state(next_state)
            _write_progress(
                False,
                100,
                "ready",
                "Memory indexes, L/M/S models & D: Julia-1-ONNX ready",
                args.reason,
            )
            print(json.dumps({"ok": True, "changed": True, **next_state}, indent=2))
            return 0
        except Exception as exc:
            _write_progress(
                False,
                0,
                "error",
                f"Memory sync error: {str(exc)[:180]}",
                args.reason,
                error=str(exc),
            )
            err_payload = {"ok": False, "error": str(exc), "at": _now_iso()}
            print(json.dumps(err_payload, indent=2), file=sys.stderr)
            return 0 if args.no_block_errors else 1


if __name__ == "__main__":
    raise SystemExit(main())
