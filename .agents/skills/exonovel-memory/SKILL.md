---
name: exonovel-memory
description: Use at the start of any coding, debugging, refactoring, or architecture task in ExoNovel to verify and query the dual memory engines (codebase-memory-mcp code graph + LadybugDB ADR/crate/lesson operational memory) and OpenCode Free models before scanning raw files.
compatibility: Requires python3 and /app/applet/scripts/memory/mem.py
---

# ExoNovel Dual Memory & OpenCode Workflow

Query **codebase-memory-mcp** (code AST/call graph) and **LadybugDB** (crates, ADRs, guides, and lessons) before opening or grepping across multiple raw files, and optionally delegate focused tasks to live-verified **OpenCode** Free models (`opencode-run`).

## Automatic Freshness & Change Detection

Every `mem.py` command automatically checks (`bootstrap_memory.py --if-changed`) whether upstream `adamosophy/Excalidraw-rs` `scripts/factory` (via `If-None-Match` ETag) or local ExoNovel source/docs/memory scripts have changed:
- If unchanged -> exits immediately with zero redundant work.
- If changed -> stops any stale `:3177` process, upgrades binaries/configs/scripts cleanly, restarts `:3177`, and reloads indexes before running your query.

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

### 3. OpenCode Free-Model Sub-Delegation (`opencode v2.4.3+`)
- List live-verified zero-cost OpenCode models and synced `L`, `M`, `S`, and `D` tiers (auto-repaired if any upstream slot becomes unavailable):
  ```bash
  python3 scripts/memory/mem.py opencode-models
  ```
- Run a focused delegation prompt strictly against an enabled Free model (using `--tier L|M|S|D` or an explicit `--model`):
  ```bash
  python3 scripts/memory/mem.py opencode-run --tier S "Inspect crate dependencies and summarize"
  ```

## Boundaries

- All binaries, Python virtualenvs, `.lbug` databases, and OpenCode config (`/root/.config/opencode`) stay under `/root/.exonovel-memory/` (never inside `/app/applet`), while `docs/memory-lessons.json`, `docs/memory-upstream.json`, and `scripts/memory/` persist in Git.
- Never install Archon or Excalidraw `factory/` runners inside ExoNovel; only `codebase-memory-mcp`, `LadybugDB`, and `OpenCode` (Free tier) track `adamosophy/Excalidraw-rs`.

