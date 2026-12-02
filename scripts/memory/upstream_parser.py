#!/usr/bin/env python3
"""Parse selective memory and OpenCode tooling metadata from adamosophy/Excalidraw-rs."""

from __future__ import annotations

import hashlib
import json
import os
import re
import urllib.request
from pathlib import Path

UPSTREAM_REPO = "adamosophy/Excalidraw-rs"
UPSTREAM_BRANCH = "main"
WATCHED_FILES = (
    "scripts/factory/rehydrate.sh",
    "scripts/factory/ladybug_memory_mcp.py",
    "scripts/factory/sync_ladybug_memory.py",
    "scripts/factory/opencode.jsonc",
    "scripts/factory/archon-config.yaml",
)

CORE_NODE_TABLES = {"Crate", "Doc", "UpstreamPkg", "Lesson"}
CORE_REL_TABLES = {"DEPENDS_ON", "MAPS_FROM", "GOVERNS", "REFERENCES_DOC"}


def git_blob_sha(data: bytes) -> str:
    hdr = f"blob {len(data)}\0".encode("utf-8")
    return hashlib.sha1(hdr + data).hexdigest()


def _github_headers(
    accept: str = "application/vnd.github+json",
    etag: str | None = None,
) -> dict[str, str]:
    headers = {
        "Accept": accept,
        "User-Agent": "ExoNovel-Memory-Sync",
    }
    token = (os.environ.get("GITHUB_PAT") or os.environ.get("GH_TOKEN") or "").strip()
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if etag:
        headers["If-None-Match"] = etag
    return headers


def fetch_url(url: str, timeout: float = 15.0) -> bytes:
    req = urllib.request.Request(url, headers=_github_headers())
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def check_upstream_etag(
    last_etag: str | None = None,
    timeout: float = 6.0,
) -> tuple[bool, str | None, dict[str, str] | None]:
    """Check Excalidraw-rs scripts/factory commits via If-None-Match ETag (0 rate-limit on 304).

    Returns (changed_from_etag, new_etag, commit_meta_or_none).
    """
    url = (
        f"https://api.github.com/repos/{UPSTREAM_REPO}/commits"
        f"?sha={UPSTREAM_BRANCH}&path=scripts/factory&per_page=1"
    )
    req = urllib.request.Request(url, headers=_github_headers(etag=last_etag))
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            new_etag = resp.headers.get("ETag") or last_etag
            data = json.loads(resp.read().decode("utf-8"))
            meta = None
            if isinstance(data, list) and data:
                top = data[0]
                meta = {
                    "commit_sha": str(top.get("sha") or ""),
                    "commit_date": str(
                        top.get("commit", {}).get("committer", {}).get("date") or ""
                    ),
                    "commit_message": str(
                        top.get("commit", {}).get("message") or ""
                    ).splitlines()[0],
                }
            return True, new_etag, meta
    except urllib.error.HTTPError as exc:
        if exc.code == 304:
            return False, last_etag, None
        raise


def fetch_upstream_commit_meta(timeout: float = 12.0) -> dict[str, str] | None:
    try:
        _, _, meta = check_upstream_etag(last_etag=None, timeout=timeout)
        return meta
    except Exception:
        return None


