#!/usr/bin/env python3
"""Synchronize ExoNovel workspace crates, ADRs, guides, skills, and lessons into LadybugDB."""

from __future__ import annotations

import datetime
import json
import os
import re
import tomllib
import urllib.error
import urllib.request
from pathlib import Path

import ladybug as lb

MEM_ROOT = Path(os.environ.get("EXONOVEL_MEMORY_ROOT", "/root/.exonovel-memory"))
DEFAULT_DB_PATH = Path(
    os.environ.get(
        "LADYBUG_DB_PATH",
        str(MEM_ROOT / "cache" / "exonovel.lbug"),
    )
)
APPLET_ROOT = Path(os.environ.get("APPLET_ROOT", "/app/applet"))
REPO_DIR = Path(os.environ.get("EXONOVEL_REPO_DIR", str(APPLET_ROOT)))
REPO_ROOT = REPO_DIR

CRATE_DESCRIPTIONS: dict[str, tuple[str, bool, str]] = {
    "exonovel-app": (
        "shared-ui",
        False,
        "Shared Leptos 0.8 UI components, router, Loro CRDT editor, live SSE state, and session FSM",
    ),
    "exonovel-frontend": (
        "web-wasm",
        False,
        "Leptos CSR/hydrate WebAssembly entrypoint targeting wasm32-unknown-unknown",
    ),
    "exonovel-server": (
        "server",
        True,
        "Axum native SSR server, Neon PostgreSQL/PgListener, RLS multi-tenancy, Better Auth, Brevo, and WebSocket presence",
    ),
    "sync-console": (
        "workspace-tool",
        True,
        "AI-Studio-only GitHub Sync Console (sync-console/) isolated from the production Rust build",
    ),
}

UPSTREAM_TOOLING_MAPPINGS: list[tuple[str, str, str]] = [
    (
        "sync-console",
        "adamosophy/Excalidraw-rs:scripts/factory/ladybug_memory_mcp.py",
        "Live LadybugDB MCP + HTTP + file-watcher server auto-synced from Excalidraw-rs",
    ),
    (
        "sync-console",
        "adamosophy/Excalidraw-rs:scripts/factory/decision_mcp.py",
        "Local System-1 Julia-1-ONNX classifier daemon (:3178) auto-synced from Excalidraw-rs",
    ),
    (
        "sync-console",
        "adamosophy/Excalidraw-rs:scripts/factory/rehydrate.sh",
        "Automated version pinning for codebase-memory-mcp, opencode, uv, ladybug, and Julia-1-ONNX",
    ),
    (
        "sync-console",
        "adamosophy/Excalidraw-rs:scripts/factory/sync_ladybug_memory.py",
        "Reference LadybugDB graph schema (Crate, Doc, UpstreamPkg, Lesson, doc_fts)",
    ),
    (
        "sync-console",
        "adamosophy/Excalidraw-rs:scripts/factory/opencode.jsonc",
        "OpenCode v2 free-model whitelist and MCP server integration",
    ),
]


def load_persistent_lessons() -> list[tuple[str, str, str, str, str]]:
    lessons_file = APPLET_ROOT / "docs" / "memory-lessons.json"
    today = datetime.date.today().isoformat()
    if not lessons_file.is_file():
        return []
    try:
        items = json.loads(lessons_file.read_text(encoding="utf-8"))
        out: list[tuple[str, str, str, str, str]] = []
        if isinstance(items, list):
            for it in items:
                if not isinstance(it, dict) or not it.get("id"):
                    continue
                out.append(
                    (
                        str(it["id"]),
                        str(it.get("category") or "general"),
                        str(it.get("summary") or ""),
                        str(it.get("status") or "verified"),
                        str(it.get("created_at") or today),
                    )
                )
        return out
    except Exception:
        return []


