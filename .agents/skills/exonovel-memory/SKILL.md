---
name: exonovel-memory
description: Use at the start of any coding, debugging, refactoring, or architecture task in ExoNovel to verify and query the dual memory engines (codebase-memory-mcp code graph + LadybugDB ADR/crate/lesson operational memory) and OpenCode Free models before scanning raw files.
compatibility: Requires python3 and /app/applet/scripts/memory/mem.py
---

# ExoNovel Dual Memory & OpenCode Workflow

Query **codebase-memory-mcp** (code AST/call graph) and **LadybugDB** (crates, ADRs, guides, and lessons) before opening or grepping across multiple raw files, and optionally delegate focused tasks to live-verified **OpenCode** Free models (`opencode-run`).

## Automatic Freshness & Change Detection

Every `mem.py` command automatically checks (`bootstrap_memory.py --if-changed`) whether upstream `adamosophy/Excalidraw-rs` `scripts/factory` (via `If-None-Match` ETag) or local ExoNovel source/docs/memory scripts have changed:
- If unchanged -> exits immediately with zero redundant work (cleaning up any stale active flags).
- If changed -> starts `:3177` (`docs-graph`), refreshes `L/M/S/D` tiers, rebuilds `codebase-memory-mcp` source symbol indexes, configures remote decision classifier routing (`014-010`), and cleans any legacy local classifier caches cleanly.

Manual status / force sync:
```bash
python3 scripts/memory/mem.py status
python3 scripts/memory/mem.py ensure
```

## Query & Delegation Commands

### 1. Codebase Graph (`codebase-memory-mcp`)
- Find structs, functions, or routes by pattern:
  ```bash
  python3 scripts/memory/mem.py code-search '{"name_pattern": ".*Scratchpad.*"}'
  ```
- Inspect callers/callees or code structure via Cypher:
  ```bash
  python3 scripts/memory/mem.py code-query "MATCH (f:Function) WHERE f.name CONTAINS 'switch_account' RETURN f.name, f.file_path LIMIT 15"
  ```

### 2. Operational & Architecture Memory (`LadybugDB` on `:3177`)
- Full-text BM25 search across all ADRs, `AGENTS.md`, `workspace.md`, guides, and skills:
  ```bash
  python3 scripts/memory/mem.py doc-search "tenant rls scratchpad cursor"
  ```
- Inspect crate dependencies and governing docs before editing a crate:
  ```bash
  python3 scripts/memory/mem.py crate-impact exonovel-app
  ```
- Review verified project lessons before making changes:
  ```bash
  python3 scripts/memory/mem.py lessons 25
  ```
- Record a newly discovered, verified engineering pitfall or CI lesson (persists to both `:3177` and Git-tracked `docs/memory-lessons.json`):
  ```bash
  python3 scripts/memory/mem.py record-lesson "<id>" "<category>" "<concise lesson>"
  ```
- List or call any newly synced MCP tools added upstream in `adamosophy/Excalidraw-rs`:
  ```bash
  python3 scripts/memory/mem.py mcp-tools
  python3 scripts/memory/mem.py mcp-call <tool_name> '{"arg": "value"}'
  ```

### 3. Remote System-1 Decision Classifier (`D: SupersonicLabs/Julia-1-ONNX`) & OpenCode Free Models (`v2.4.4+`)
- Slot **`D`** routes strictly to the self-hosted **`SupersonicLabs/Julia-1-ONNX`** (`144.3M` CPU ONNX classifier) served remotely at `${EXOFACTORY_URL}/api/decision/{eval,health,activity}` with `EXOFACTORY_INFERENCE_TOKEN` (`014-010`):
  ```bash
  python3 scripts/memory/mem.py decide "Should CI run?" --state "Changed sync-console/ only" --options Yes No
  ```
- List live-verified zero-cost OpenCode models (`L`, `M`, `S` generative tiers + remote `D` classifier tier, auto-repaired if any upstream slot becomes unavailable):
  ```bash
  python3 scripts/memory/mem.py opencode-models
  ```
- Run a focused task on a verified Free OpenCode model (`--tier L|M|S` or explicit `--model`; `D` is for `mem.py decide`). Automatically executes `--standalone --auto`, propagates `OPENCODE_CONFIG_DIR` (`/root/.config/opencode/AGENTS.md` + `opencode.jsonc` linking `ladybug-memory` and `codebase-memory` + `exonovel-opencode-sync` step-flush plugin), passes `EXONOVEL_SESSION_AUTHOR` when `--author` is supplied, records pre-launch `in_progress` and post-run DBOS checkpoints, lets tasks finish naturally by default (`--timeout 0`), tags `--category` (e.g. `search`, `audit`, `summarize`, `triage`), and flushes SQLite outbox rows immediately on every step completion into shared Neon:
  ```bash
  python3 scripts/memory/mem.py opencode-run --tier S --category audit --author <session-account-email> "Query ladybug-memory and codebase-memory first, then summarize crate dependencies"
  python3 scripts/memory/mem.py opencode-run --tier M --format json --author <session-account-email> -f path/to/file.rs "Audit feature flags"
  ```

