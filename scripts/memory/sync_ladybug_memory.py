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
}

UPSTREAM_TOOLING_MAPPINGS: list[tuple[str, str, str]] = []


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
            ("crate", False, f"Rust workspace crate at {member}"),
        )
        crates.append((pkg_name, member, layer, browser_free, desc))

    for pkg_name, _member, manifest in parsed_manifests:
        raw_deps = manifest.get("dependencies", {})
        if isinstance(raw_deps, dict):
            for dep_name in raw_deps.keys():
                if dep_name in discovered_names and dep_name != pkg_name:
                    deps.append((pkg_name, dep_name))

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
            ("docs/diagrams", "diagrams"),
            ("docs/guides", "guide"),
            ("docs/ops", "ops"),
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
        text = path.read_text(encoding="utf-8", errors="replace")
        title = path.name
        for line in text.splitlines():
            stripped = line.strip()
            if stripped.startswith("#"):
                title = stripped.lstrip("# ").strip() or title
                break
        docs.append((rel, kind, title, text))
    return docs


def _load_doc_status_overrides() -> dict[str, dict[str, str]]:
    merged: dict[str, dict[str, str]] = {}
    for root in (APPLET_ROOT, REPO_DIR):
        p = root / "docs" / "doc-status.json"
        if not p.is_file():
            continue
        try:
            raw = json.loads(p.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if not isinstance(raw, dict):
            continue
        for k, v in raw.items():
            if isinstance(k, str) and isinstance(v, dict):
                status_val = str(v.get("status", "")).strip().lower()
                date_val = str(v.get("statusChangedAt", "")).strip()
                if status_val or date_val:
                    merged[k] = {
                        "status": status_val or "active",
                        "statusChangedAt": date_val,
                    }
    return merged


def _strip_yaml_quotes(val: str) -> str:
    val = val.strip()
    if len(val) >= 2 and ((val[0] == '"' and val[-1] == '"') or (val[0] == "'" and val[-1] == "'")):
        return val[1:-1].strip()
    return val


def _parse_frontmatter(text: str) -> dict[str, str]:
    lines = text.splitlines()
    if not lines:
        return {}
    if lines[0].strip() == "---":
        meta: dict[str, str] = {}
        for line in lines[1:40]:
            stripped = line.strip()
            if stripped == "---":
                return meta
            if ":" not in stripped:
                continue
            key, raw_val = stripped.split(":", 1)
            k = key.strip().lower()
            v = _strip_yaml_quotes(raw_val)
            if k and v:
                meta[k] = v
        return {}
    meta = {}
    for line in lines[:12]:
        stripped = line.strip()
        m = re.match(r"^(Status|Date|Updated):\s*(.+)$", stripped, flags=re.IGNORECASE)
        if m:
            key = m.group(1).lower()
            val = m.group(2).strip()
            if key == "status":
                val = val.split("(", 1)[0].strip().lower()
            meta[key] = val
    return meta


def extract_doc_status_and_date(
    path: Path,
    rel: str,
    text: str | None = None,
    overrides: dict[str, dict[str, str]] | None = None,
) -> tuple[str, str]:
    if text is None:
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            text = ""
    fm = _parse_frontmatter(text)
    ov_map = overrides if overrides is not None else _load_doc_status_overrides()
    ov = ov_map.get(rel, {})
    raw_status = fm.get("status") or ov.get("status") or "active"
    status = raw_status.strip().lower() or "active"
    raw_date = ""
    for candidate in (
        fm.get("updated"),
        fm.get("status_changed"),
        fm.get("statuschangedat"),
        ov.get("statusChangedAt"),
        fm.get("date"),
    ):
        cand = (candidate or "").strip()
        if cand and cand.upper() != "YYYY-MM-DD":
            raw_date = cand
            break
    if not raw_date:
        try:
            raw_date = datetime.date.fromtimestamp(path.stat().st_mtime).isoformat()
        except OSError:
            raw_date = datetime.date.today().isoformat()
    return status, raw_date


def resolve_doc_path_on_disk(rel: str) -> Path | None:
    for root in (APPLET_ROOT, REPO_DIR):
        p = root / rel
        if p.is_file():
            return p
    return None


def enrich_doc_rows(docs: list[dict]) -> list[dict]:
    overrides = _load_doc_status_overrides()
    for doc in docs:
        rel = str(doc.get("path", ""))
        disk_path = resolve_doc_path_on_disk(rel)
        if disk_path is not None:
            status, changed_at = extract_doc_status_and_date(disk_path, rel, overrides=overrides)
            doc["status"] = status
            doc["statusChangedAt"] = changed_at
        elif not doc.get("statusChangedAt"):
            ov = overrides.get(rel, {})
            if ov.get("status"):
                doc["status"] = ov["status"]
            doc["statusChangedAt"] = ov.get("statusChangedAt") or None
    return docs


def sync_connection(conn: lb.Connection) -> dict[str, int]:
    ensure_schema(conn)
    crates, crate_deps = discover_crates()
    try:
        conn.execute(
            "MATCH (c:Crate) WHERE c.name = 'sync-console' DETACH DELETE c"
        )
        conn.execute(
            "MATCH (u:UpstreamPkg) WHERE NOT (:Crate)-[:MAPS_FROM]->(u) DETACH DELETE u"
        )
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
    overrides = _load_doc_status_overrides()
    doc_paths = [d[0] for d in docs]
    doc_stems = {Path(p).stem: p for p in doc_paths if re.match(r"^\d{3}-", Path(p).stem)}

    for rel_path, kind, title, content in docs:
        disk_path = resolve_doc_path_on_disk(rel_path)
        doc_status, _ = (
            extract_doc_status_and_date(disk_path, rel_path, text=content, overrides=overrides)
            if disk_path is not None
            else ("active", "")
        )
        conn.execute(
            """
            MERGE (d:Doc {path: $path})
            SET d.kind = $kind, d.title = $title, d.status = $status, d.content = $content
            """,
            {
                "path": rel_path,
                "kind": kind,
                "title": title,
                "status": doc_status,
                "content": content,
            },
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