def discover_crates() -> tuple[list[tuple[str, str, str, bool, str]], list[tuple[str, str]]]:
    crates: list[tuple[str, str, str, bool, str]] = []
    deps: list[tuple[str, str]] = []
    root_cargo = REPO_DIR / "Cargo.toml"
    members: list[str] = ["crates/app", "crates/frontend", "crates/server"]
    if root_cargo.is_file():
        try:
            parsed = tomllib.loads(root_cargo.read_text(encoding="utf-8"))
            ws_members = parsed.get("workspace", {}).get("members")
            if isinstance(ws_members, list) and ws_members:
                members = [str(m) for m in ws_members]
        except Exception:
            pass

    discovered_names: set[str] = set()
    parsed_manifests: list[tuple[str, str, dict]] = []
    for member in members:
        manifest_path = REPO_DIR / member / "Cargo.toml"
        if not manifest_path.is_file():
            continue
        try:
            manifest = tomllib.loads(manifest_path.read_text(encoding="utf-8"))
        except Exception:
            continue
        pkg_name = str(manifest.get("package", {}).get("name") or Path(member).name)
        discovered_names.add(pkg_name)
        parsed_manifests.append((pkg_name, member, manifest))

    for pkg_name, member, _manifest in parsed_manifests:
        layer, browser_free, desc = CRATE_DESCRIPTIONS.get(
            pkg_name,
            ("crate", False, f"ExoNovel Rust workspace crate at {member}"),
        )
        crates.append((pkg_name, member, layer, browser_free, desc))

    for pkg_name, _member, manifest in parsed_manifests:
        raw_deps = manifest.get("dependencies", {})
        if isinstance(raw_deps, dict):
            for dep_name in raw_deps.keys():
                if dep_name in discovered_names and dep_name != pkg_name:
                    deps.append((pkg_name, dep_name))

    if (REPO_DIR / "sync-console").is_dir():
        layer, browser_free, desc = CRATE_DESCRIPTIONS["sync-console"]
        crates.append(("sync-console", "sync-console", layer, browser_free, desc))

    return crates, deps


def _apply_upstream_schema_extensions(conn: lb.Connection) -> None:
    """Safely apply any new CREATE NODE/REL TABLE statements synced from upstream."""
    ext_file = MEM_ROOT / "runtime" / "upstream_schema.json"
    if not ext_file.is_file():
        return
    try:
        data = json.loads(ext_file.read_text(encoding="utf-8"))
    except Exception:
        return
    for stmt in data.get("extra_ddl", []):
        if not isinstance(stmt, str):
            continue
        cleaned = stmt.strip()
        upper = cleaned.upper()
        if (
            upper.startswith("CREATE NODE TABLE IF NOT EXISTS ")
            or upper.startswith("CREATE REL TABLE IF NOT EXISTS ")
        ):
            try:
                conn.execute(cleaned)
            except Exception:
                pass


def ensure_schema(conn: lb.Connection) -> None:
    conn.execute(
        """
        CREATE NODE TABLE IF NOT EXISTS Crate(
            name STRING,
            path STRING,
            layer STRING,
            browser_free BOOLEAN,
            responsibility STRING,
            PRIMARY KEY(name)
        )
        """
    )
    conn.execute(
        """
        CREATE NODE TABLE IF NOT EXISTS Doc(
            path STRING,
            kind STRING,
            title STRING,
            status STRING,
            content STRING,
            PRIMARY KEY(path)
        )
        """
    )
    conn.execute(
        """
        CREATE NODE TABLE IF NOT EXISTS UpstreamPkg(
            path STRING,
            summary STRING,
            PRIMARY KEY(path)
        )
        """
    )
    conn.execute(
        """
        CREATE NODE TABLE IF NOT EXISTS Lesson(
            id STRING,
            category STRING,
            summary STRING,
            status STRING,
            created_at STRING,
            PRIMARY KEY(id)
        )
        """
    )
    conn.execute("CREATE REL TABLE IF NOT EXISTS DEPENDS_ON(FROM Crate TO Crate)")
    conn.execute("CREATE REL TABLE IF NOT EXISTS MAPS_FROM(FROM Crate TO UpstreamPkg)")
    conn.execute("CREATE REL TABLE IF NOT EXISTS GOVERNS(FROM Doc TO Crate)")
    conn.execute("CREATE REL TABLE IF NOT EXISTS REFERENCES_DOC(FROM Doc TO Doc)")
    _apply_upstream_schema_extensions(conn)
    conn.execute("INSTALL fts;")
    conn.execute("LOAD fts;")
    try:
        conn.execute("CALL CREATE_FTS_INDEX('Doc', 'doc_fts', ['title', 'content']);")
    except Exception:
        pass


def collect_docs() -> list[tuple[str, str, str, str]]:
    docs: list[tuple[str, str, str, str]] = []
    candidates: list[tuple[str, str, Path]] = []
    fixed_specs = [
        ("AGENTS.md", "governance"),
        ("workspace.md", "governance"),
        ("README.md", "readme"),
        ("sync-console/README.md", "readme"),
        ("docs/session.md", "session"),
        ("docs/memory-upstream.json", "manifest"),
        ("docs/memory-lessons.json", "lessons"),
    ]
    for root in (APPLET_ROOT, REPO_DIR):
        if not root.exists():
            continue
        for rel, kind in fixed_specs:
            p = root / rel
            if p.is_file():
                candidates.append((rel, kind, p))

        for sub_rel, kind in (
            ("docs/adr", "adr"),
            ("docs/architecture", "architecture"),
            ("docs/guides", "guide"),
            ("docs/testing", "testing"),
            (".agents/skills", "skill"),
        ):
            sub_dir = root / sub_rel
            if not sub_dir.is_dir():
                continue
            for p in sorted(sub_dir.rglob("*.md")):
                if p.is_file():
                    candidates.append((p.relative_to(root).as_posix(), kind, p))

    seen: set[str] = set()
    for rel, kind, path in candidates:
        if rel in seen:
            continue
        seen.add(rel)
        text = path.read_text(encoding="utf-8", errors="replace")[:32000]
        title = path.name
        for line in text.splitlines():
            stripped = line.strip()
            if stripped.startswith("#"):
                title = stripped.lstrip("# ").strip() or title
                break
        docs.append((rel, kind, title, text))
    return docs


