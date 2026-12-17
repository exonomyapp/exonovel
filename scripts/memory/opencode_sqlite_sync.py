#!/usr/bin/env python3
"""Deterministic SQLite outbox triggers and append-only Neon sync for OpenCode v2.5.1 transcripts."""

from __future__ import annotations

import argparse
import fcntl
import json
import os
import sqlite3
import sys
import urllib.error
import urllib.request
from pathlib import Path

DEFAULT_OPENCODE_DB = Path(
    os.environ.get("OPENCODE_DB_PATH")
    or (Path(os.environ.get("XDG_DATA_HOME", "/root/.local/share")) / "opencode" / "opencode.db")
)
MEM_ROOT = Path(os.environ.get("EXONOVEL_MEMORY_ROOT", "/root/.exonovel-memory"))
DBOS_BRIDGE_FILE = MEM_ROOT / "runtime" / "dbos-bridge.json"
LOCK_FILE = Path("/tmp/exonovel-opencode-sqlite-sync.lock")
MAX_OUTBOX_BATCH = 50
MAX_JSON_PAYLOAD_BYTES = 512 * 1024


def _table_exists(con: sqlite3.Connection, table_name: str) -> bool:
    row = con.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?",
        (table_name,),
    ).fetchone()
    return row is not None


def _ensure_schema_and_triggers(con: sqlite3.Connection) -> dict:
    has_session = _table_exists(con, "session_v2")
    has_message = _table_exists(con, "session_message")
    has_part = _table_exists(con, "session_part")

    if not (has_session or has_message or has_part):
        return {
            "tablesReady": False,
            "triggersInstalled": 0,
            "backfilled": 0,
        }

    already_had_outbox = _table_exists(con, "_exonovel_sync_outbox")

    con.execute(
        """
        CREATE TABLE IF NOT EXISTS _exonovel_sync_outbox (
          row_kind TEXT NOT NULL,
          row_id TEXT NOT NULL,
          session_id TEXT NOT NULL,
          queued_at INTEGER NOT NULL,
          PRIMARY KEY (row_kind, row_id)
        )
        """
    )
    con.execute(
        """
        CREATE INDEX IF NOT EXISTS _exonovel_sync_outbox_queued_idx
          ON _exonovel_sync_outbox (queued_at ASC)
        """
    )

    installed = 0
    backfilled = 0

    if has_session:
        con.execute(
            """
            CREATE TRIGGER IF NOT EXISTS _exonovel_trg_opencode_session_ins
            AFTER INSERT ON session_v2
            BEGIN
              INSERT INTO _exonovel_sync_outbox (row_kind, row_id, session_id, queued_at)
              VALUES ('session', NEW.id, NEW.id, COALESCE(NEW.time_updated, NEW.time_created, 0))
              ON CONFLICT (row_kind, row_id) DO UPDATE SET
                session_id = excluded.session_id,
                queued_at = excluded.queued_at;
            END
            """
        )
        con.execute(
            """
            CREATE TRIGGER IF NOT EXISTS _exonovel_trg_opencode_session_upd
            AFTER UPDATE ON session_v2
            BEGIN
              INSERT INTO _exonovel_sync_outbox (row_kind, row_id, session_id, queued_at)
              VALUES ('session', NEW.id, NEW.id, COALESCE(NEW.time_updated, NEW.time_created, 0))
              ON CONFLICT (row_kind, row_id) DO UPDATE SET
                session_id = excluded.session_id,
                queued_at = excluded.queued_at;
            END
            """
        )
        installed += 2

    if has_message:
        con.execute(
            """
            CREATE TRIGGER IF NOT EXISTS _exonovel_trg_opencode_msg_ins
            AFTER INSERT ON session_message
            BEGIN
              INSERT INTO _exonovel_sync_outbox (row_kind, row_id, session_id, queued_at)
              VALUES ('message', NEW.id, NEW.session_id, COALESCE(NEW.time_updated, NEW.time_created, 0))
              ON CONFLICT (row_kind, row_id) DO UPDATE SET
                session_id = excluded.session_id,
                queued_at = excluded.queued_at;
            END
            """
        )
        con.execute(
            """
            CREATE TRIGGER IF NOT EXISTS _exonovel_trg_opencode_msg_upd
            AFTER UPDATE ON session_message
            BEGIN
              INSERT INTO _exonovel_sync_outbox (row_kind, row_id, session_id, queued_at)
              VALUES ('message', NEW.id, NEW.session_id, COALESCE(NEW.time_updated, NEW.time_created, 0))
              ON CONFLICT (row_kind, row_id) DO UPDATE SET
                session_id = excluded.session_id,
                queued_at = excluded.queued_at;
            END
            """
        )
        installed += 2

    if has_part:
        con.execute(
            """
            CREATE TRIGGER IF NOT EXISTS _exonovel_trg_opencode_part_ins
            AFTER INSERT ON session_part
            BEGIN
              INSERT INTO _exonovel_sync_outbox (row_kind, row_id, session_id, queued_at)
              VALUES ('part', NEW.message_id || '::' || NEW.ordinal, NEW.session_id, COALESCE(NEW.time_updated, NEW.time_created, 0))
              ON CONFLICT (row_kind, row_id) DO UPDATE SET
                session_id = excluded.session_id,
                queued_at = excluded.queued_at;
            END
            """
        )
        con.execute(
            """
            CREATE TRIGGER IF NOT EXISTS _exonovel_trg_opencode_part_upd
            AFTER UPDATE ON session_part
            BEGIN
              INSERT INTO _exonovel_sync_outbox (row_kind, row_id, session_id, queued_at)
              VALUES ('part', NEW.message_id || '::' || NEW.ordinal, NEW.session_id, COALESCE(NEW.time_updated, NEW.time_created, 0))
              ON CONFLICT (row_kind, row_id) DO UPDATE SET
                session_id = excluded.session_id,
                queued_at = excluded.queued_at;
            END
            """
        )
        installed += 2

    if not already_had_outbox:
        if has_session:
            cur = con.execute(
                """
                INSERT OR IGNORE INTO _exonovel_sync_outbox (row_kind, row_id, session_id, queued_at)
                SELECT 'session', id, id, COALESCE(time_updated, time_created, 0)
                FROM session_v2
                """
            )
            backfilled += max(0, cur.rowcount or 0)
        if has_message:
            cur = con.execute(
                """
                INSERT OR IGNORE INTO _exonovel_sync_outbox (row_kind, row_id, session_id, queued_at)
                SELECT 'message', id, session_id, COALESCE(time_updated, time_created, 0)
                FROM session_message
                """
            )
            backfilled += max(0, cur.rowcount or 0)
        if has_part:
            cur = con.execute(
                """
                INSERT OR IGNORE INTO _exonovel_sync_outbox (row_kind, row_id, session_id, queued_at)
                SELECT 'part', message_id || '::' || ordinal, session_id, COALESCE(time_updated, time_created, 0)
                FROM session_part
                """
            )
            backfilled += max(0, cur.rowcount or 0)

    con.commit()
    return {
        "tablesReady": True,
        "triggersInstalled": installed,
        "backfilled": backfilled,
    }


