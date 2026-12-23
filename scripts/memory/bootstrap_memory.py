#!/usr/bin/env python3
"""Event-driven bootstrapper & hot-swapper for ExoNovel memory tooling and OpenCode v2."""

from __future__ import annotations

import argparse
import datetime
import fcntl
import hashlib
import importlib.util
import json
import os
import re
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
OPENCODE_CFG_DIR = MEM_ROOT / "opencode-config"
OPENCODE_CFG_FILE = OPENCODE_CFG_DIR / "opencode.jsonc"
STATE_FILE = RUNTIME_DIR / "state.json"
PROGRESS_FILE = RUNTIME_DIR / "progress.json"
SCHEMA_EXT_FILE = RUNTIME_DIR / "upstream_schema.json"
BRIDGE_FILE = RUNTIME_DIR / "dbos-bridge.json"
APPROVED_UPGRADES_FILE = RUNTIME_DIR / "approved-upgrades.json"
PID_FILE = Path("/tmp/exonovel-ladybug-mcp.pid")
LOCK_FILE = Path("/tmp/exonovel-memory-bootstrap.lock")
LADYBUG_HOST = os.environ.get("LADYBUG_HOST", "127.0.0.1")
LADYBUG_PORT = int(os.environ.get("LADYBUG_PORT", "3177"))
MANIFEST_PATH = APPLET_ROOT / "docs" / "memory-upstream.json"
VENDORED_DIR = APPLET_ROOT / "scripts" / "memory" / "upstream"
DEFAULT_EXOFACTORY_URL = "https://exofactory.exosystems.net"

