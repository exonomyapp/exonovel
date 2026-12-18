#!/usr/bin/env python3
"""Unified CLI for ExoNovel dual memory tooling and OpenCode v2 Free models."""

from __future__ import annotations

import argparse
import datetime
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

APPLET_ROOT = Path(os.environ.get("APPLET_ROOT", "/app/applet"))
BOOTSTRAP_SCRIPT = APPLET_ROOT / "scripts" / "memory" / "bootstrap_memory.py"
LESSONS_JSON = APPLET_ROOT / "docs" / "memory-lessons.json"
CBM_BIN = Path("/usr/local/bin/codebase-memory-mcp")
OPENCODE_BIN = Path("/usr/local/bin/opencode")
MEM_ROOT = Path(os.environ.get("EXONOVEL_MEMORY_ROOT", "/root/.exonovel-memory"))
OPENCODE_CFG_DIR = MEM_ROOT / "opencode-config"
OPENCODE_CFG_FILE = OPENCODE_CFG_DIR / "opencode.jsonc"
STATE_FILE = MEM_ROOT / "runtime" / "state.json"
DBOS_BRIDGE_FILE = MEM_ROOT / "runtime" / "dbos-bridge.json"
LADYBUG_HOST = os.environ.get("LADYBUG_HOST", "127.0.0.1")
LADYBUG_PORT = int(os.environ.get("LADYBUG_PORT", "3177"))
DECISION_PORT = int(os.environ.get("DECISION_PORT", "3178"))
LADYBUG_BASE = f"http://{LADYBUG_HOST}:{LADYBUG_PORT}"
DECISION_BASE = f"http://{LADYBUG_HOST}:{DECISION_PORT}"


def _sync_if_stale(reason: str = "cli") -> None:
    """Stop & swap immediately only if upstream Excalidraw-rs or local files differ from active state."""
    subprocess.run(
        ["python3", str(BOOTSTRAP_SCRIPT), "--if-changed", "--no-block-errors", "--reason", reason],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=False,
    )


def _mcp_post(method: str, params: dict | None = None) -> dict:
    payload = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": method,
        "params": params or {},
    }
    req = urllib.request.Request(
        f"{LADYBUG_BASE}/mcp/",
        method="POST",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        },
    )
    with urllib.request.urlopen(req, timeout=15.0) as resp:
        raw = resp.read().decode("utf-8", errors="replace")

    for line in raw.splitlines():
        if line.startswith("data: "):
            return json.loads(line[6:])
    return json.loads(raw)


def _call_ladybug_tool(name: str, arguments: dict) -> None:
    started = time.monotonic()
    target = str(
        arguments.get("query")
        or arguments.get("crate")
        or arguments.get("id")
        or arguments.get("cypher")
        or arguments.get("limit")
        or name
    )
    try:
        res = _mcp_post("tools/call", {"name": name, "arguments": arguments})
    except Exception as exc:
        duration_ms = max(1, int(round((time.monotonic() - started) * 1000)))
        _record_op_event("ladybug-memory", name, target, "error", duration_ms, str(exc))
        raise
    duration_ms = max(1, int(round((time.monotonic() - started) * 1000)))
    if "error" in res:
        _record_op_event("ladybug-memory", name, target, "error", duration_ms, json.dumps(res["error"]))
        print(json.dumps(res["error"], indent=2), file=sys.stderr)
        raise SystemExit(1)
    content = res.get("result", {}).get("content", [])
    printed = False
    for item in content:
        if isinstance(item, dict) and "text" in item:
            print(item["text"])
            printed = True
    if not printed:
        print(json.dumps(res, indent=2))