def _load_bridge_cfg(bridge_file: Path | None = None) -> tuple[str, str] | None:
    cfg_path = bridge_file or DBOS_BRIDGE_FILE
    if not cfg_path.is_file():
        return None
    try:
        cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
        base_url = str(cfg.get("url") or "").rstrip("/")
        if not base_url:
            host = str(cfg.get("host") or "127.0.0.1")
            port = int(cfg.get("port") or 3000)
            base_url = f"http://{host}:{port}"
        token = str(cfg.get("token") or "").strip()
        if not base_url or not token:
            return None
        return base_url, token
    except Exception:
        return None


def _bridge_http(
    base_url: str,
    token: str,
    method: str,
    bridge_path: str,
    payload: dict | None = None,
    timeout: float = 15.0,
) -> dict:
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
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8", errors="replace"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        try:
            res = json.loads(body)
            if isinstance(res, dict):
                return res
        except Exception:
            pass
        return {"ok": False, "error": f"HTTP {exc.code}: {body[:300]}"}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def _resolve_author(explicit_author: str, base_url: str, token: str) -> str:
    clean = (explicit_author or os.environ.get("EXONOVEL_SESSION_AUTHOR", "")).strip().lower()
    if clean:
        return clean
    res = _bridge_http(base_url, token, "GET", "/internal/mem-dbos/status", timeout=5.0)
    bridge_author = str(res.get("defaultAuthorEmail") or "").strip().lower()
    return bridge_author or "workspace@sync.local"


