#!/usr/bin/env python3
"""Parse selective memory and OpenCode tooling metadata from adamosophy/Excalidraw-rs."""

from __future__ import annotations

import ast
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
    "scripts/factory/decision_mcp.py",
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


def fetch_upstream_commit_meta_at(ref: str, timeout: float = 12.0) -> dict[str, str] | None:
    ref_clean = (ref or "").strip()
    if not ref_clean:
        return None
    url = f"https://api.github.com/repos/{UPSTREAM_REPO}/commits/{ref_clean}"
    req = urllib.request.Request(url, headers=_github_headers())
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            top = json.loads(resp.read().decode("utf-8"))
            if isinstance(top, dict) and top.get("sha"):
                return {
                    "commit_sha": str(top.get("sha") or ""),
                    "commit_date": str(
                        top.get("commit", {}).get("committer", {}).get("date") or ""
                    ),
                    "commit_message": str(
                        top.get("commit", {}).get("message") or ""
                    ).splitlines()[0],
                }
    except Exception:
        return None
    return None


def fetch_upstream_raw(
    rel_path: str,
    timeout: float = 15.0,
    ref: str | None = None,
) -> bytes:
    target_ref = (ref or UPSTREAM_BRANCH).strip() or UPSTREAM_BRANCH
    url = f"https://raw.githubusercontent.com/{UPSTREAM_REPO}/{target_ref}/{rel_path}"
    req = urllib.request.Request(url, headers={"User-Agent": "ExoNovel-Memory-Sync"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def resolve_latest_github_release(repo: str, timeout: float = 8.0) -> str:
    """Resolve latest GitHub release tag dynamically (e.g. DeusData/codebase-memory-mcp)."""
    url = f"https://api.github.com/repos/{repo}/releases/latest"
    req = urllib.request.Request(url, headers=_github_headers())
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        data = json.loads(resp.read().decode("utf-8"))
        return str(data.get("tag_name") or "").strip()


def resolve_release_sha256(sums_url: str, asset_suffix: str, timeout: float = 10.0) -> str:
    """Download checksums.txt / SHA256SUMS and return expected lowercase SHA-256 hex for asset_suffix."""
    txt = fetch_url(sums_url, timeout=timeout).decode("utf-8", errors="replace")
    for line in txt.splitlines():
        parts = line.strip().split()
        if len(parts) >= 2 and parts[-1].lstrip("*").endswith(asset_suffix):
            cand = parts[0].strip().lower()
            if re.fullmatch(r"[0-9a-f]{64}", cand):
                return cand
    return ""


def resolve_julia_hf_meta(repo: str = "SupersonicLabs/Julia-1-ONNX", timeout: float = 8.0) -> dict[str, str]:
    """Fetch current HuggingFace repo sha & lastModified for Julia-1-ONNX."""
    url = f"https://huggingface.co/api/models/{repo}"
    req = urllib.request.Request(url, headers={"User-Agent": "ExoNovel-Memory-Sync"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        data = json.loads(resp.read().decode("utf-8"))
        return {
            "repo": repo,
            "sha": str(data.get("sha") or ""),
            "lastModified": str(data.get("lastModified") or ""),
        }


def parse_memory_specs_from_rehydrate(
    rehydrate_text: str,
    allow_dynamic_release_lookup: bool = True,
    pinned_tooling: dict | None = None,
) -> dict:
    """Extract only memory + OpenCode binary specs from Excalidraw-rs rehydrate.sh (never Archon/Factory)."""
    pinned = pinned_tooling if isinstance(pinned_tooling, dict) else {}
    pinned_cbm_ver = str(pinned.get("codebase_memory_version") or "v0.12.1").strip() or "v0.12.1"
    pinned_oc_ver = str(pinned.get("opencode_version") or "2.4.4").strip().lstrip("v") or "2.4.4"
    pinned_oc_sha = str(pinned.get("opencode_sha256") or "").strip().lower()

    shell_vars: dict[str, str] = {}
    for line in rehydrate_text.splitlines():
        m = re.match(r'^\s*([A-Z0-9_]+)\s*=\s*"([^"\n$]+)"\s*$', line)
        if m:
            shell_vars[m.group(1)] = m.group(2)

    def _has_unexpanded_var(s: str) -> bool:
        return bool(re.search(r"\$\{?[A-Za-z_][A-Za-z0-9_]*\}?", s))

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
        if _has_unexpanded_var(raw_tag):
            if allow_dynamic_release_lookup:
                try:
                    raw_tag = resolve_latest_github_release("DeusData/codebase-memory-mcp") or pinned_cbm_ver
                except Exception:
                    raw_tag = pinned_cbm_ver
            else:
                raw_tag = pinned_cbm_ver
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
        raw_chk_tag = expand_vars(chk_matches[0])
        if _has_unexpanded_var(raw_chk_tag):
            raw_chk_tag = cbm_ver or pinned_cbm_ver
        cbm_checksum_url = (
            f"https://github.com/DeusData/codebase-memory-mcp/releases/download/"
            f"{raw_chk_tag}/checksums.txt"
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
        if _has_unexpanded_var(expanded_tag):
            if allow_dynamic_release_lookup:
                try:
                    expanded_tag = resolve_latest_github_release("anomalyco/opencode") or f"v{pinned_oc_ver}"
                except Exception:
                    expanded_tag = f"v{pinned_oc_ver}"
            else:
                expanded_tag = f"v{pinned_oc_ver}"
                if not opencode_sha256 and pinned_oc_sha:
                    opencode_sha256 = pinned_oc_sha
        opencode_tar_url = (
            f"https://github.com/anomalyco/opencode/releases/download/"
            f"{expanded_tag}/opencode-linux-x64.tar.gz"
        )
        opencode_checksum_url = (
            f"https://github.com/anomalyco/opencode/releases/download/"
            f"{expanded_tag}/SHA256SUMS"
        )
        if not opencode_ver or _has_unexpanded_var(opencode_ver):
            opencode_ver = expanded_tag.lstrip("v")
        if not opencode_sha256:
            try:
                opencode_sha256 = resolve_release_sha256(
                    opencode_checksum_url, "opencode-linux-x64.tar.gz"
                )
            except Exception:
                opencode_sha256 = ""
    else:
        opencode_ver = opencode_ver or pinned_oc_ver
        if not opencode_sha256 and opencode_ver == pinned_oc_ver:
            opencode_sha256 = pinned_oc_sha
        opencode_tar_url = (
            f"https://github.com/anomalyco/opencode/releases/download/"
            f"v{opencode_ver}/opencode-linux-x64.tar.gz"
        )
        opencode_checksum_url = (
            f"https://github.com/anomalyco/opencode/releases/download/"
            f"v{opencode_ver}/SHA256SUMS"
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
        pip_specs = ["ladybug", "mcp", "starlette", "uvicorn"]

    decision_pip_specs: list[str] = []
    for line in rehydrate_text.splitlines():
        if "pip install" in line and ("onnxruntime" in line or "tokenizers" in line):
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
                if re.match(r"^[A-Za-z0-9_.-]+([=<>!~]=?.+)?$", tok):
                    decision_pip_specs.append(tok)

    if not decision_pip_specs:
        decision_pip_specs = ["onnxruntime", "tokenizers", "numpy", "mcp", "starlette", "uvicorn"]

    julia_repo = "SupersonicLabs/Julia-1-ONNX"
    julia_sha = ""
    try:
        julia_sha = resolve_julia_hf_meta(julia_repo).get("sha", "")
    except Exception:
        julia_sha = ""

    return {
        "codebase_memory_version": cbm_ver or "v0.12.1",
        "codebase_memory_tar_url": cbm_tar_url
        or "https://github.com/DeusData/codebase-memory-mcp/releases/download/v0.12.1/codebase-memory-mcp-linux-amd64-portable.tar.gz",
        "codebase_memory_checksum_url": cbm_checksum_url
        or "https://github.com/DeusData/codebase-memory-mcp/releases/download/v0.12.1/checksums.txt",
        "opencode_version": opencode_ver,
        "opencode_sha256": opencode_sha256,
        "opencode_checksum_url": opencode_checksum_url,
        "opencode_tar_url": opencode_tar_url,
        "uv_installer_url": uv_url,
        "ladybug_pip_specs": pip_specs,
        "decision_pip_specs": decision_pip_specs,
        "julia_model_id": "local/julia-1-onnx",
        "julia_model_repo": julia_repo,
        "julia_model_sha": julia_sha,
        "julia_model_files": ["tokenizer.json", "tokenizer_config.json", "model.onnx", "model.onnx.data"],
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


def _extract_top_level_imports(text: str) -> set[str]:
    tree = ast.parse(text)
    roots: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                roots.add(alias.name.split(".", 1)[0])
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            roots.add(node.module.split(".", 1)[0])
    return roots


def _top_level_defs(tree: ast.Module) -> set[str]:
    names: set[str] = set()
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            names.add(node.name)
    return names


def _has_relative_imports(tree: ast.Module) -> bool:
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.level > 0:
            return True
    return False


def _collect_string_literals(tree: ast.Module) -> set[str]:
    vals: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            vals.add(node.value)
    return vals


def _calls_attribute(tree: ast.Module, obj_name: str, attr_name: str) -> bool:
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
            if (
                node.func.attr == attr_name
                and isinstance(node.func.value, ast.Name)
                and node.func.value.id == obj_name
            ):
                return True
    return False


def validate_ladybug_server_script(text: str) -> tuple[bool, str]:
    try:
        tree = ast.parse(text, filename="ladybug_memory_mcp.py")
    except SyntaxError as exc:
        return False, f"SyntaxError line {exc.lineno}: {exc.msg}"
    if _has_relative_imports(tree):
        return False, "Relative imports are unsupported in standalone runtime scripts"
    defs = _top_level_defs(tree)
    missing_defs = [fn for fn in ("build_starlette_app", "main") if fn not in defs]
    if missing_defs:
        return False, f"Missing required entrypoint(s): {', '.join(missing_defs)}"
    if not _calls_attribute(tree, "uvicorn", "run"):
        return False, "Missing uvicorn.run(...) ASGI launch call"
    strings = _collect_string_literals(tree)
    missing_routes = [r for r in ("/health", "/mcp") if r not in strings]
    if missing_routes:
        return False, f"Missing required HTTP/MCP route(s): {', '.join(missing_routes)}"
    return True, "ok"


def validate_sync_script_interface(text: str) -> tuple[bool, str]:
    try:
        tree = ast.parse(text, filename="sync_ladybug_memory.py")
    except SyntaxError as exc:
        return False, f"SyntaxError line {exc.lineno}: {exc.msg}"
    if _has_relative_imports(tree):
        return False, "Relative imports are unsupported in standalone sync scripts"
    defs = _top_level_defs(tree)
    required = ("ensure_schema", "sync_connection", "enrich_doc_rows")
    missing = [r for r in required if r not in defs]
    if missing:
        return False, f"Missing expected helpers: {', '.join(missing)}"
    return True, "ok"


def validate_decision_server_script(text: str) -> tuple[bool, str]:
    try:
        tree = ast.parse(text, filename="decision_mcp.py")
    except SyntaxError as exc:
        return False, f"SyntaxError line {exc.lineno}: {exc.msg}"
    if _has_relative_imports(tree):
        return False, "Relative imports are unsupported in standalone runtime scripts"
    defs = _top_level_defs(tree)
    missing_defs = [
        fn for fn in ("build_starlette_app", "main", "run_decisions") if fn not in defs
    ]
    if missing_defs:
        return False, f"Missing required entrypoint(s): {', '.join(missing_defs)}"
    if not _calls_attribute(tree, "uvicorn", "run"):
        return False, "Missing uvicorn.run(...) ASGI launch call"
    strings = _collect_string_literals(tree)
    missing_routes = [r for r in ("/health", "/decide", "/mcp") if r not in strings]
    if missing_routes:
        return False, f"Missing required HTTP/MCP route(s): {', '.join(missing_routes)}"
    return True, "ok"


def parse_model_tiers_from_archon_yaml(yaml_text: str) -> dict[str, str]:
    """Extract Excalidraw-rs L, M, S OpenCode free model tiers and keep D strictly on local/julia-1-onnx."""

    def extract_tier(section: str, fallback: str) -> str:
        m = re.search(
            rf"^\s*{re.escape(section)}:\s*\n((?:\s{{4,}}.*\n?)*)",
            yaml_text,
            flags=re.MULTILINE,
        )
        block = m.group(1) if m else ""
        mm = re.search(r"^\s*model:\s*([^\s#]+)", block, flags=re.MULTILINE)
        return mm.group(1).strip() if mm else fallback

    large = extract_tier("large", "opencode/hy4-flash-free")
    medium = extract_tier("medium", "opencode/deepseek-v4.1-flash-free")
    small = extract_tier("small", "opencode/nemotron-3.5-lightning-free")
    return {
        "L": large,
        "M": medium,
        "S": small,
        "D": "local/julia-1-onnx",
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