def _bridge_request(method: str, bridge_path: str, payload: dict | None = None) -> dict:
    if not DBOS_BRIDGE_FILE.is_file():
        return {
            "ok": False,
            "error": "Sync Console DBOS loopback bridge is unavailable (dbos-bridge.json missing). Ensure the dev server on port 3000 is running.",
        }
    try:
        cfg = json.loads(DBOS_BRIDGE_FILE.read_text(encoding="utf-8"))
        base_url = str(cfg.get("url") or "").rstrip("/")
        if not base_url:
            host = str(cfg.get("host") or "127.0.0.1")
            port = int(cfg.get("port") or 3000)
            base_url = f"http://{host}:{port}"
        token = str(cfg.get("token") or "")
    except Exception as exc:
        return {"ok": False, "error": f"Failed to read dbos-bridge.json: {exc}"}

    if not token:
        return {"ok": False, "error": "DBOS bridge token missing in dbos-bridge.json."}

    url = f"{base_url}{bridge_path}"
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {
        "X-Sync-Bridge-Token": token,
        "Accept": "application/json",
    }
    if payload is not None:
        headers["Content-Type"] = "application/json"

    req = urllib.request.Request(url, method=method, data=data, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=20.0) as resp:
            return json.loads(resp.read().decode("utf-8", errors="replace"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        try:
            return json.loads(body)
        except Exception:
            return {"ok": False, "error": f"HTTP {exc.code}: {body}"}
    except Exception as exc:
        return {"ok": False, "error": f"DBOS bridge request failed: {exc}"}


def _record_op_event(
    server: str,
    op: str,
    target: str,
    status: str,
    duration_ms: int,
    detail: str = "",
) -> None:
    if not DBOS_BRIDGE_FILE.is_file():
        return
    try:
        cfg = json.loads(DBOS_BRIDGE_FILE.read_text(encoding="utf-8"))
        base_url = str(cfg.get("url") or "").rstrip("/")
        if not base_url:
            host = str(cfg.get("host") or "127.0.0.1")
            port = int(cfg.get("port") or 3000)
            base_url = f"http://{host}:{port}"
        token = str(cfg.get("token") or "")
        if not token:
            return
        payload = {
            "server": server,
            "op": op,
            "target": str(target or "workspace"),
            "status": status,
            "durationMs": max(0, int(duration_ms)),
            "detail": str(detail or ""),
        }
        req = urllib.request.Request(
            f"{base_url}/internal/mem-dbos/op-event",
            method="POST",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "X-Sync-Bridge-Token": token,
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
        )
        with urllib.request.urlopen(req, timeout=2.5):
            pass
    except Exception:
        pass


def _persist_lesson_to_repo(lesson_id: str, category: str, summary: str, status: str) -> None:
    today = datetime.date.today().isoformat()
    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z")
    items: list[dict] = []
    if LESSONS_JSON.is_file():
        try:
            loaded = json.loads(LESSONS_JSON.read_text(encoding="utf-8"))
            if isinstance(loaded, list):
                items = loaded
        except Exception:
            items = []

    updated = False
    for entry in items:
        if isinstance(entry, dict) and entry.get("id") == lesson_id:
            entry["category"] = category
            entry["summary"] = summary
            entry["status"] = status
            entry.setdefault("created_at", today)
            entry["updated_at"] = now_iso
            updated = True
            break
    if not updated:
        items.append(
            {
                "id": lesson_id,
                "category": category,
                "summary": summary,
                "status": status,
                "created_at": today,
                "updated_at": now_iso,
            }
        )
    LESSONS_JSON.write_text(json.dumps(items, indent=2) + "\n", encoding="utf-8")


def _load_allowed_free_models() -> list[str]:
    if OPENCODE_CFG_FILE.is_file():
        try:
            cfg = json.loads(OPENCODE_CFG_FILE.read_text(encoding="utf-8"))
            wl = cfg.get("provider", {}).get("opencode", {}).get("whitelist", [])
            if isinstance(wl, list) and wl:
                return [
                    m if str(m).startswith("opencode/") else f"opencode/{m}"
                    for m in wl
                ]
        except Exception:
            pass
    if STATE_FILE.is_file():
        try:
            st = json.loads(STATE_FILE.read_text(encoding="utf-8"))
            fm = st.get("opencode_free_models", [])
            if isinstance(fm, list):
                return [str(m) for m in fm]
        except Exception:
            pass
    return []


def _load_tier_info() -> tuple[dict[str, str], dict[str, str], dict]:
    if STATE_FILE.is_file():
        try:
            st = json.loads(STATE_FILE.read_text(encoding="utf-8"))
            resolved = st.get("model_tiers") or {}
            upstream = st.get("upstream_model_tiers") or {}
            repaired = st.get("model_tiers_repaired") or {}
            if isinstance(resolved, dict):
                return resolved, upstream if isinstance(upstream, dict) else {}, repaired if isinstance(repaired, dict) else {}
        except Exception:
            pass
    return {}, {}, {}


def _resolve_tier_flag(raw_tier: str) -> str:
    t = raw_tier.strip().upper()
    mapping = {
        "L": "L",
        "LARGE": "L",
        "M": "M",
        "MEDIUM": "M",
        "S": "S",
        "SMALL": "S",
        "D": "D",
        "DEFAULT": "D",
    }
    return mapping.get(t, "D")


def _ensure(offline: bool = False, force: bool = False) -> None:
    cmd = ["python3", str(BOOTSTRAP_SCRIPT), "--reason", "manual-cli"]
    if offline:
        cmd.append("--offline")
    if force:
        cmd.append("--force")
    r = subprocess.run(cmd, check=False)
    raise SystemExit(r.returncode)


def _run_cbm(tool: str, args_json: str) -> None:
    if not CBM_BIN.is_file():
        print("codebase-memory-mcp is not installed; run `python3 scripts/memory/mem.py ensure`", file=sys.stderr)
        raise SystemExit(1)
    started = time.monotonic()
    r = subprocess.run([str(CBM_BIN), "cli", tool, args_json], check=False)
    duration_ms = max(1, int(round((time.monotonic() - started) * 1000)))
    target = "app-applet"
    try:
        parsed = json.loads(args_json)
        if isinstance(parsed, dict):
            target = str(
                parsed.get("name_pattern")
                or parsed.get("function_name")
                or parsed.get("query")
                or parsed.get("repo_path")
                or parsed.get("project")
                or "app-applet"
            )
    except Exception:
        pass
    _record_op_event(
        "codebase-memory",
        tool,
        target,
        "ok" if r.returncode == 0 else "error",
        duration_ms,
    )
    raise SystemExit(r.returncode)


def _status() -> None:
    out: dict = {
        "codebase_memory": {"installed": CBM_BIN.is_file()},
        "opencode": {"installed": OPENCODE_BIN.is_file()},
        "ladybug": {"healthy": False},
    }
    if CBM_BIN.is_file():
        ver = subprocess.run([str(CBM_BIN), "--version"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, check=False)
        projs = subprocess.run([str(CBM_BIN), "cli", "list_projects"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, check=False)
        out["codebase_memory"]["version"] = ver.stdout.strip()
        out["codebase_memory"]["projects_output"] = projs.stdout.strip()

    resolved_tiers, upstream_tiers, repaired_tiers = _load_tier_info()
    if OPENCODE_BIN.is_file():
        over = subprocess.run([str(OPENCODE_BIN), "--version"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, check=False)
        out["opencode"]["version"] = over.stdout.strip()
        out["opencode"]["free_models"] = _load_allowed_free_models()
        out["opencode"]["model_tiers"] = resolved_tiers
        out["opencode"]["upstream_model_tiers"] = upstream_tiers
        out["opencode"]["model_tiers_repaired"] = repaired_tiers

    try:
        with urllib.request.urlopen(f"{LADYBUG_BASE}/health", timeout=2.0) as r:
            out["ladybug"] = json.loads(r.read().decode("utf-8"))
    except Exception as exc:
        out["ladybug"] = {"healthy": False, "error": str(exc)}

    try:
        with urllib.request.urlopen(f"{DECISION_BASE}/health", timeout=2.0) as r:
            out["decision_model"] = json.loads(r.read().decode("utf-8"))
    except Exception as exc:
        out["decision_model"] = {"ok": False, "ready": False, "model": "local/julia-1-onnx", "error": str(exc)}

    if STATE_FILE.is_file():
        try:
            st = json.loads(STATE_FILE.read_text(encoding="utf-8"))
            out["last_sync"] = {
                "updated_at": st.get("updated_at"),
                "upstream_commit": st.get("upstream_commit"),
                "ladybug_pip_specs": st.get("ladybug_pip_specs"),
                "codebase_memory_version": st.get("codebase_memory_version"),
                "opencode_version": st.get("opencode_version"),
                "model_tiers": resolved_tiers,
                "upstream_model_tiers": upstream_tiers,
                "model_tiers_repaired": repaired_tiers,
            }
        except Exception:
            pass

    print(json.dumps(out, indent=2))


def main() -> int:
    parser = argparse.ArgumentParser(description="ExoNovel Dual Memory & OpenCode Free CLI")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_ensure = sub.add_parser("ensure", help="Check/sync memory engines & OpenCode v2 from Excalidraw-rs")
    p_ensure.add_argument("--offline", action="store_true")
    p_ensure.add_argument("--force", action="store_true")

    sub.add_parser("status", help="Show versions, free models, upstream commit, and live health")

    p_ci = sub.add_parser("code-index", help="Re-index /app/applet in codebase-memory-mcp")
    p_ci.add_argument("--mode", default="fast", choices=["fast", "full"])

    p_cs = sub.add_parser("code-search", help="Run search_graph against app-applet")
    p_cs.add_argument("pattern_or_json", help="Name pattern string or JSON args object")

    p_ct = sub.add_parser("code-trace", help="Run trace_call_path against app-applet")
    p_ct.add_argument("symbol", help="Function/symbol name")

    p_cq = sub.add_parser("code-query", help="Run Cypher query_graph against app-applet")
    p_cq.add_argument("cypher", help="Cypher query")

    p_ds = sub.add_parser("doc-search", help="BM25 full-text search across ADRs, docs, guides, skills, and lessons")
    p_ds.add_argument("query", help="Search terms")
    p_ds.add_argument("--limit", type=int, default=8)

    p_cr = sub.add_parser("crate-impact", help="Show crate dependencies, dependents, and governing ADRs")
    p_cr.add_argument("crate", help="Workspace crate name")

    p_ls = sub.add_parser("lessons", help="List recorded operational lessons")
    p_ls.add_argument("limit", nargs="?", type=int, default=20)

    p_rl = sub.add_parser("record-lesson", help="Persist a verified lesson in LadybugDB and docs/memory-lessons.json")
    p_rl.add_argument("id")
    p_rl.add_argument("category")
    p_rl.add_argument("summary")
    p_rl.add_argument("--status", default="verified")

    p_cy = sub.add_parser("cypher", help="Run raw Cypher against LadybugDB")
    p_cy.add_argument("cypher")

    sub.add_parser("sync", help="Trigger immediate LadybugDB re-sync")
    sub.add_parser("mcp-tools", help="List all currently active MCP tools on :3177/mcp/")

    p_mc = sub.add_parser("mcp-call", help="Invoke any MCP tool exposed on :3177/mcp/")
    p_mc.add_argument("tool")
    p_mc.add_argument("args_json", nargs="?", default="{}")

    sub.add_parser("opencode-models", help="List live-verified Free OpenCode models and L/M/S/D tiers")

    p_dec = sub.add_parser("decide", help="Evaluate a local System-1 decision using D: local/julia-1-onnx")
    p_dec.add_argument("question", help="Decision question")
    p_dec.add_argument("--state", default="", help="Context, log, diff, or state text")
    p_dec.add_argument("--options", nargs="+", required=True, help="2 to 20 candidate options")
    p_dec.add_argument("--type", default="choice", choices=["choice", "score", "noul"])

    p_or = sub.add_parser("opencode-run", help="Delegate a task to a live-verified Free OpenCode model")
    p_or.add_argument("--model", default="", help="Free OpenCode model ID (e.g. opencode/big-pickle)")
    p_or.add_argument("--tier", default="L", help="Generative model tier L, M, or S (default: L; D is Julia-1-ONNX)")
    p_or.add_argument("--agent", default="", help="Optional OpenCode agent profile (e.g. explore, general)")
    p_or.add_argument("--format", default="default", choices=["default", "json"], help="Output format")
    p_or.add_argument("--category", default="general", help="Task category for telemetry (e.g. search, audit, summarize, triage)")
    p_or.add_argument("--timeout", type=int, default=0, help="Optional timeout in seconds (0 = unbounded natural completion)")
    p_or.add_argument("-f", "--file", action="append", default=[], help="Attach file path(s) to the prompt")
    p_or.add_argument("--raw-prompt", action="store_true", help="Send prompt verbatim without ExoNovel memory directive")
    p_or.add_argument("--read-write", action="store_true", help="Allow scoped file edits instead of read-only default")
    p_or.add_argument("--author", default="", help="Optional session author email for DBOS work logging")
    p_or.add_argument("prompt", help="Task prompt for OpenCode")

    p_slog = sub.add_parser("session-log", help="Query DBOS-backed shared session_events via local bridge")
    p_slog.add_argument("--author", default="", help="Filter by author email")
    p_slog.add_argument("--action", default="", help="Filter by actionType (comma-separated allowed)")
    p_slog.add_argument("--q", default="", help="Search text or file filter")
    p_slog.add_argument("--limit", type=int, default=25)

    p_sctx = sub.add_parser("session-context", help="Load recent blow-by-blow chat/decision turns and sibling account activity for compaction recovery")
    p_sctx.add_argument("--author", default="", help="Optional author email filter")
    p_sctx.add_argument("--limit", type=int, default=25)

    p_ssearch = sub.add_parser("session-search", help="Search shared DBOS session_events history")
    p_ssearch.add_argument("query", help="Search terms or file path")
    p_ssearch.add_argument("--limit", type=int, default=25)

    p_srec = sub.add_parser("session-record", help="Record an engineering event or blow-by-blow chat turn through DBOS")
    p_srec.add_argument("title", help="Concise action or turn title")
    p_srec.add_argument("summary", help="Outcome, discussion summary, or technical details")
    p_srec.add_argument(
        "--action",
        default="work",
        help="Action type (chat-turn, decision, discussion, work, schema, doc-edit, failed-attempt, troubleshooting, verification, etc.)",
    )
    p_srec.add_argument("--author", default="", help="Active author account email (e.g. session User Email)")
    p_srec.add_argument("--user-prompt", default="", help="User prompt / request summary for chat-turn records")
    p_srec.add_argument("--decisions", default="", help="Key decisions agreed in the discussion")
    p_srec.add_argument("--response", default="", help="Concise assistant response / conclusion summary")
    p_srec.add_argument("--open-questions", default="", help="Unresolved questions carried forward")
    p_srec.add_argument("--error-output", default="", help="Compiler/test/runtime failure output for failed-attempt events")
    p_srec.add_argument("--rejected", default="", help="Rejected candidate approaches for troubleshooting events")
    p_srec.add_argument("--verification-target", default="", help="URL, selector, test suite, or assertion checked in verification events")
    p_srec.add_argument("--status", default="completed", choices=["completed", "in_progress", "blocked", "failed"])
    p_srec.add_argument("--files", nargs="*", default=[], help="Modified file paths")

    p_leases = sub.add_parser("leases", help="List active concurrent file-edit leases")
    p_leases.add_argument("--author", default="", help="Filter by lease owner email")
    p_leases.add_argument("--file", default="", help="Filter by repository-relative file path")

    p_lclaim = sub.add_parser("lease-claim", help="Claim exclusive temporary edit leases on workspace files")
    p_lclaim.add_argument("files", nargs="+", help="Repository-relative file paths to reserve")
    p_lclaim.add_argument("--author", default="", help="Active author account email")
    p_lclaim.add_argument("--reason", default="", help="Short description of intended edits")
    p_lclaim.add_argument("--ttl-minutes", type=int, default=120, help="Lease TTL in minutes (5-1440)")
    p_lclaim.add_argument("--force", action="store_true", help="Override an existing active lease held by another account")

    p_lrel = sub.add_parser("lease-release", help="Release active concurrent file-edit leases")
    p_lrel.add_argument("files", nargs="+", help="Repository-relative file paths to release")
    p_lrel.add_argument("--author", default="", help="Active author account email")
    p_lrel.add_argument("--force", action="store_true", help="Force release even if held by another account")

    p_ssql = sub.add_parser("session-sql", help="Run read-only SELECT/WITH SQL against shared Neon DBOS views")
    p_ssql.add_argument("sql", help="Single read-only SELECT or WITH statement")
    p_ssql.add_argument("--page", type=int, default=1, help="1-based page number")
    p_ssql.add_argument("--max-rows", type=int, default=200, help="Rows per page (1-200)")

    p_tu = sub.add_parser("tool-upgrades", help="Show tracked memory/runtime tool versions & upgrade proposals")
    p_tu.add_argument("--scan", action="store_true", help="Trigger an upstream npm/PyPI/GitHub release & news scan")

    p_osync = sub.add_parser("opencode-sync", help="Install SQLite outbox triggers & flush OpenCode v2 transcripts append-only to Neon")
    p_osync.add_argument("--author", default="", help="Active author account email")
    p_osync.add_argument("--install-triggers", action="store_true", help="Install SQLite triggers without flushing to Neon")
    p_osync.add_argument("--quiet", action="store_true", help="Suppress JSON output")

    args = parser.parse_args()

    if args.cmd == "session-log":
        qs = {}
        if args.author.strip():
            qs["authorEmail"] = args.author.strip()
        if args.action.strip():
            qs["actionType"] = args.action.strip()
        if args.q.strip():
            qs["q"] = args.q.strip()
        qs["limit"] = str(max(1, min(200, args.limit)))
        res = _bridge_request("GET", f"/internal/mem-dbos/session-events?{urllib.parse.urlencode(qs)}")
        print(json.dumps(res, indent=2))
        return 0 if res.get("ok") else 1
    elif args.cmd == "session-context":
        qs = {"limit": str(max(5, min(100, args.limit)))}
        if args.author.strip():
            qs["authorEmail"] = args.author.strip()
        res = _bridge_request("GET", f"/internal/mem-dbos/session-context?{urllib.parse.urlencode(qs)}")
        print(json.dumps(res, indent=2))
        return 0 if res.get("ok") else 1
    elif args.cmd == "session-search":
        qs = {"q": args.query, "limit": str(max(1, min(200, args.limit)))}
        res = _bridge_request("GET", f"/internal/mem-dbos/session-events?{urllib.parse.urlencode(qs)}")
        print(json.dumps(res, indent=2))
        return 0 if res.get("ok") else 1
    elif args.cmd == "session-record":
        resolved_author = (
            args.author.strip()
            or os.environ.get("EXONOVEL_SESSION_AUTHOR", "").strip()
        )
        if not resolved_author:
            err = {
                "ok": False,
                "error": "Explicit --author <session-account-email> or EXONOVEL_SESSION_AUTHOR is required for session-record.",
            }
            print(json.dumps(err, indent=2), file=sys.stderr)
            return 1
        metadata: dict = {}
        if args.user_prompt.strip():
            metadata["userPrompt"] = args.user_prompt.strip()
        if args.decisions.strip():
            metadata["decisions"] = args.decisions.strip()
        if args.response.strip():
            metadata["assistantSummary"] = args.response.strip()
        if args.open_questions.strip():
            metadata["openQuestions"] = args.open_questions.strip()
        if args.error_output.strip():
            metadata["errorOutput"] = args.error_output.strip()
        if args.rejected.strip():
            metadata["rejectedAlternatives"] = args.rejected.strip()
        if args.verification_target.strip():
            metadata["verificationTarget"] = args.verification_target.strip()
        payload: dict = {
            "title": args.title,
            "summary": args.summary,
            "actionType": args.action,
            "status": args.status,
            "filesChanged": args.files,
            "authorEmail": resolved_author,
        }
        if metadata:
            payload["metadata"] = metadata
        res = _bridge_request("POST", "/internal/mem-dbos/session-events", payload)
        print(json.dumps(res, indent=2))
        return 0 if res.get("ok") else 1
    elif args.cmd == "leases":
        qs = {}
        if args.author.strip():
            qs["ownerEmail"] = args.author.strip()
        if args.file.strip():
            qs["filePath"] = args.file.strip()
        suffix = f"?{urllib.parse.urlencode(qs)}" if qs else ""
        res = _bridge_request("GET", f"/internal/mem-dbos/leases{suffix}")
        print(json.dumps(res, indent=2))
        return 0 if res.get("ok") else 1
    elif args.cmd == "lease-claim":
        resolved_author = (
            args.author.strip()
            or os.environ.get("EXONOVEL_SESSION_AUTHOR", "").strip()
        )
        if not resolved_author:
            err = {
                "ok": False,
                "error": "Explicit --author <session-account-email> or EXONOVEL_SESSION_AUTHOR is required for lease-claim.",
            }
            print(json.dumps(err, indent=2), file=sys.stderr)
            return 1
        res = _bridge_request(
            "POST",
            "/internal/mem-dbos/leases/claim",
            {
                "files": args.files,
                "ownerEmail": resolved_author,
                "reason": args.reason.strip(),
                "ttlMinutes": args.ttl_minutes,
                "force": bool(args.force),
            },
        )
        print(json.dumps(res, indent=2))
        return 0 if res.get("ok") else 1
    elif args.cmd == "lease-release":
        resolved_author = (
            args.author.strip()
            or os.environ.get("EXONOVEL_SESSION_AUTHOR", "").strip()
        )
        if not resolved_author:
            err = {
                "ok": False,
                "error": "Explicit --author <session-account-email> or EXONOVEL_SESSION_AUTHOR is required for lease-release.",
            }
            print(json.dumps(err, indent=2), file=sys.stderr)
            return 1
        res = _bridge_request(
            "POST",
            "/internal/mem-dbos/leases/release",
            {
                "files": args.files,
                "ownerEmail": resolved_author,
                "force": bool(args.force),
            },
        )
        print(json.dumps(res, indent=2))
        return 0 if res.get("ok") else 1
    elif args.cmd == "session-sql":
        res = _bridge_request(
            "POST",
            "/internal/mem-dbos/session-events/query",
            {"sql": args.sql, "page": args.page, "pageSize": args.max_rows},
        )
        print(json.dumps(res, indent=2))
        return 0 if res.get("ok") else 1
    elif args.cmd == "tool-upgrades":
        if args.scan:
            res = _bridge_request("POST", "/internal/mem-dbos/tool-upgrades/scan", {})
        else:
            res = _bridge_request("GET", "/internal/mem-dbos/tool-upgrades")
        print(json.dumps(res, indent=2))
        return 0 if res.get("ok") else 1
    elif args.cmd == "opencode-sync":
        sys.path.insert(0, str(APPLET_ROOT / "scripts" / "memory"))
        import opencode_sqlite_sync  # noqa: E402
        res = opencode_sqlite_sync.ensure_and_flush(
            author_email=args.author,
            flush_rows=not args.install_triggers,
        )
        if not args.quiet:
            print(json.dumps(res, indent=2))
        return 0 if res.get("ok") else 1

    if args.cmd == "ensure":
        _ensure(offline=args.offline, force=args.force)
    elif args.cmd == "status":
        _sync_if_stale("cli-status")
        _status()
        return 0

    _sync_if_stale(f"cli-{args.cmd}")

    if args.cmd == "code-index":
        _run_cbm("index_repository", json.dumps({"repo_path": str(APPLET_ROOT), "mode": args.mode}))
    elif args.cmd == "code-search":
        raw = args.pattern_or_json.strip()
        payload = json.loads(raw) if raw.startswith("{") else {"name_pattern": raw}
        payload.setdefault("project", "app-applet")
        _run_cbm("search_graph", json.dumps(payload))
    elif args.cmd == "code-trace":
        _run_cbm("trace_call_path", json.dumps({"project": "app-applet", "function_name": args.symbol}))
    elif args.cmd == "code-query":
        _run_cbm("query_graph", json.dumps({"project": "app-applet", "query": args.cypher}))
    elif args.cmd == "doc-search":
        _call_ladybug_tool("search_docs", {"query": args.query, "limit": args.limit})
    elif args.cmd == "crate-impact":
        _call_ladybug_tool("crate_impact", {"crate": args.crate})
    elif args.cmd == "lessons":
        _call_ladybug_tool("list_lessons", {"limit": args.limit})
    elif args.cmd == "record-lesson":
        _persist_lesson_to_repo(args.id, args.category, args.summary, args.status)
        _call_ladybug_tool(
            "record_lesson",
            {"id": args.id, "category": args.category, "summary": args.summary, "status": args.status},
        )
    elif args.cmd == "cypher":
        _call_ladybug_tool("query", {"cypher": args.cypher})
    elif args.cmd == "sync":
        req = urllib.request.Request(f"{LADYBUG_BASE}/sync", method="POST", data=b"{}")
        with urllib.request.urlopen(req, timeout=10.0) as r:
            print(r.read().decode("utf-8"))
    elif args.cmd == "mcp-tools":
        res = _mcp_post("tools/list", {})
        print(json.dumps(res.get("result", res), indent=2))
    elif args.cmd == "mcp-call":
        _call_ladybug_tool(args.tool, json.loads(args.args_json))
    elif args.cmd == "opencode-models":
        resolved_tiers, upstream_tiers, repaired_tiers = _load_tier_info()
        print(
            json.dumps(
                {
                    "free_models": _load_allowed_free_models(),
                    "model_tiers": resolved_tiers,
                    "upstream_model_tiers": upstream_tiers,
                    "model_tiers_repaired": repaired_tiers,
                },
                indent=2,
            )
        )
    elif args.cmd == "decide":
        started = time.monotonic()
        req = urllib.request.Request(
            f"{DECISION_BASE}/decide",
            method="POST",
            data=json.dumps(
                {
                    "state": args.state,
                    "question": args.question,
                    "options": args.options,
                    "type": args.type,
                }
            ).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=15.0) as r:
                body = r.read().decode("utf-8")
            print(body)
        except Exception as exc:
            duration_ms = max(1, int(round((time.monotonic() - started) * 1000)))
            _record_op_event("decision-model", "decide", args.question, "error", duration_ms, str(exc))
            raise
    elif args.cmd == "opencode-run":
        if not OPENCODE_BIN.is_file():
            print("OpenCode is not installed; run `python3 scripts/memory/mem.py ensure`", file=sys.stderr)
            return 1
        allowed = _load_allowed_free_models()
        if not allowed:
            print("No verified Free OpenCode models available.", file=sys.stderr)
            return 1
        resolved_tiers, _, _ = _load_tier_info()
        tier_key = _resolve_tier_flag(args.tier)
        if tier_key == "D" and not args.model.strip():
            tier_key = "L"
        chosen = args.model.strip() or resolved_tiers.get(tier_key) or (
            "opencode/nemotron-3.5-lightning-free"
            if "opencode/nemotron-3.5-lightning-free" in allowed
            else allowed[0]
        )
        if not chosen.startswith("opencode/"):
            chosen = f"opencode/{chosen}"
        if chosen not in allowed:
            print(
                f"Rejected '{chosen}': only live-verified Free OpenCode models are allowed: {', '.join(allowed)}",
                file=sys.stderr,
            )
            return 1

        if args.raw_prompt:
            effective_prompt = args.prompt
        else:
            write_clause = (
                "Modify ONLY the files explicitly named in [Task]; leave unrelated files untouched."
                if args.read_write
                else "Operate strictly READ-ONLY; do not modify files unless [Task] explicitly commands editing a named file."
            )
            effective_prompt = (
                "[ExoNovel Subagent Rules]\n"
                "1. Query MCP tools FIRST before scanning raw workspace files: "
                "use `ladybug-memory` (`search_docs`, `crate_impact`, `list_lessons`), "
                "`codebase-memory` (`search_graph`, `trace_call_path`, `query_graph`), "
                "and `decision-model` (`decide`).\n"
                "2. Never run `rustc` or `cargo` locally inside `/app/applet`.\n"
                "3. " + write_clause + "\n"
                "4. Cite exact file paths, symbol names, line numbers, and evidence-only facts (no speculative words).\n"
                "5. Never invoke `mem.py session-record`, `mem.py lease-claim`, or `mem.py lease-release`; the parent session manages DBOS attribution and file leases.\n\n"
                f"[Task]\n{args.prompt}"
            )

        cmd = [
            str(OPENCODE_BIN),
            "run",
            "--standalone",
            "--auto",
            "--model",
            chosen,
        ]
        if args.agent.strip():
            cmd.extend(["--agent", args.agent.strip()])
        if args.format == "json":
            cmd.extend(["--format", "json"])
        for fp in args.file:
            if fp.strip():
                cmd.extend(["--file", fp.strip()])
        cmd.append(effective_prompt)

        resolved_author = (
            args.author.strip()
            or os.environ.get("EXONOVEL_SESSION_AUTHOR", "").strip()
        )
        child_env = dict(os.environ)
        child_env["OPENCODE_CONFIG_DIR"] = str(OPENCODE_CFG_DIR)
        child_env["OPENCODE_CONFIG"] = str(OPENCODE_CFG_FILE)
        child_env.setdefault("XDG_CONFIG_HOME", "/root/.config")
        if resolved_author:
            child_env["EXONOVEL_SESSION_AUTHOR"] = resolved_author
        else:
            print(
                "[mem.py] Notice: --author / EXONOVEL_SESSION_AUTHOR omitted; DBOS opencode-run delegation checkpoints skipped.",
                file=sys.stderr,
            )

        try:
            sys.path.insert(0, str(APPLET_ROOT / "scripts" / "memory"))
            import opencode_sqlite_sync  # noqa: E402
            opencode_sqlite_sync.ensure_and_flush(author_email=resolved_author, flush_rows=False)
        except Exception:
            pass

        timeout_sec = int(args.timeout or 0)
        run_timeout = max(15, timeout_sec) if timeout_sec > 0 else None
        category = (args.category or "general").strip().lower()[:32] or "general"
        if resolved_author:
            _bridge_request(
                "POST",
                "/internal/mem-dbos/session-events",
                {
                    "title": f"Started OpenCode {tier_key} delegation: {args.prompt}",
                    "summary": f"Delegated {category} task to {chosen}. Live step flushes active via SQLite outbox + plugin.",
                    "actionType": "work",
                    "status": "in_progress",
                    "filesChanged": [fp for fp in args.file if fp.strip()],
                    "authorEmail": resolved_author,
                    "metadata": {
                        "verificationTarget": chosen,
                        "category": category,
                    },
                },
            )
        started = time.monotonic()
        status_label = "ok"
        detail_msg = f"{chosen} [{category}]"
        stdout_text = ""
        stderr_text = ""
        rc = 0
        try:
            proc = subprocess.run(
                cmd,
                cwd=str(APPLET_ROOT),
                env=child_env,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                timeout=run_timeout,
                check=False,
            )
            rc = proc.returncode
            stdout_text = proc.stdout or ""
            stderr_text = proc.stderr or ""
            if rc != 0:
                status_label = "error"
                err_note = stderr_text.strip() or stdout_text.strip()
                detail_msg = f"{chosen} [{category}] (rc={rc})" + (f": {err_note}" if err_note else "")
        except subprocess.TimeoutExpired as exc:
            rc = 124
            status_label = "timeout"
            stdout_text = (exc.stdout or "") if isinstance(exc.stdout, str) else ""
            stderr_text = f"opencode run timed out after {run_timeout}s"
            detail_msg = f"{chosen} [{category}] ({stderr_text})"

        duration_ms = max(1, int(round((time.monotonic() - started) * 1000)))
        if stdout_text:
            print(stdout_text, end="" if stdout_text.endswith("\n") else "\n")
        if stderr_text:
            print(stderr_text, file=sys.stderr, end="" if stderr_text.endswith("\n") else "\n")

        if rc == 0:
            full_output = stdout_text.strip()
            if full_output:
                detail_msg = f"{chosen} [{category}]\n\n{full_output}"

        _record_op_event(
            "opencode",
            f"opencode-run:{tier_key}:{category}",
            args.prompt,
            status_label,
            duration_ms,
            detail=detail_msg,
        )

        if resolved_author:
            full_summary_output = stdout_text.strip() or stderr_text.strip() or f"status={status_label}"
            _bridge_request(
                "POST",
                "/internal/mem-dbos/session-events",
                {
                    "title": f"OpenCode {tier_key} delegation: {args.prompt}",
                    "summary": f"Delegated to {chosen} ({duration_ms}ms, status={status_label}).",
                    "actionType": "work" if rc == 0 else "failed-attempt",
                    "status": "completed" if rc == 0 else "failed",
                    "filesChanged": [fp for fp in args.file if fp.strip()],
                    "authorEmail": resolved_author,
                    "metadata": {
                        "assistantSummary": full_summary_output,
                        "verificationTarget": chosen,
                    },
                },
            )
        try:
            sys.path.insert(0, str(APPLET_ROOT / "scripts" / "memory"))
            import opencode_sqlite_sync  # noqa: E402
            opencode_sqlite_sync.ensure_and_flush(author_email=resolved_author, flush_rows=True)
        except Exception:
            pass
        return rc

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