### 4. Cross-Account Lesson Persistence
- Lessons recorded via `mem.py record-lesson` or Sync Console Tab 2 (**Memory Tooling**) sync bi-directionally across **Neon PostgreSQL (`sync_console.memory_lessons`)**, **`docs/memory-lessons.json`**, and **LadybugDB (`:3177`)** so all AI Studio accounts sharing the database inherit verified guardrails without waiting for manual Git pushes.

### 5. DBOS Shared Session History, Compaction Recovery & Read-Only SQL (`@dbos-inc/dbos-sdk` via loopback bridge)
When Sync Console (port 3000) is running, CLI sessions recover compacted context and record blow-by-blow chat/decision turns directly against centralized `sync_console.session_events` and `sync_console.session_events_view`:
- Recover blow-by-blow conversation, decisions, and sibling account activity (run at session start and immediately after AI Studio compaction):
  ```bash
  python3 scripts/memory/mem.py session-context --limit 25
  python3 scripts/memory/mem.py session-context --author exonomyapp@gmail.com --limit 20
  ```
- List or full-text search shared session history (including `metadata` JSON fields) across accounts and containers:
  ```bash
  python3 scripts/memory/mem.py session-log --limit 20
  python3 scripts/memory/mem.py session-log --action chat-turn,decision,discussion --limit 20
  python3 scripts/memory/mem.py session-search "blobless"
  ```
- Record a durable chat turn, decision, discussion, failure, troubleshooting rationale, verification check, or engineering milestone with explicit per-account attribution (`--author <session-account-email>` or `EXONOVEL_SESSION_AUTHOR`, strictly required by `mem.py session-record` to prevent fallback mis-attribution):
  ```bash
  python3 scripts/memory/mem.py session-record "<concise title>" "<summary>" \
    --action chat-turn \
    --author <session-account-email> \
    --user-prompt "<user request>" \
    --decisions "<agreed decisions>" \
    --response "<assistant outcome summary>" \
    --open-questions "<remaining open items>" \
    --files path/a path/b
  python3 scripts/memory/mem.py session-record "<failed step>" "<error summary>" \
    --action failed-attempt --status failed --author <session-account-email> \
    --error-output "<stderr>" --files path/a
  python3 scripts/memory/mem.py session-record "<verified check>" "<assertion summary>" \
    --action verification --author <session-account-email> \
    --verification-target "http://127.0.0.1:3000" --files path/a
  ```
- Coordinate concurrent edits across sibling accounts with time-bounded DBOS edit leases (`sync_console.file_leases`):
  ```bash
  python3 scripts/memory/mem.py leases
  python3 scripts/memory/mem.py lease-claim path/a path/b --author <session-account-email> --reason "<task>" --ttl-minutes 120
  python3 scripts/memory/mem.py lease-release path/a path/b --author <session-account-email>
  ```
- Run read-only `SELECT` / `WITH` queries (`BEGIN READ ONLY`, 3s timeout):
  ```bash
  python3 scripts/memory/mem.py session-sql "SELECT author_email, action_type, title, status, created_at FROM sync_console.session_events_view ORDER BY created_at DESC LIMIT 10"
  ```

### 6. Monitored Tool Releases & Auto-Proposed Upgrades
- Check tracked runtime/memory tools (`dbos`, `ladybugdb`, `codebase-memory-mcp`, `opencode`, `pg`, `excalidraw-rs`) and trigger upstream release + news scans:
  ```bash
  python3 scripts/memory/mem.py tool-upgrades
  python3 scripts/memory/mem.py tool-upgrades --scan
  ```

### 7. Mandatory Pre-Finish Gate (`verify_session_logged.py`)
Before completing any task or pushing changes, run the pre-finish check so turns are never left unrecorded in DBOS:
```bash
python3 scripts/memory/verify_session_logged.py --author <session-account-email> --minutes 30
```
If it exits non-zero, record the missing `mem.py session-record` checkpoint (and any lessons via `mem.py record-lesson`) before sending the final reply.

## Boundaries

- All binaries, Python `ladybug-venv`, `.lbug` databases, runtime bridge tokens (`dbos-bridge.json`), and OpenCode config (`/root/.config/opencode`) stay under `/root/.exonovel-memory/` (never inside `/app/applet`), while `docs/memory-lessons.json`, `docs/memory-upstream.json`, and `scripts/memory/` persist in Git.
- Never download ONNX weights, create `decision-venv`, or install Archon/Excalidraw `factory/` runners inside ExoNovel; only `codebase-memory-mcp`, `LadybugDB` (`:3177`), `OpenCode` (Free tier), and `@dbos-inc/dbos-sdk` (loopback bridge) run inside container tooling, while `Julia-1-ONNX` runs remotely on persistent worker infrastructure (`014-010`).