def _fetch_session_row(con: sqlite3.Connection, row_id: str) -> dict | None:
    row = con.execute(
        """
        SELECT id, project_id, workspace_id, parent_id, fork_session_id, slug, directory,
               title, version, share_url, summary_additions, summary_deletions, summary_files,
               metadata, cost, tokens_input, tokens_output, tokens_reasoning,
               tokens_cache_read, tokens_cache_write, agent, model, idle_outcome,
               time_created, time_updated, time_busy, time_idle, time_archived
        FROM session_v2
        WHERE id = ?
        """,
        (row_id,),
    ).fetchone()
    if not row:
        return None
    meta = row[13]
    if isinstance(meta, str) and len(meta) > 190_000:
        meta = meta[:190_000]
    return {
        "sessionId": row[0],
        "projectId": row[1],
        "workspaceId": row[2],
        "parentId": row[3],
        "forkSessionId": row[4],
        "slug": row[5],
        "directory": row[6],
        "title": row[7],
        "version": row[8],
        "shareUrl": row[9],
        "summaryAdditions": row[10],
        "summaryDeletions": row[11],
        "summaryFiles": row[12],
        "metadata": meta,
        "cost": row[14],
        "tokensInput": row[15],
        "tokensOutput": row[16],
        "tokensReasoning": row[17],
        "tokensCacheRead": row[18],
        "tokensCacheWrite": row[19],
        "agent": row[20],
        "model": row[21],
        "idleOutcome": row[22],
        "timeCreatedMs": row[23],
        "timeUpdatedMs": row[24],
        "timeBusyMs": row[25],
        "timeIdleMs": row[26],
        "timeArchivedMs": row[27],
    }


def _fetch_message_row(con: sqlite3.Connection, row_id: str) -> dict | None:
    row = con.execute(
        """
        SELECT id, session_id, type, seq, time_created, time_updated, data
        FROM session_message
        WHERE id = ?
        """,
        (row_id,),
    ).fetchone()
    if not row:
        return None
    data = row[6] if isinstance(row[6], str) else json.dumps(row[6] or {})
    if len(data) > 450_000:
        data = data[:450_000]
    return {
        "messageId": row[0],
        "sessionId": row[1],
        "msgType": row[2],
        "seq": row[3],
        "timeCreatedMs": row[4],
        "timeUpdatedMs": row[5],
        "data": data,
    }


def _fetch_part_row(con: sqlite3.Connection, row_id: str) -> dict | None:
    msg_id, sep, ord_str = row_id.rpartition("::")
    if not sep:
        return None
    try:
        ordinal = int(ord_str)
    except ValueError:
        return None
    row = con.execute(
        """
        SELECT message_id, session_id, ordinal, type, call_id, time_created, time_updated, data
        FROM session_part
        WHERE message_id = ? AND ordinal = ?
        """,
        (msg_id, ordinal),
    ).fetchone()
    if not row:
        return None
    data = row[7] if isinstance(row[7], str) else json.dumps(row[7] or {})
    if len(data) > 450_000:
        data = data[:450_000]
    return {
        "messageId": row[0],
        "sessionId": row[1],
        "ordinal": row[2],
        "partType": row[3],
        "callId": row[4],
        "timeCreatedMs": row[5],
        "timeUpdatedMs": row[6],
        "data": data,
    }