def sync_connection(conn: lb.Connection) -> dict[str, int]:
    ensure_schema(conn)
    crates, crate_deps = discover_crates()
    try:
        conn.execute("MATCH (c:Crate {name: 'exonovel-sync-console'}) DETACH DELETE c")
    except Exception:
        pass

    for name, rel_path, layer, browser_free, responsibility in crates:
        conn.execute(
            """
            MERGE (c:Crate {name: $name})
            SET c.path = $path, c.layer = $layer, c.browser_free = $bf, c.responsibility = $resp
            """,
            {
                "name": name,
                "path": rel_path,
                "layer": layer,
                "bf": browser_free,
                "resp": responsibility,
            },
        )

    for src, dst in crate_deps:
        conn.execute(
            "MATCH (a:Crate {name: $s}), (b:Crate {name: $d}) MERGE (a)-[:DEPENDS_ON]->(b)",
            {"s": src, "d": dst},
        )

    crate_names = {c[0] for c in crates}
    for crate_name, up_path, summary in UPSTREAM_TOOLING_MAPPINGS:
        if crate_name not in crate_names:
            continue
        conn.execute(
            "MERGE (u:UpstreamPkg {path: $p}) SET u.summary = $s",
            {"p": up_path, "s": summary},
        )
        conn.execute(
            "MATCH (c:Crate {name: $c}), (u:UpstreamPkg {path: $p}) MERGE (c)-[:MAPS_FROM]->(u)",
            {"c": crate_name, "p": up_path},
        )

    lessons = load_persistent_lessons()
    for lesson_id, category, summary, status, created_at in lessons:
        conn.execute(
            """
            MERGE (l:Lesson {id: $id})
            SET l.category = $cat, l.summary = $sum, l.status = $st, l.created_at = $dt
            """,
            {
                "id": lesson_id,
                "cat": category,
                "sum": summary,
                "st": status,
                "dt": created_at,
            },
        )

    try:
        conn.execute("CALL DROP_FTS_INDEX('Doc', 'doc_fts');")
    except Exception:
        pass

    docs = collect_docs()
    doc_paths = [d[0] for d in docs]
    doc_stems = {Path(p).stem: p for p in doc_paths if re.match(r"^\d{3}-", Path(p).stem)}

    for rel_path, kind, title, content in docs:
        conn.execute(
            """
            MERGE (d:Doc {path: $path})
            SET d.kind = $kind, d.title = $title, d.status = 'active', d.content = $content
            """,
            {"path": rel_path, "kind": kind, "title": title, "content": content},
        )
        lowered = content.lower()
        for crate_name, crate_path, _, _, _ in crates:
            if crate_name in lowered or crate_path.lower() in lowered:
                conn.execute(
                    "MATCH (d:Doc {path: $d}), (c:Crate {name: $c}) MERGE (d)-[:GOVERNS]->(c)",
                    {"d": rel_path, "c": crate_name},
                )
        for stem, target_path in doc_stems.items():
            if target_path != rel_path and stem in content:
                conn.execute(
                    "MATCH (a:Doc {path: $a}), (b:Doc {path: $b}) MERGE (a)-[:REFERENCES_DOC]->(b)",
                    {"a": rel_path, "b": target_path},
                )

    try:
        conn.execute("CALL CREATE_FTS_INDEX('Doc', 'doc_fts', ['title', 'content']);")
    except Exception:
        pass

    return {
        "crates": len(crates),
        "lessons": len(lessons),
        "docs": len(docs),
    }


sync_into_connection = sync_connection


def main() -> None:
    try:
        req = urllib.request.Request("http://127.0.0.1:3177/sync", method="POST", data=b"{}")
        with urllib.request.urlopen(req, timeout=5) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
            if payload.get("ok"):
                print(json.dumps({"delegated": True, **payload}))
                return
    except (urllib.error.URLError, TimeoutError, ValueError):
        pass

    DEFAULT_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    db = lb.Database(str(DEFAULT_DB_PATH))
    conn = lb.Connection(db)
    counts = sync_connection(conn)
    print(json.dumps({"delegated": False, "db_path": str(DEFAULT_DB_PATH), **counts}))


if __name__ == "__main__":
    main()
