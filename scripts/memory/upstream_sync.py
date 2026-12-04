#!/usr/bin/env python3
"""Refresh vendored selective memory & OpenCode fallback baseline from adamosophy/Excalidraw-rs."""

from __future__ import annotations

import argparse
import datetime
import json
import sys
from pathlib import Path

APPLET_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(APPLET_ROOT / "scripts" / "memory"))

import upstream_parser as up  # noqa: E402

MANIFEST_PATH = APPLET_ROOT / "docs" / "memory-upstream.json"
VENDORED_DIR = APPLET_ROOT / "scripts" / "memory" / "upstream"


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Sync selective memory & OpenCode baseline files from adamosophy/Excalidraw-rs"
    )
    parser.add_argument("--check", action="store_true", help="Exit 0 without writing files")
    args = parser.parse_args()

    commit_meta = up.fetch_upstream_commit_meta(timeout=15.0)
    if not commit_meta or not commit_meta.get("commit_sha"):
        raise RuntimeError("Unable to query latest scripts/factory commit from adamosophy/Excalidraw-rs")

    fetched: dict[str, bytes] = {}
    blob_shas: dict[str, str] = {}
    for rel in up.WATCHED_FILES:
        raw = up.fetch_upstream_raw(rel, timeout=15.0)
        fetched[rel] = raw
        blob_shas[rel] = up.git_blob_sha(raw)

    rehydrate_txt = fetched["scripts/factory/rehydrate.sh"].decode("utf-8", errors="replace")
    mcp_txt = fetched["scripts/factory/ladybug_memory_mcp.py"].decode("utf-8", errors="replace")
    sync_txt = fetched["scripts/factory/sync_ladybug_memory.py"].decode("utf-8", errors="replace")
    dec_txt = fetched["scripts/factory/decision_mcp.py"].decode("utf-8", errors="replace")
    oc_txt = fetched["scripts/factory/opencode.jsonc"].decode("utf-8", errors="replace")
    archon_yaml_txt = fetched["scripts/factory/archon-config.yaml"].decode("utf-8", errors="replace")

    ok_mcp, msg_mcp = up.validate_ladybug_server_script(mcp_txt)
    if not ok_mcp:
        raise RuntimeError(f"Upstream ladybug_memory_mcp.py validation failed: {msg_mcp}")

    ok_sync, msg_sync = up.validate_sync_script_interface(sync_txt)
    if not ok_sync:
        raise RuntimeError(f"Upstream sync_ladybug_memory.py validation failed: {msg_sync}")

    ok_dec, msg_dec = up.validate_decision_server_script(dec_txt)
    if not ok_dec:
        raise RuntimeError(f"Upstream decision_mcp.py validation failed: {msg_dec}")

    ok_oc, msg_oc = up.validate_opencode_config(oc_txt)
    if not ok_oc:
        raise RuntimeError(f"Upstream opencode.jsonc validation failed: {msg_oc}")

    ok_tiers, msg_tiers = up.validate_archon_model_tiers(archon_yaml_txt)
    if not ok_tiers:
        raise RuntimeError(f"Upstream archon-config.yaml validation failed: {msg_tiers}")

    tooling_specs = up.parse_memory_specs_from_rehydrate(rehydrate_txt)
    model_tiers = up.parse_model_tiers_from_archon_yaml(archon_yaml_txt)
    extra_ddl = up.extract_extra_ddl_from_sync_py(sync_txt)

    old_manifest = up.load_manifest(MANIFEST_PATH)
    new_manifest = {
        "upstream": {
            "repo": up.UPSTREAM_REPO,
            "branch": up.UPSTREAM_BRANCH,
            "commit_sha": commit_meta["commit_sha"],
            "commit_date": commit_meta["commit_date"],
            "commit_message": commit_meta["commit_message"],
            "synced_at": datetime.datetime.now(datetime.timezone.utc)
            .isoformat()
            .replace("+00:00", "Z"),
        },
        "scope": {
            "included_paths": list(up.WATCHED_FILES),
            "excluded_components": [
                "archon runtime/web",
                "factory/",
                "excalidraw-upstream",
                "excalidraw crates",
            ],
        },
        "watched_blob_shas": blob_shas,
        "tooling": tooling_specs,
        "model_tiers": model_tiers,
        "extra_schema_ddl": extra_ddl,
    }

    old_compare = {k: v for k, v in old_manifest.items() if k != "upstream"}
    new_compare = {k: v for k, v in new_manifest.items() if k != "upstream"}
    changed = (
        old_compare != new_compare
        or old_manifest.get("upstream", {}).get("commit_sha") != commit_meta["commit_sha"]
    )

    if args.check:
        print(json.dumps({"changed": changed, "manifest": new_manifest}, indent=2))
        return 0

    if (
        not changed
        and (VENDORED_DIR / "archon-config.yaml").is_file()
        and (VENDORED_DIR / "decision_mcp.py").is_file()
    ):
        print(json.dumps({"changed": False, "commit_sha": commit_meta["commit_sha"]}))
        return 0

    VENDORED_DIR.mkdir(parents=True, exist_ok=True)
    (VENDORED_DIR / "ladybug_memory_mcp.py").write_bytes(
        fetched["scripts/factory/ladybug_memory_mcp.py"]
    )
    (VENDORED_DIR / "sync_ladybug_memory.py").write_bytes(
        fetched["scripts/factory/sync_ladybug_memory.py"]
    )
    (VENDORED_DIR / "decision_mcp.py").write_bytes(
        fetched["scripts/factory/decision_mcp.py"]
    )
    (VENDORED_DIR / "opencode.jsonc").write_bytes(
        fetched["scripts/factory/opencode.jsonc"]
    )
    (VENDORED_DIR / "archon-config.yaml").write_bytes(
        fetched["scripts/factory/archon-config.yaml"]
    )
    MANIFEST_PATH.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.write_text(json.dumps(new_manifest, indent=2) + "\n", encoding="utf-8")

    print(
        json.dumps(
            {
                "changed": True,
                "commit_sha": commit_meta["commit_sha"],
                "tooling": tooling_specs,
                "extra_schema_ddl_count": len(extra_ddl),
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