def fetch_upstream_raw(rel_path: str, timeout: float = 15.0) -> bytes:
    url = f"https://raw.githubusercontent.com/{UPSTREAM_REPO}/{UPSTREAM_BRANCH}/{rel_path}"
    req = urllib.request.Request(url, headers={"User-Agent": "ExoNovel-Memory-Sync"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def parse_memory_specs_from_rehydrate(rehydrate_text: str) -> dict:
    """Extract only memory + OpenCode binary specs from Excalidraw-rs rehydrate.sh (never Archon/Factory)."""
    shell_vars: dict[str, str] = {}
    for line in rehydrate_text.splitlines():
        m = re.match(r'^\s*([A-Z0-9_]+)\s*=\s*"([^"\n$]+)"\s*$', line)
        if m:
            shell_vars[m.group(1)] = m.group(2)

    def expand_vars(s: str) -> str:
        def repl(match: re.Match[str]) -> str:
            var = match.group(1) or match.group(2)
            return shell_vars.get(var, match.group(0))

        return re.sub(r"\$\{([A-Z0-9_]+)\}|\$([A-Z0-9_]+)", repl, s)

    cbm_ver = ""
    cbm_tar_url = ""
    cbm_checksum_url = ""

    tar_matches = re.findall(
        r"https://github\.com/DeusData/codebase-memory-mcp/releases/download/([^/\"'\s]+)/codebase-memory-mcp-linux-amd64-portable\.tar\.gz",
        rehydrate_text,
    )
    if tar_matches:
        raw_tag = expand_vars(tar_matches[0])
        cbm_ver = raw_tag
        cbm_tar_url = (
            f"https://github.com/DeusData/codebase-memory-mcp/releases/download/"
            f"{raw_tag}/codebase-memory-mcp-linux-amd64-portable.tar.gz"
        )

    chk_matches = re.findall(
        r"https://github\.com/DeusData/codebase-memory-mcp/releases/download/([^/\"'\s]+)/checksums\.txt",
        rehydrate_text,
    )
    if chk_matches:
        raw_tag = expand_vars(chk_matches[0])
        cbm_checksum_url = (
            f"https://github.com/DeusData/codebase-memory-mcp/releases/download/"
            f"{raw_tag}/checksums.txt"
        )
    elif cbm_ver:
        cbm_checksum_url = (
            f"https://github.com/DeusData/codebase-memory-mcp/releases/download/"
            f"{cbm_ver}/checksums.txt"
        )

    opencode_ver = shell_vars.get("OPENCODE_VER", "").strip()
    opencode_sha256 = shell_vars.get("OPENCODE_SHA256", "").strip().lower()
    oc_matches = re.findall(
        r"https://github\.com/anomalyco/opencode/releases/download/([^/\"'\s]+)/opencode-linux-x64\.tar\.gz",
        rehydrate_text,
    )
    if oc_matches:
        expanded_tag = expand_vars(oc_matches[0])
        opencode_tar_url = (
            f"https://github.com/anomalyco/opencode/releases/download/"
            f"{expanded_tag}/opencode-linux-x64.tar.gz"
        )
        if not opencode_ver:
            opencode_ver = expanded_tag.lstrip("v")
    else:
        opencode_ver = opencode_ver or "2.4.3"
        opencode_tar_url = (
            f"https://github.com/anomalyco/opencode/releases/download/"
            f"v{opencode_ver}/opencode-linux-x64.tar.gz"
        )

    uv_url = "https://astral.sh/uv/install.sh"
    uv_matches = re.findall(r"https://astral\.sh/uv[^\s\"']+\.sh", rehydrate_text)
    if uv_matches:
        uv_url = uv_matches[0]

    pip_specs: list[str] = []
    for line in rehydrate_text.splitlines():
        if "pip install" in line and ("ladybug" in line or "mcp-server-ladybug" in line):
            cleaned_line = re.sub(r">/dev/null.*|\|\|\s*true.*$", "", line)
            tokens = cleaned_line.split()
            skip_next = False
            for tok in tokens:
                if skip_next:
                    skip_next = False
                    continue
                if tok in ("--python", "-r", "-c", "--index-url"):
                    skip_next = True
                    continue
                if tok.startswith("-") or tok in ("pip", "uv", "install"):
                    continue
                tok = expand_vars(tok.strip("\"'"))
                if re.match(r"^[A-Za-z0-9_.-]+([=<>!~]=?.+)?$", tok) and (
                    "ladybug" in tok or "mcp" in tok or "starlette" in tok or "uvicorn" in tok
                ):
                    pip_specs.append(tok)

    if not pip_specs:
        pip_specs = ["mcp-server-ladybug==0.1.3", "ladybug==0.23.0"]

    return {
        "codebase_memory_version": cbm_ver or "v0.12.1",
        "codebase_memory_tar_url": cbm_tar_url
        or "https://github.com/DeusData/codebase-memory-mcp/releases/download/v0.12.1/codebase-memory-mcp-linux-amd64-portable.tar.gz",
        "codebase_memory_checksum_url": cbm_checksum_url
        or "https://github.com/DeusData/codebase-memory-mcp/releases/download/v0.12.1/checksums.txt",
        "opencode_version": opencode_ver,
        "opencode_sha256": opencode_sha256
        or "1bf509e8055b00693bf14d1623fd74712a7c6c107565e2acf38044944e7535d7",
        "opencode_tar_url": opencode_tar_url,
        "uv_installer_url": uv_url,
        "ladybug_pip_specs": pip_specs,
    }


def extract_extra_ddl_from_sync_py(sync_text: str) -> list[str]:
    extra: list[str] = []
    for m in re.finditer(
        r"CREATE\s+(NODE|REL)\s+TABLE\s+IF\s+NOT\s+EXISTS\s+([A-Za-z0-9_]+)\s*\([^;)]+(?:\([^)]*\)[^;)]*)*\)",
        sync_text,
        flags=re.IGNORECASE | re.DOTALL,
    ):
        kind = m.group(1).upper()
        name = m.group(2)
        if kind == "NODE" and name in CORE_NODE_TABLES:
            continue
        if kind == "REL" and name in CORE_REL_TABLES:
            continue
        stmt = re.sub(r"\s+", " ", m.group(0)).strip()
        extra.append(stmt)
    return extra


def validate_ladybug_server_script(text: str) -> tuple[bool, str]:
    try:
        compile(text, "ladybug_memory_mcp.py", "exec")
    except SyntaxError as exc:
        return False, f"SyntaxError line {exc.lineno}: {exc.msg}"
    if "uvicorn.run" not in text or "build_starlette_app" not in text:
        return False, "Missing expected Starlette/Uvicorn entrypoint"
    return True, "ok"


def validate_sync_script_interface(text: str) -> tuple[bool, str]:
    try:
        compile(text, "sync_ladybug_memory.py", "exec")
    except SyntaxError as exc:
        return False, f"SyntaxError line {exc.lineno}: {exc.msg}"
    required = ("def ensure_schema", "def sync_connection")
    missing = [r for r in required if r not in text]
    if missing:
        return False, f"Missing expected helpers: {', '.join(missing)}"
    return True, "ok"


def parse_model_tiers_from_archon_yaml(yaml_text: str) -> dict[str, str]:
    """Extract only Excalidraw-rs OpenCode L, M, S, and D model assignments (never Archon runtime)."""

    def extract_tier(section: str, fallback: str) -> str:
        m = re.search(
            rf"^\s*{re.escape(section)}:\s*\n((?:\s{{4,}}.*\n?)*)",
            yaml_text,
            flags=re.MULTILINE,
        )
        block = m.group(1) if m else ""
        mm = re.search(r"^\s*model:\s*([^\s#]+)", block, flags=re.MULTILINE)
        return mm.group(1).strip() if mm else fallback

    dm = re.search(
        r"^\s*opencode:\s*\n(?:\s{4,}.*\n?)*?\s+model:\s*([^\s#]+)",
        yaml_text,
        flags=re.MULTILINE,
    )
    large = extract_tier("large", "opencode/hy4-flash-free")
    medium = extract_tier("medium", "opencode/deepseek-v4.1-flash-free")
    small = extract_tier("small", "opencode/nemotron-3.5-lightning-free")
    default_model = dm.group(1).strip() if dm else large
    return {
        "L": large,
        "M": medium,
        "S": small,
        "D": default_model,
    }


def validate_archon_model_tiers(text: str) -> tuple[bool, str]:
    tiers = parse_model_tiers_from_archon_yaml(text)
    if not all(tiers.get(k) for k in ("L", "M", "S", "D")):
        return False, "Missing L/M/S/D model tiers in archon-config.yaml"
    return True, "ok"


def validate_opencode_config(text: str) -> tuple[bool, str]:
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError as exc:
        return False, f"Invalid JSON in opencode.jsonc: {exc}"
    if not isinstance(parsed, dict) or "mcp" not in parsed:
        return False, "Missing mcp block in opencode.jsonc"
    return True, "ok"


def load_manifest(path: Path) -> dict:
    if not path.is_file():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}