DEFAULT_MODEL_TIERS: dict[str, str] = {
    "L": "opencode/hy4-flash-free",
    "M": "opencode/deepseek-v4.1-flash-free",
    "S": "opencode/nemotron-3.5-lightning-free",
    "D": "remote/julia-1-onnx",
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


def _log(msg: str) -> None:
    try:
        sys.stderr.write(f"[{_now_iso()}] {msg}\n")
        sys.stderr.flush()
    except Exception:
        pass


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
        APPLET_ROOT / "scripts" / "memory" / "sync_ladybug_memory.py",
        APPLET_ROOT / "scripts" / "memory" / "opencode_sqlite_sync.py",
        APPLET_ROOT / "scripts" / "memory" / "opencode_plugin" / "package.json",
        APPLET_ROOT / "scripts" / "memory" / "opencode_plugin" / "index.mjs",
        APPLET_ROOT / "scripts" / "memory" / "mem.py",
        VENDORED_DIR / "ladybug_memory_mcp.py",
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
    """Stat digest of ADRs, guides, and skills synced rapidly via LadybugDB /sync."""
    h = hashlib.sha256()
    for rel in ("AGENTS.md", "workspace.md", "README.md", "docs/memory-lessons.json"):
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
    """Combined digest of source AST files and Markdown docs."""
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


def _decision_gateway_base_url() -> str:
    raw = os.environ.get("EXOFACTORY_URL", "").strip()
    if not raw:
        for env_name in (".env.local", ".env"):
            env_path = APPLET_ROOT / env_name
            if not env_path.is_file():
                continue
            try:
                for line in env_path.read_text(encoding="utf-8", errors="replace").splitlines():
                    stripped = line.strip()
                    if not stripped or stripped.startswith("#") or "=" not in stripped:
                        continue
                    k, v = stripped.split("=", 1)
                    if k.strip() == "EXOFACTORY_URL":
                        cand = v.strip().strip('"').strip("'")
                        if cand:
                            raw = cand
                            break
            except Exception:
                pass
            if raw:
                break
    return (raw or DEFAULT_EXOFACTORY_URL).rstrip("/")


def _legacy_decision_artifacts() -> list[Path]:
    return [
        MEM_ROOT / "decision-venv",
        MEM_ROOT / "decision-model",
        LOGS_DIR / "decision-mcp.log",
        RUNTIME_DIR / "run_decision_server.py",
        RUNTIME_DIR / "decision_mcp.py",
        Path("/tmp/decision-mcp.pid"),
        Path("/tmp/exonovel-decision-mcp.pid"),
    ]


def _legacy_decision_artifacts_present() -> bool:
    return any(p.exists() or p.is_symlink() for p in _legacy_decision_artifacts())


def _prune_legacy_local_decision_artifacts() -> bool:
    """Stop any local :3178 decision worker and remove legacy local weights/venv files."""
    pruned = False
    for pid_path in (Path("/tmp/exonovel-decision-mcp.pid"), Path("/tmp/decision-mcp.pid")):
        if pid_path.is_file():
            _stop_pid_if_running(pid_path)
            pid_path.unlink(missing_ok=True)
            pruned = True

    proc_root = Path("/proc")
    if proc_root.is_dir():
        my_pid = os.getpid()
        for entry in proc_root.iterdir():
            if not entry.name.isdigit():
                continue
            pid = int(entry.name)
            if pid <= 1 or pid == my_pid:
                continue
            try:
                cmd = (entry / "cmdline").read_bytes().replace(b"\0", b" ").decode("utf-8", errors="ignore")
            except Exception:
                continue
            if "decision_mcp.py" in cmd or "run_decision_server.py" in cmd:
                try:
                    os.kill(pid, 15)
                    for _ in range(15):
                        time.sleep(0.15)
                        os.kill(pid, 0)
                except ProcessLookupError:
                    pass
                except Exception:
                    pass
                pruned = True

    for artifact in _legacy_decision_artifacts():
        if not artifact.exists() and not artifact.is_symlink():
            continue
        try:
            if artifact.is_dir() and not artifact.is_symlink():
                shutil.rmtree(artifact, ignore_errors=True)
            else:
                artifact.unlink(missing_ok=True)
            pruned = True
        except Exception as exc:
            _log(f"Warning pruning legacy artifact {artifact}: {exc}")

    if pruned:
        _log("Pruned legacy local Decision Classifier artifacts (weights, venv, daemon PID).")
    return pruned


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


def _normalize_ver(raw: str | None) -> str:
    return str(raw or "").strip().lstrip("v")


def _fetch_approved_upgrades_from_bridge() -> dict[str, dict[str, str]]:
    """Read accepted owner upgrade proposals from Sync Console DBOS bridge (with atomic local cache fallback)."""
    cached: dict[str, dict[str, str]] = {}
    if APPROVED_UPGRADES_FILE.is_file():
        try:
            raw_cached = json.loads(APPROVED_UPGRADES_FILE.read_text(encoding="utf-8"))
            if isinstance(raw_cached, dict):
                cached = {
                    str(k): v
                    for k, v in raw_cached.items()
                    if isinstance(v, dict) and v.get("toVersion")
                }
        except Exception:
            cached = {}

    if not BRIDGE_FILE.is_file():
        return cached

    try:
        bridge = json.loads(BRIDGE_FILE.read_text(encoding="utf-8"))
        base_url = str(bridge.get("url") or "").rstrip("/")
        token = str(bridge.get("token") or "").strip()
        if not base_url or not token:
            return cached
        req = urllib.request.Request(
            f"{base_url}/internal/mem-dbos/tool-upgrades",
            headers={"X-Sync-Bridge-Token": token, "Accept": "application/json"},
            method="GET",
        )
        with urllib.request.urlopen(req, timeout=3.0) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        proposals = payload.get("proposals")
        if not isinstance(proposals, list):
            return cached
        accepted: dict[str, dict[str, str]] = {}
        for item in proposals:
            if not isinstance(item, dict) or item.get("status") != "accepted":
                continue
            tool_key = str(item.get("toolKey") or "").strip()
            to_ver = str(item.get("toVersion") or "").strip()
            if not tool_key or not to_ver:
                continue
            stamp = str(item.get("updatedAt") or item.get("createdAt") or "")
            prev = accepted.get(tool_key)
            if not prev or stamp >= prev.get("updatedAt", ""):
                accepted[tool_key] = {
                    "proposalId": str(item.get("proposalId") or ""),
                    "toVersion": to_ver,
                    "updatedAt": stamp,
                }
        RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
        tmp = RUNTIME_DIR / f".approved-upgrades.{os.getpid()}.tmp"
        tmp.write_text(json.dumps(accepted, indent=2) + "\n", encoding="utf-8")
        tmp.replace(APPROVED_UPGRADES_FILE)
        return accepted
    except Exception:
        return cached


def _is_upgrade_approved_for(
    tool_key: str,
    target_ver: str,
    approved_map: dict[str, dict[str, str]],
) -> bool:
    entry = approved_map.get(tool_key)
    if not isinstance(entry, dict):
        return False
    approved_ver = _normalize_ver(entry.get("toVersion"))
    req_ver = _normalize_ver(target_ver)
    return bool(approved_ver and req_ver and approved_ver == req_ver)


def _resolve_approved_specs(
    base_specs: dict,
    approved_map: dict[str, dict[str, str]],
    allow_unapproved: bool = False,
) -> dict:
    specs = dict(base_specs)
    if allow_unapproved:
        return specs

    cbm_acc = approved_map.get("codebase-memory-mcp")
    if isinstance(cbm_acc, dict) and cbm_acc.get("toVersion"):
        ver_tag = "v" + _normalize_ver(cbm_acc["toVersion"])
        specs["codebase_memory_version"] = ver_tag
        specs["codebase_memory_tar_url"] = (
            f"https://github.com/DeusData/codebase-memory-mcp/releases/download/"
            f"{ver_tag}/codebase-memory-mcp-linux-amd64-portable.tar.gz"
        )
        specs["codebase_memory_checksum_url"] = (
            f"https://github.com/DeusData/codebase-memory-mcp/releases/download/"
            f"{ver_tag}/checksums.txt"
        )

    oc_acc = approved_map.get("opencode")
    if isinstance(oc_acc, dict) and oc_acc.get("toVersion"):
        oc_ver = _normalize_ver(oc_acc["toVersion"])
        if oc_ver:
            specs["opencode_version"] = oc_ver
            specs["opencode_tar_url"] = (
                f"https://github.com/anomalyco/opencode/releases/download/"
                f"v{oc_ver}/opencode-linux-x64.tar.gz"
            )
            specs["opencode_checksum_url"] = (
                f"https://github.com/anomalyco/opencode/releases/download/"
                f"v{oc_ver}/SHA256SUMS"
            )
            specs["opencode_sha256"] = ""

    lb_acc = approved_map.get("ladybugdb")
    if isinstance(lb_acc, dict) and lb_acc.get("toVersion"):
        lb_ver = _normalize_ver(lb_acc["toVersion"])
        if lb_ver:
            cur_specs = list(specs.get("ladybug_pip_specs") or ["ladybug", "mcp", "starlette", "uvicorn"])
            specs["ladybug_pip_specs"] = [
                f"ladybug=={lb_ver}" if re.match(r"^ladybug([=<>!~].*)?$", str(item)) else item
                for item in cur_specs
            ]

    return specs


def _ensure_codebase_memory(
    specs: dict,
    state: dict,
    approved_map: dict[str, dict[str, str]] | None = None,
    allow_unapproved: bool = False,
) -> tuple[bool, str]:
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

    if cur_ver and not allow_unapproved and not _is_upgrade_approved_for("codebase-memory-mcp", target_ver, approved_map or {}):
        _log(
            f"Skipping unapproved codebase-memory-mcp binary change (installed={cur_ver}, target={target_ver})"
        )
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


def _ensure_opencode(
    specs: dict,
    approved_map: dict[str, dict[str, str]] | None = None,
    allow_unapproved: bool = False,
) -> tuple[bool, str]:
    """Install/upgrade anomalyco/opencode v2.x portable binary (never v1.x) outside /app/applet."""
    target_ver = str(specs.get("opencode_version") or "2.4.4").lstrip("v")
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

    if cur_ver and not allow_unapproved and not _is_upgrade_approved_for("opencode", target_ver, approved_map or {}):
        _log(f"Skipping unapproved opencode upgrade (installed={cur_ver}, target={target_ver})")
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
    """Verify OpenCode Free L/M/S models and keep D locked to remote/julia-1-onnx."""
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

    resolved["D"] = "remote/julia-1-onnx"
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

    opencode_agents_md = (
        "# ExoNovel OpenCode Subagent Rules\n\n"
        "1. **Memory-First Lookup**: Before scanning or reading raw workspace files, query connected MCP tools first:\n"
        "   - `ladybug-memory` (`search_docs`, `crate_impact`, `list_lessons`, `query`)\n"
        "   - `codebase-memory` (`search_graph`, `trace_call_path`, `query_graph`)\n"
        "   - Use `python3 scripts/memory/mem.py decide` (remote `remote/julia-1-onnx` via ExoFactory Gateway) for fast binary, choice, or rubric triage when available.\n"
        "2. **Rust Verification Boundary**: Never execute `rustc` or `cargo` commands locally inside `/app/applet`.\n"
        "3. **Read-Only Default & Parent-Only DBOS Telemetry**: Stay read-only unless the task explicitly scopes file modifications. Never run `mem.py session-record`, `mem.py lease-claim`, or `mem.py lease-release` inside delegated OpenCode runs; the parent session records DBOS events and file leases under its own `--author`. Cite verified file paths, line numbers, symbols, and ADRs with zero speculative claims (`likely`, `probably`, `maybe`).\n"
        "4. **Prose Discipline**: Keep any `docs/`, ADR, and internal-tool text strictly impersonal, factual technical English (`lang=\"en\"`).\n"
    )
    agents_file = OPENCODE_CFG_DIR / "AGENTS.md"
    agents_changed = not agents_file.is_file() or agents_file.read_text(encoding="utf-8") != opencode_agents_md
    if agents_changed:
        agents_file.write_text(opencode_agents_md, encoding="utf-8")

    plugin_src_dir = APPLET_ROOT / "scripts" / "memory" / "opencode_plugin"
    plugin_dest_dir = OPENCODE_CFG_DIR / "plugins" / "exonovel-opencode-sync"
    plugin_changed = False
    plugins_list: list[str] = []
    if (plugin_src_dir / "index.mjs").is_file() and (plugin_src_dir / "package.json").is_file():
        plugin_dest_dir.mkdir(parents=True, exist_ok=True)
        for fname in ("package.json", "index.mjs"):
            src_bytes = (plugin_src_dir / fname).read_bytes()
            dest_file = plugin_dest_dir / fname
            if not dest_file.is_file() or dest_file.read_bytes() != src_bytes:
                dest_file.write_bytes(src_bytes)
                plugin_changed = True
        plugins_list.append(f"file://{plugin_dest_dir}")

    cfg: dict = {
        "$schema": "https://opencode.ai/config.json",
        "model": resolved_tiers.get("L") or free_models_prefixed[0],
        "small_model": resolved_tiers.get("S") or free_models_prefixed[0],
        "instructions": [
            str(APPLET_ROOT / "AGENTS.md"),
            str(APPLET_ROOT / ".agents" / "skills" / "exonovel-memory" / "SKILL.md"),
        ],
        "enabled_providers": ["opencode"],
        "provider": {
            "opencode": {
                "whitelist": free_short_names,
            }
        },
        "mcp": {
            "servers": {
                "ladybug-memory": {
                    "type": "remote",
                    "url": f"http://{LADYBUG_HOST}:{LADYBUG_PORT}/mcp/",
                    "disabled": False,
                },
                "codebase-memory": {
                    "type": "local",
                    "command": ["/usr/local/bin/codebase-memory-mcp"],
                    "disabled": False,
                },
            }
        },
    }
    if plugins_list:
        cfg["plugins"] = plugins_list
    serialized = json.dumps(cfg, indent=2) + "\n"
    cfg_changed = not OPENCODE_CFG_FILE.is_file() or OPENCODE_CFG_FILE.read_text(encoding="utf-8") != serialized
    if cfg_changed:
        OPENCODE_CFG_FILE.write_text(serialized, encoding="utf-8")
    return (cfg_changed or agents_changed or plugin_changed), free_models_prefixed, resolved_tiers, repaired_tiers


def _ensure_ladybug_venv(
    uv_bin: Path,
    pip_specs: list[str],
    state: dict,
    approved_map: dict[str, dict[str, str]] | None = None,
    allow_unapproved: bool = False,
) -> bool:
    venv_py = VENV_DIR / "bin" / "python"
    changed = False
    fresh_install = False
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
        fresh_install = True

    approved_lb = (approved_map or {}).get("ladybugdb")
    specs_differ = state.get("ladybug_pip_specs") != pip_specs
    if fresh_install or (specs_differ and (allow_unapproved or bool(approved_lb))):
        cmd = [str(uv_bin), "pip", "install", "--python", str(venv_py)]
        if allow_unapproved or bool(approved_lb):
            cmd.append("--upgrade")
        cmd.extend(pip_specs)
        r = subprocess.run(
            cmd,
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


def _load_vendored_bundle_files() -> dict[str, bytes]:
    files: dict[str, bytes] = {}
    for rel, vend_name in (
        ("scripts/factory/ladybug_memory_mcp.py", "ladybug_memory_mcp.py"),
        ("scripts/factory/sync_ladybug_memory.py", "sync_ladybug_memory.py"),
        ("scripts/factory/opencode.jsonc", "opencode.jsonc"),
        ("scripts/factory/archon-config.yaml", "archon-config.yaml"),
    ):
        vendored = VENDORED_DIR / vend_name
        if vendored.is_file():
            files[rel] = vendored.read_bytes()
    return files


def _fetch_or_fallback(
    offline: bool,
    state: dict,
    force: bool,
    approved_map: dict[str, dict[str, str]] | None = None,
    allow_unapproved: bool = False,
) -> dict:
    manifest = up.load_manifest(MANIFEST_PATH)
    manifest_commit = manifest.get("upstream", {}) if isinstance(manifest, dict) else {}
    manifest_sha = str(manifest_commit.get("commit_sha") or "").strip()
    approved_ex = (approved_map or {}).get("excalidraw-rs")
    accepted_sha = (
        str(approved_ex.get("toVersion") or "").strip()
        if isinstance(approved_ex, dict)
        else ""
    )

    live_meta: dict[str, str] | None = None
    files: dict[str, bytes] = {}
    used_live = False
    new_etag: str | None = state.get("upstream_etag")
    etag_changed = False

    prev_sha = str((state.get("upstream_commit") or {}).get("commit_sha") or "").strip()
    target_ref = ""
    if allow_unapproved and not offline:
        try:
            probe_etag = None if force else state.get("upstream_etag")
            etag_changed, new_etag, live_meta = up.check_upstream_etag(last_etag=probe_etag, timeout=6.0)
            target_ref = str((live_meta or {}).get("commit_sha") or "").strip() or manifest_sha
        except Exception:
            target_ref = manifest_sha
    elif accepted_sha:
        target_ref = accepted_sha
    else:
        target_ref = manifest_sha

    commit_differs = bool(
        target_ref
        and (
            not prev_sha
            or (
                not prev_sha.lower().startswith(target_ref.lower())
                and not target_ref.lower().startswith(prev_sha.lower())
            )
        )
    )

    should_fetch_approved_remote = bool(
        not offline
        and (
            allow_unapproved
            or (accepted_sha and not accepted_sha.lower().startswith(manifest_sha[:8].lower()))
        )
        and (
            force
            or commit_differs
            or not (RUNTIME_DIR / "ladybug_memory_mcp.py").is_file()
            or not (RUNTIME_DIR / "archon-config.yaml").is_file()
        )
    )

    if should_fetch_approved_remote:
        try:
            for rel in up.WATCHED_FILES:
                files[rel] = up.fetch_upstream_raw(rel, timeout=10.0, ref=target_ref or None)
            if not live_meta and target_ref:
                live_meta = up.fetch_upstream_commit_meta_at(target_ref, timeout=8.0)
            used_live = True
            etag_changed = True
        except Exception:
            files = {}
            used_live = False

    pinned_tooling = (
        manifest.get("tooling")
        or {
            "codebase_memory_version": "v0.12.1",
            "codebase_memory_tar_url": "https://github.com/DeusData/codebase-memory-mcp/releases/download/v0.12.1/codebase-memory-mcp-linux-amd64-portable.tar.gz",
            "codebase_memory_checksum_url": "https://github.com/DeusData/codebase-memory-mcp/releases/download/v0.12.1/checksums.txt",
            "opencode_version": "2.4.4",
            "opencode_sha256": "",
            "opencode_tar_url": "https://github.com/anomalyco/opencode/releases/download/v2.4.4/opencode-linux-x64.tar.gz",
            "uv_installer_url": "https://astral.sh/uv/install.sh",
            "ladybug_pip_specs": ["ladybug", "mcp", "starlette", "uvicorn"],
        }
    )

    if not used_live:
        vendored_files = _load_vendored_bundle_files()
        for rel, vend_name in (
            ("scripts/factory/ladybug_memory_mcp.py", "ladybug_memory_mcp.py"),
            ("scripts/factory/sync_ladybug_memory.py", "sync_ladybug_memory.py"),
            ("scripts/factory/opencode.jsonc", "opencode.jsonc"),
            ("scripts/factory/archon-config.yaml", "archon-config.yaml"),
        ):
            cached = RUNTIME_DIR / vend_name
            if rel in vendored_files:
                files[rel] = vendored_files[rel]
            elif not commit_differs and cached.is_file() and not force:
                files[rel] = cached.read_bytes()
            elif not offline and target_ref:
                try:
                    files[rel] = up.fetch_upstream_raw(rel, timeout=10.0, ref=target_ref)
                except Exception:
                    pass
        specs = dict(pinned_tooling)
        etag_changed = commit_differs
    else:
        rehydrate_txt = files["scripts/factory/rehydrate.sh"].decode("utf-8", errors="replace")
        specs = up.parse_memory_specs_from_rehydrate(
            rehydrate_txt,
            allow_dynamic_release_lookup=allow_unapproved,
            pinned_tooling=pinned_tooling,
        )

    specs = _resolve_approved_specs(specs, approved_map or {}, allow_unapproved=allow_unapproved)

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
        model_tiers["D"] = "remote/julia-1-onnx"

    resolved_commit = live_meta or (manifest_commit if not accepted_sha else {"commit_sha": accepted_sha})
    if not resolved_commit and state.get("upstream_commit"):
        resolved_commit = state.get("upstream_commit")

    return {
        "used_live": used_live,
        "etag_changed": etag_changed,
        "upstream_etag": new_etag,
        "commit": resolved_commit,
        "specs": specs,
        "model_tiers": model_tiers,
        "files": files,
    }


def _verify_script_imports(
    script_text: str,
    venv_py: Path,
    local_modules: set[str] | None = None,
) -> tuple[bool, str]:
    if not venv_py.is_file():
        return True, "ok"
    try:
        imported = up._extract_top_level_imports(script_text)
    except SyntaxError as exc:
        return False, f"SyntaxError line {exc.lineno}: {exc.msg}"
    stdlib = getattr(sys, "stdlib_module_names", frozenset())
    ignored = set(stdlib) | {"__future__"} | (local_modules or set())
    external = sorted(m for m in imported if m not in ignored)
    if not external:
        return True, "ok"
    probe = (
        "import importlib.util, sys; "
        "missing=[m for m in sys.argv[1:] if importlib.util.find_spec(m) is None]; "
        "print(','.join(missing)); "
        "sys.exit(1 if missing else 0)"
    )
    r = subprocess.run(
        [str(venv_py), "-c", probe, *external],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        timeout=10,
        check=False,
    )
    if r.returncode != 0:
        missing = (r.stdout or r.stderr).strip() or "unknown"
        return False, f"Missing module(s) in venv: {missing}"
    return True, "ok"


def _smoke_test_server_script(
    script_name: str,
    script_text: str,
    venv_py: Path,
    required_routes: tuple[str, ...],
    companion_files: dict[str, bytes] | None = None,
) -> tuple[bool, str]:
    """Import and build the Starlette ASGI app inside an isolated TemporaryDirectory with zero socket binds."""
    if not venv_py.is_file():
        return True, "ok"

    driver = """
import importlib.util
import json
import sys
from pathlib import Path

script_path = Path(sys.argv[1])
required_routes = json.loads(sys.argv[2])
sys.path.insert(0, str(script_path.parent))

spec = importlib.util.spec_from_file_location("exo_smoke_target", str(script_path))
if spec is None or spec.loader is None:
    print("Unable to construct module spec")
    sys.exit(2)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

if not callable(getattr(mod, "build_starlette_app", None)):
    print("Missing callable build_starlette_app()")
    sys.exit(3)
if not callable(getattr(mod, "main", None)):
    print("Missing callable main()")
    sys.exit(3)

app = mod.build_starlette_app()
paths = {getattr(r, "path", "") for r in getattr(app, "routes", [])}
missing = [route for route in required_routes if not any(p == route or p.startswith(route + "/") for p in paths)]
if missing:
    print(f"Missing ASGI route(s): {', '.join(missing)}")
    sys.exit(4)
print("ok")
""".strip()

    with tempfile.TemporaryDirectory(prefix="exo-smoke-") as td:
        tmp_dir = Path(td)
        if companion_files:
            for fname, data in companion_files.items():
                (tmp_dir / fname).write_bytes(data)
        target_file = tmp_dir / script_name
        target_file.write_text(script_text, encoding="utf-8")
        (tmp_dir / "mem").mkdir(parents=True, exist_ok=True)
        (tmp_dir / "repo").mkdir(parents=True, exist_ok=True)
        env = {
            **os.environ,
            "HOME": td,
            "EXONOVEL_MEMORY_ROOT": str(tmp_dir / "mem"),
            "LADYBUG_DB_PATH": str(tmp_dir / "mem" / "smoke.lbug"),
            "DECISION_MODEL_DIR": str(tmp_dir / "model"),
            "APPLET_ROOT": str(tmp_dir / "repo"),
            "EXONOVEL_REPO_DIR": str(tmp_dir / "repo"),
        }
        try:
            r = subprocess.run(
                [
                    str(venv_py),
                    "-c",
                    driver,
                    str(target_file),
                    json.dumps(list(required_routes)),
                ],
                cwd=td,
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                timeout=15,
                check=False,
            )
        except Exception as exc:
            return False, f"Smoke test execution failed: {exc}"
        if r.returncode != 0:
            err = (r.stderr or r.stdout or "unknown smoke test failure").strip().splitlines()
            tail = err[-1] if err else "smoke test failure"
            return False, f"Isolated ASGI smoke test failed: {tail[:240]}"
        return True, "ok"


def _restore_vendored_script(script_name: str) -> bool:
    vendored = VENDORED_DIR / script_name
    dest = RUNTIME_DIR / script_name
    if not vendored.is_file():
        return False
    vend_bytes = vendored.read_bytes()
    if dest.is_file() and dest.read_bytes() == vend_bytes:
        return False
    RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(vend_bytes)
    dest.chmod(0o755)
    _log(f"Circuit-breaker: restored verified vendored script {script_name}")
    return True


def _sync_runtime_scripts(bundle: dict) -> bool:
    RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
    server_changed = False
    ladybug_py = VENV_DIR / "bin" / "python"
    exo_sync_path = APPLET_ROOT / "scripts" / "memory" / "sync_ladybug_memory.py"
    exo_sync_bytes = exo_sync_path.read_bytes()

    mcp_bytes = bundle["files"].get("scripts/factory/ladybug_memory_mcp.py")
    if mcp_bytes:
        mcp_text = mcp_bytes.decode("utf-8", errors="replace")
        valid, reason = up.validate_ladybug_server_script(mcp_text)
        if valid:
            valid, reason = _verify_script_imports(
                mcp_text,
                ladybug_py,
                local_modules={"sync_ladybug_memory"},
            )
        if valid:
            valid, reason = _smoke_test_server_script(
                "ladybug_memory_mcp.py",
                mcp_text,
                ladybug_py,
                required_routes=("/health", "/mcp"),
                companion_files={"sync_ladybug_memory.py": exo_sync_bytes},
            )
        if not valid:
            _log(f"Upstream ladybug_memory_mcp.py rejected ({reason}); using vendored fallback")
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

    dest_sync = RUNTIME_DIR / "sync_ladybug_memory.py"
    if not dest_sync.is_file() or dest_sync.read_bytes() != exo_sync_bytes:
        dest_sync.write_bytes(exo_sync_bytes)
        dest_sync.chmod(0o755)
        server_changed = True

    exo_runner = APPLET_ROOT / "scripts" / "memory" / "run_ladybug_server.py"
    dest_runner = RUNTIME_DIR / "run_ladybug_server.py"
    runner_bytes = exo_runner.read_bytes()
    if not dest_runner.is_file() or dest_runner.read_bytes() != runner_bytes:
        dest_runner.write_bytes(runner_bytes)
        dest_runner.chmod(0o755)
        server_changed = True

    return server_changed


def _ensure_ladybug_daemon(force_restart: bool, do_sync: bool = True) -> dict:
    health_url = f"http://{LADYBUG_HOST}:{LADYBUG_PORT}/health"
    sync_url = f"http://{LADYBUG_HOST}:{LADYBUG_PORT}/sync"
    if force_restart:
        _stop_pid_if_running(PID_FILE)

    def _spawn_and_wait() -> bool:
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
        for _ in range(45):
            if _http_ok(health_url, timeout=1.5):
                return True
            time.sleep(0.25)
        return _http_ok(health_url, timeout=1.5)

    started = False
    if not _http_ok(health_url, timeout=1.5):
        started = True
        if not _spawn_and_wait():
            _stop_pid_if_running(PID_FILE)
            if _restore_vendored_script("ladybug_memory_mcp.py"):
                _spawn_and_wait()

    if do_sync and not started:
        try:
            req = urllib.request.Request(sync_url, method="POST", data=b"{}")
            with urllib.request.urlopen(req, timeout=8.0) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception:
            pass
    with urllib.request.urlopen(health_url, timeout=8.0) as r:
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


def _has_indexed_codebase_db() -> bool:
    cache_dir = Path("/root/.cache/codebase-memory-mcp")
    if not cache_dir.is_dir():
        return False
    for p in cache_dir.iterdir():
        if p.is_file() and p.suffix == ".db" and p.name not in ("_config.db", "activity.db") and p.stat().st_size > 0:
            return True
    return False


def _everything_installed_and_healthy() -> bool:
    return (
        Path("/usr/local/bin/codebase-memory-mcp").is_file()
        and Path("/usr/local/bin/opencode").is_file()
        and (VENV_DIR / "bin" / "python").is_file()
        and _has_indexed_codebase_db()
        and OPENCODE_CFG_FILE.is_file()
        and (OPENCODE_CFG_DIR / "plugins" / "exonovel-opencode-sync" / "index.mjs").is_file()
        and _http_ok(f"http://{LADYBUG_HOST}:{LADYBUG_PORT}/health", timeout=1.0)
        and not _legacy_decision_artifacts_present()
    )


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Event-driven bootstrapper/hot-swapper for ExoNovel indexing, docs graph, and OpenCode runtimes"
    )
    parser.add_argument("--offline", action="store_true", help="Skip upstream ETag/raw check")
    parser.add_argument("--if-changed", action="store_true", help="Exit immediately doing zero work unless code/versions differ")
    parser.add_argument("--force", action="store_true", help="Bypass ETag & re-sync/re-index cleanly")
    parser.add_argument("--no-block-errors", action="store_true", help="Return 0 cleanly after logging error JSON")
    parser.add_argument(
        "--allow-unapproved-upgrades",
        action="store_true",
        help="Explicitly allow upstream commit or binary upgrades even without accepted upgrade proposals",
    )
    parser.add_argument("--reason", default="startup", help="Trigger reason displayed in progress telemetry")
    args = parser.parse_args()

    MEM_ROOT.mkdir(parents=True, exist_ok=True)
    LOGS_DIR.mkdir(parents=True, exist_ok=True)
    with open(LOCK_FILE, "w", encoding="utf-8") as lock_fh:
        fcntl.flock(lock_fh, fcntl.LOCK_EX)
        try:
            legacy_pruned = _prune_legacy_local_decision_artifacts()
            state = _load_state()
            approved_map = _fetch_approved_upgrades_from_bridge()
            local_tooling_sha = _local_tooling_digest()
            source_sha = _source_code_digest()
            docs_sha = _docs_digest()
            code_sha = hashlib.sha256(f"{source_sha}:{docs_sha}".encode("utf-8")).hexdigest()

            bundle = _fetch_or_fallback(
                offline=args.offline,
                state=state,
                force=args.force,
                approved_map=approved_map,
                allow_unapproved=args.allow_unapproved_upgrades,
            )
            upstream_changed = bool(bundle["etag_changed"] or bundle["used_live"])
            approved_changed = state.get("approved_upgrades") != approved_map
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
                or (state.get("model_tiers") or {}).get("D") != "remote/julia-1-onnx"
            )
            healthy = _everything_installed_and_healthy()

            if (
                args.if_changed
                and not args.force
                and healthy
                and not legacy_pruned
                and not upstream_changed
                and not approved_changed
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
                    _save_state(updated_state)
                    print(json.dumps({"ok": True, "changed": True, "docs_synced_only": True}), flush=True)
                    return 0

                should_reset_progress = not PROGRESS_FILE.is_file()
                if not should_reset_progress:
                    try:
                        prev_prog = json.loads(PROGRESS_FILE.read_text(encoding="utf-8"))
                        should_reset_progress = bool(prev_prog.get("active")) or int(prev_prog.get("percent", 0)) < 100
                    except Exception:
                        should_reset_progress = True
                if should_reset_progress:
                    _write_progress(
                        False,
                        100,
                        "ready",
                        "Docs Graph, Symbol Graph, Assistant Tiers & Decision Classifier ready",
                        args.reason,
                    )
                print(json.dumps({"ok": True, "changed": False, "noop": True}), flush=True)
                return 0

            _log(f"Bootstrap started (reason={args.reason}, force={args.force})")
            _write_progress(
                True,
                8,
                "checking",
                "Detected changes; preparing knowledge & symbol runtimes...",
                args.reason,
            )

            specs = bundle["specs"]
            _write_progress(
                True,
                16,
                "uv",
                "Verifying Python package runner...",
                args.reason,
            )
            uv_bin = _ensure_uv(specs["uv_installer_url"])

            _write_progress(
                True,
                28,
                "symbol-graph",
                f"Checking source symbol indexer ({specs['codebase_memory_version']})...",
                args.reason,
            )
            cbm_updated, cbm_actual_ver = _ensure_codebase_memory(
                specs,
                state,
                approved_map=approved_map,
                allow_unapproved=args.allow_unapproved_upgrades,
            )

            _write_progress(
                True,
                40,
                "coding-cli",
                f"Checking assistant CLI (v{specs.get('opencode_version', '2.4.4')})...",
                args.reason,
            )
            oc_updated, oc_actual_ver = _ensure_opencode(
                specs,
                approved_map=approved_map,
                allow_unapproved=args.allow_unapproved_upgrades,
            )

            _write_progress(
                True,
                52,
                "docs-graph-venv",
                "Checking docs & architecture graph environment...",
                args.reason,
            )
            venv_updated = _ensure_ladybug_venv(
                uv_bin,
                specs["ladybug_pip_specs"],
                state,
                approved_map=approved_map,
                allow_unapproved=args.allow_unapproved_upgrades,
            )
            scripts_updated = _sync_runtime_scripts(bundle)

            _write_progress(
                True,
                64,
                "docs-graph-sync",
                "Hot-swapping Docs Graph service & syncing architecture/lessons..."
                if (venv_updated or scripts_updated)
                else "Syncing ADRs, skills & lesson graph...",
                args.reason,
            )
            ladybug_error: str | None = None
            try:
                ladybug_health = _ensure_ladybug_daemon(
                    force_restart=(venv_updated or scripts_updated),
                    do_sync=(scripts_updated or code_changed or upstream_changed or args.force),
                )
            except Exception as exc:
                ladybug_error = str(exc)
                ladybug_health = {"ok": False, "error": ladybug_error}

            _write_progress(
                True,
                76,
                "assistant-tiers",
                "Verifying L/M/S assistant tiers & remote decision gateway routing...",
                args.reason,
            )
            oc_cfg_changed, free_models, resolved_tiers, repaired_tiers = _sync_opencode_config(bundle)

            try:
                import opencode_sqlite_sync  # noqa: E402
                opencode_sqlite_sync.ensure_and_flush(flush_rows=True)
            except Exception as sync_exc:
                _log(f"OpenCode SQLite outbox sync warning: {sync_exc}")

            _write_progress(
                True,
                88,
                "code-index",
                "Indexing source symbols & call graph...",
                args.reason,
            )
            code_index = _index_codebase(
                force=(cbm_updated or source_code_changed or args.force or not _has_indexed_codebase_db())
            )

            decision_endpoint = f"{_decision_gateway_base_url()}/api/decision"
            next_state = {
                **{k: v for k, v in state.items() if k not in ("decision_pip_specs", "julia_model_sha", "decision_health")},
                "updated_at": _now_iso(),
                "upstream_repo": up.UPSTREAM_REPO,
                "upstream_etag": bundle["upstream_etag"],
                "upstream_live_fetched": bundle["used_live"],
                "upstream_commit": bundle["commit"],
                "approved_upgrades": approved_map,
                "specs": specs,
                "codebase_memory_version": specs["codebase_memory_version"],
                "codebase_memory_cli_version": cbm_actual_ver,
                "opencode_version": oc_actual_ver,
                "opencode_free_models": free_models,
                "upstream_model_tiers": bundle["model_tiers"],
                "model_tiers": resolved_tiers,
                "model_tiers_repaired": repaired_tiers,
                "ladybug_pip_specs": specs["ladybug_pip_specs"],
                "decision_endpoint": decision_endpoint,
                "ladybug_health": ladybug_health,
                "code_index": code_index,
                "local_tooling_digest": local_tooling_sha,
                "source_code_digest": source_sha,
                "docs_digest": docs_sha,
                "codebase_digest": code_sha,
                "reloaded": {
                    "cbm_updated": cbm_updated,
                    "opencode_updated": oc_updated,
                    "venv_updated": venv_updated,
                    "legacy_decision_pruned": legacy_pruned,
                    "scripts_updated": scripts_updated,
                    "opencode_config_updated": oc_cfg_changed,
                },
            }
            _save_state(next_state)
            if ladybug_error:
                raise RuntimeError(f"Docs Graph service error: {ladybug_error}")
            _write_progress(
                False,
                100,
                "ready",
                "Docs Graph, Symbol Graph, Assistant Tiers & Decision Classifier ready",
                args.reason,
            )
            _log("Bootstrap finished successfully (ready)")
            print(json.dumps({"ok": True, "changed": True, **next_state}, indent=2), flush=True)
            return 0
        except Exception as exc:
            _log(f"Bootstrap error: {exc}")
            _write_progress(
                False,
                0,
                "error",
                f"Engine sync error: {str(exc)[:180]}",
                args.reason,
                error=str(exc),
            )
            err_payload = {"ok": False, "error": str(exc), "at": _now_iso()}
            print(json.dumps(err_payload, indent=2), file=sys.stderr, flush=True)
            return 0 if args.no_block_errors else 1


if __name__ == "__main__":
    raise SystemExit(main())
