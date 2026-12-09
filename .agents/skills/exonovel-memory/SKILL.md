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
- If changed -> starts `:3177` (`docs-graph`), refreshes `L/M/S/D` tiers, rebuilds `codebase-memory-mcp` source symbol indexes ahead of classifier weights, downloads large Hugging Face weight assets via resumable `4 × 4 MB` concurrent HTTP `Range` batches, and brings `:3178` (`decision-model`) online cleanly.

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
- Full-text BM25 search across all ADRs, `AGENTS.md`, `workspace.md`, guides, skills, and `docs/session.md`:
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

### 3. System-1 Decision Classifier (`D: local/julia-1-onnx` on `:3178`) & OpenCode Free Models (`v2.4.4+`)
- Slot **`D`** maps strictly to **`local/julia-1-onnx`** (`SupersonicLabs/Julia-1-ONNX`, 144.3M CPU ONNX classifier on `127.0.0.1:3178`) for sub-100ms triage, routing, and boolean checks:
  ```bash
  python3 scripts/memory/mem.py decide "Should CI run?" --state "Changed sync-console/ only" --options Yes No
  ```
- List live-verified zero-cost OpenCode models (`L`, `M`, `S` generative tiers + `D: local/julia-1-onnx`, auto-repaired if any upstream slot becomes unavailable):
  ```bash
  python3 scripts/memory/mem.py opencode-models
  ```
- Run a focused generative prompt strictly against a verified Free OpenCode model (`--tier L|M|S` or explicit `--model`; `D` is for `mem.py decide`):
  ```bash
  python3 scripts/memory/mem.py opencode-run --tier S "Inspect crate dependencies and summarize"
  ```

### 4. Cross-Account Lesson Persistence
- Lessons recorded via `mem.py record-lesson` or Sync Console Tab 2 (**Memory Tooling**) sync bi-directionally across **Neon PostgreSQL (`sync_console.memory_lessons`)**, **`docs/memory-lessons.json`**, and **LadybugDB (`:3177`)** so all AI Studio accounts sharing the database inherit verified guardrails without waiting for manual Git pushes.

## Boundaries

- All binaries, Python virtualenvs, `.lbug` databases, `julia-1-onnx` ONNX weights, and OpenCode config (`/root/.config/opencode`) stay under `/root/.exonovel-memory/` (never inside `/app/applet`), while `docs/memory-lessons.json`, `docs/memory-upstream.json`, and `scripts/memory/` persist in Git.
- Never install Archon or Excalidraw `factory/` runners inside ExoNovel; only `codebase-memory-mcp`, `LadybugDB` (`:3177`), `decision-model` (`:3178`), and `OpenCode` (Free tier) track `adamosophy/Excalidraw-rs`.