def ensure_and_flush(
    db_path: Path = DEFAULT_OPENCODE_DB,
    author_email: str = "",
    flush_rows: bool = True,
    bridge_file: Path | None = None,
) -> dict:
    if not db_path.is_file():
        return {
            "ok": True,
            "dbExists": False,
            "tablesReady": False,
            "flushed": 0,
            "pending": 0,
        }

    LOCK_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(LOCK_FILE, "w", encoding="utf-8") as lock_fh:
        fcntl.flock(lock_fh, fcntl.LOCK_EX)
        con = sqlite3.connect(str(db_path), timeout=5.0)
        try:
            con.execute("PRAGMA busy_timeout = 5000")
            setup_res = _ensure_schema_and_triggers(con)
            if not setup_res["tablesReady"]:
                return {
                    "ok": True,
                    "dbExists": True,
                    "tablesReady": False,
                    "flushed": 0,
                    "pending": 0,
                }

            pending_before = int(
                con.execute("SELECT COUNT(*) FROM _exonovel_sync_outbox").fetchone()[0]
            )
            if not flush_rows or pending_before == 0:
                return {
                    "ok": True,
                    "dbExists": True,
                    **setup_res,
                    "pending": pending_before,
                    "flushed": 0,
                }

            bridge = _load_bridge_cfg(bridge_file)
            if not bridge:
                return {
                    "ok": True,
                    "dbExists": True,
                    **setup_res,
                    "bridgeAvailable": False,
                    "pending": pending_before,
                    "flushed": 0,
                }

            base_url, token = bridge
            resolved_author = _resolve_author(author_email, base_url, token)

            total_ack = 0
            total_sessions = 0
            total_messages = 0
            total_parts = 0

            while True:
                queue_rows = con.execute(
                    """
                    SELECT row_kind, row_id
                    FROM _exonovel_sync_outbox
                    ORDER BY queued_at ASC, row_kind DESC, row_id ASC
                    LIMIT ?
                    """,
                    (MAX_OUTBOX_BATCH,),
                ).fetchall()
                if not queue_rows:
                    break

                sessions: list[dict] = []
                messages: list[dict] = []
                parts: list[dict] = []
                ack_keys: list[tuple[str, str]] = []
                orphan_keys: list[tuple[str, str]] = []

                for row_kind, row_id in queue_rows:
                    if row_kind == "session":
                        rec = _fetch_session_row(con, row_id)
                        bucket = sessions
                    elif row_kind == "message":
                        rec = _fetch_message_row(con, row_id)
                        bucket = messages
                    elif row_kind == "part":
                        rec = _fetch_part_row(con, row_id)
                        bucket = parts
                    else:
                        orphan_keys.append((row_kind, row_id))
                        continue

                    if rec is None:
                        orphan_keys.append((row_kind, row_id))
                        continue

                    candidate_payload = {
                        "authorEmail": resolved_author,
                        "sessions": [*sessions, rec] if row_kind == "session" else sessions,
                        "messages": [*messages, rec] if row_kind == "message" else messages,
                        "parts": [*parts, rec] if row_kind == "part" else parts,
                    }
                    encoded_len = len(json.dumps(candidate_payload).encode("utf-8"))
                    if ack_keys and encoded_len > MAX_JSON_PAYLOAD_BYTES:
                        break

                    bucket.append(rec)
                    ack_keys.append((row_kind, row_id))

                if orphan_keys:
                    con.executemany(
                        "DELETE FROM _exonovel_sync_outbox WHERE row_kind = ? AND row_id = ?",
                        orphan_keys,
                    )
                    con.commit()

                if not ack_keys:
                    if orphan_keys:
                        continue
                    break

                res = _bridge_http(
                    base_url,
                    token,
                    "POST",
                    "/internal/mem-dbos/opencode-sync",
                    {
                        "authorEmail": resolved_author,
                        "sessions": sessions,
                        "messages": messages,
                        "parts": parts,
                    },
                    timeout=20.0,
                )
                if not res.get("ok") or res.get("neonAvailable") is False:
                    pending_now = int(
                        con.execute("SELECT COUNT(*) FROM _exonovel_sync_outbox").fetchone()[0]
                    )
                    return {
                        "ok": False,
                        "dbExists": True,
                        **setup_res,
                        "bridgeAvailable": True,
                        "neonAvailable": res.get("neonAvailable"),
                        "error": res.get("error") or "Neon sync declined batch; retained in SQLite outbox.",
                        "pending": pending_now,
                        "flushed": total_ack,
                    }

                con.executemany(
                    "DELETE FROM _exonovel_sync_outbox WHERE row_kind = ? AND row_id = ?",
                    ack_keys,
                )
                con.commit()
                total_ack += len(ack_keys)
                total_sessions += int(res.get("sessionsUpserted") or 0)
                total_messages += int(res.get("messagesUpserted") or 0)
                total_parts += int(res.get("partsUpserted") or 0)

            pending_after = int(
                con.execute("SELECT COUNT(*) FROM _exonovel_sync_outbox").fetchone()[0]
            )
            return {
                "ok": True,
                "dbExists": True,
                **setup_res,
                "bridgeAvailable": True,
                "neonAvailable": True,
                "authorEmail": resolved_author,
                "flushed": total_ack,
                "sessionsUpserted": total_sessions,
                "messagesUpserted": total_messages,
                "partsUpserted": total_parts,
                "pending": pending_after,
            }
        finally:
            con.close()


