#!/usr/bin/env python3
"""Pre-finish gate: confirm a recent attributed DBOS session-record entry exists."""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Verify that the active account recorded a DBOS session_events entry recently."
    )
    parser.add_argument(
        "--author",
        default=os.environ.get("EXONOVEL_SESSION_AUTHOR", "").strip(),
        help="Active author account email (defaults to EXONOVEL_SESSION_AUTHOR).",
    )
    parser.add_argument(
        "--minutes",
        type=int,
        default=30,
        help="Lookback window in minutes (default: 30).",
    )
    args = parser.parse_args()

    author = args.author.strip().lower()
    if not author:
        print(
            "FAIL: --author or EXONOVEL_SESSION_AUTHOR is required for the session-record gate.",
            file=sys.stderr,
        )
        return 1

    safe_author = author.replace("'", "''")
    minutes = max(1, min(1440, args.minutes))
    sql = (
        "SELECT count(*)::int AS cnt, max(created_at) AS latest_at "
        "FROM sync_console.session_events_view "
        f"WHERE lower(author_email) = '{safe_author}' "
        f"AND created_at >= NOW() - INTERVAL '{minutes} minutes'"
    )

    mem_py = Path(__file__).resolve().parent / "mem.py"
    proc = subprocess.run(
        [sys.executable, str(mem_py), "session-sql", sql],
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        print(
            f"FAIL: Could not query DBOS session_events_view: {proc.stderr.strip() or proc.stdout.strip()}",
            file=sys.stderr,
        )
        return 1

    try:
        payload = json.loads(proc.stdout)
        rows = payload.get("rows") or []
        cnt = int(rows[0].get("cnt") or 0) if rows else 0
        latest = rows[0].get("latest_at") if rows else None
    except Exception as exc:
        print(f"FAIL: Unexpected session-sql output ({exc})", file=sys.stderr)
        return 1

    if cnt < 1:
        print(
            f"FAIL: No DBOS session-record entry found for {author} in the last {minutes} minute(s). "
            "Run `python3 scripts/memory/mem.py session-record ... --author "
            f"{author}` before finishing.",
            file=sys.stderr,
        )
        return 1

    print(f"OK: {cnt} DBOS session_events entry/entries found for {author} (latest: {latest}).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
