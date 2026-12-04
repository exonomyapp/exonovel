#!/usr/bin/env python3
"""Unified CLI for ExoNovel dual memory tooling and OpenCode v2 Free models."""

from __future__ import annotations

import argparse
import datetime
import json
import os
import subprocess
import sys
import urllib.request
from pathlib import Path

APPLET_ROOT = Path(os.environ.get("APPLET_ROOT", "/app/applet"))
BOOTSTRAP_SCRIPT = APPLET_ROOT / "scripts" / "memory" / "bootstrap_memory.py"
LESSONS_JSON = APPLET_ROOT / "docs" / "memory-lessons.json"
CBM_BIN = Path("/usr/local/bin/codebase-memory-mcp")
OPENCODE_BIN = Path("/usr/local/bin/opencode")
MEM_ROOT = Path(os.environ.get("EXONOVEL_MEMORY_ROOT", "/root/.exonovel-memory"))
OPENCODE_CFG_FILE = MEM_ROOT / "opencode-config" / "opencode.jsonc"
STATE_FILE = MEM_ROOT / "runtime" / "state.json"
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
    res = _mcp_post("tools/call", {"name": name, "arguments": arguments})
    if "error" in res:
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
    r = subprocess.run([str(CBM_BIN), "cli", tool, args_json], check=False)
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

    p_ds = sub.add_parser("doc-search", help="BM25 full-text search across ADRs, docs, guides, skills, session.md")
    p_ds.add_argument("query", help="Search terms")
    p_ds.add_argument("--limit", type=int, default=8)

    p_cr = sub.add_parser("crate-impact", help="Show crate dependencies, dependents, and governing ADRs")
    p_cr.add_argument("crate", help="Crate name (e.g. exonovel-app, exonovel-server, exonovel-frontend)")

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

    p_or = sub.add_parser("opencode-run", help="Delegate a generative task to a live-verified Free OpenCode model")
    p_or.add_argument("--model", default="", help="Free OpenCode model ID (e.g. opencode/big-pickle)")
    p_or.add_argument("--tier", default="L", help="Generative model tier L, M, or S (default: L; D is Julia-1-ONNX)")
    p_or.add_argument("prompt", help="Task prompt for OpenCode")

    args = parser.parse_args()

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
        with urllib.request.urlopen(req, timeout=15.0) as r:
            print(r.read().decode("utf-8"))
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
        r = subprocess.run(
            [str(OPENCODE_BIN), "run", "--standalone", "--model", chosen, args.prompt],
            cwd=str(APPLET_ROOT),
            stdin=subprocess.DEVNULL,
            check=False,
        )
        return r.returncode

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