def inspect_status(db_path: Path = DEFAULT_OPENCODE_DB) -> dict:
    if not db_path.is_file():
        return {"ok": True, "dbExists": False, "tablesReady": False, "pending": 0, "triggers": []}
    con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=3.0)
    try:
        triggers = [
            r[0]
            for r in con.execute(
                "SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE '_exonovel_trg_%' ORDER BY name"
            ).fetchall()
        ]
        has_outbox = _table_exists(con, "_exonovel_sync_outbox")
        pending = (
            int(con.execute("SELECT COUNT(*) FROM _exonovel_sync_outbox").fetchone()[0])
            if has_outbox
            else 0
        )
        sessions = (
            int(con.execute("SELECT COUNT(*) FROM session_v2").fetchone()[0])
            if _table_exists(con, "session_v2")
            else 0
        )
        messages = (
            int(con.execute("SELECT COUNT(*) FROM session_message").fetchone()[0])
            if _table_exists(con, "session_message")
            else 0
        )
        parts = (
            int(con.execute("SELECT COUNT(*) FROM session_part").fetchone()[0])
            if _table_exists(con, "session_part")
            else 0
        )
        return {
            "ok": True,
            "dbExists": True,
            "tablesReady": _table_exists(con, "session_v2"),
            "hasOutbox": has_outbox,
            "pending": pending,
            "triggers": triggers,
            "sqliteCounts": {
                "sessions": sessions,
                "messages": messages,
                "parts": parts,
            },
        }
    finally:
        con.close()


def main() -> int:
    parser = argparse.ArgumentParser(description="OpenCode v2 SQLite outbox sync pipeline")
    sub = parser.add_subparsers(dest="cmd", required=True)
    for cmd_name in ("install-triggers", "flush", "ensure-and-flush", "status"):
        p = sub.add_parser(cmd_name)
        p.add_argument("--db", default=str(DEFAULT_OPENCODE_DB))
        if cmd_name != "status":
            p.add_argument("--quiet", action="store_true")
        if cmd_name in ("flush", "ensure-and-flush"):
            p.add_argument("--author", default="")

    args = parser.parse_args()
    db_path = Path(args.db)

    if args.cmd == "status":
        print(json.dumps(inspect_status(db_path), indent=2))
        return 0

    flush_rows = args.cmd in ("flush", "ensure-and-flush")
    author = getattr(args, "author", "")
    res = ensure_and_flush(db_path=db_path, author_email=author, flush_rows=flush_rows)
    if not getattr(args, "quiet", False):
        print(json.dumps(res, indent=2))
    return 0 if res.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
