# 014. Event-Triggered Dual Agent Memory & OpenCode Tooling

Date: 2026-12-02
Status: Accepted

## Context

ExoNovel spans three Rust workspace crates (`crates/app`, `crates/frontend`, `crates/server`), Fluent locale packs, Neon SQL migrations, architectural decision records (`docs/adr/`), end-user guides (`docs/guides/`), and the isolated **Sync Console** (`sync-console/`). Without persistent structural and documentation indexes inside the workspace container, coding sessions repeatedly scan raw files to reconstruct cross-crate call paths, dependency boundaries, ADR rules, and past defect lessons.

The owner maintains a proven memory + coding-CLI stack inside `https://github.com/adamosophy/Excalidraw-rs` (`main`):
1. **`codebase-memory-mcp`**: A static portable C binary indexing source code into a persistent AST/call/symbol graph queryable via CLI and MCP (`search_graph`, `trace_call_path`, `query_graph`).
2. **`LadybugDB` Operational Memory (`ladybug_memory_mcp.py`)**: An embedded Cypher graph + BM25 full-text search engine tracking workspace crates, architectural docs, ADRs, engineering lessons, and live 4-second workspace changes on `127.0.0.1:3177`.
3. **`OpenCode` (`v2.4.3+`)**: A lightweight standalone AI coding CLI configured strictly with live-verified **Free** OpenCode Zen/Console models (`opencode/*`) and connected to both `ladybug-memory` and `codebase-memory` MCP servers so agents can delegate focused sub-tasks at zero API cost.

Both projects run inside 4 GB RAM Debian (`glibc 2.36`) workspace containers, while **Excalidraw-rs** also bundles **AI Factory (`factory/`)** and **Archon** workflow orchestration that ExoNovel intentionally excludes.

## Decision

### 1. Selective Upstream Sync Relationship (`adamosophy/Excalidraw-rs`)

ExoNovel maintains a **selective automated upstream relationship** to `https://github.com/adamosophy/Excalidraw-rs` (`main`) covering strictly memory and OpenCode tooling:

- **Included upstream artifacts**:
  - Tool version pins and SHA-256 checksums parsed dynamically from `scripts/factory/rehydrate.sh` (`codebase-memory-mcp` portable release tag/tarball/checksum, `opencode` v2 release tag/tarball/SHA-256, `uv`, `ladybug`, and `mcp-server-ladybug`).
  - Live server implementation from `scripts/factory/ladybug_memory_mcp.py`.
  - Free-tier provider structure and dual MCP wiring from `scripts/factory/opencode.jsonc`, plus **`L` (Large), `M` (Medium), `S` (Small), and `D` (Default)** OpenCode model tier assignments parsed from `scripts/factory/archon-config.yaml` (strictly extracting the model IDs without installing Archon). All `L/M/S/D` slots are verified against live `opencode models --standalone` and zero-cost `models.dev` metadata, and any retired or paid upstream model automatically self-heals to the highest-priority active Free model.
  - Additive schema definitions (`CREATE NODE TABLE` / `CREATE REL TABLE`) detected in `scripts/factory/sync_ladybug_memory.py`.
- **Excluded artifacts (Archon & AI Factory)**:
  - **Archon (`coleam00/Archon`)** adds a heavy Bun/TypeScript monorepo, web UI server, and unattended workflow database meant for autonomous loop execution rather than interactive AI Studio engineering, risking RAM pressure inside the 4 GB (`0` swap) container (`AGENTS.md` Rule 12).
  - **AI Factory (`factory/`)** encodes Excalidraw-specific JS-to-Rust migration fences (`excalidraw-upstream`) and local Docker host runners irrelevant to ExoNovel's Leptos + Neon architecture.

### 2. Zero-Schedule Pure Event-Triggered Hot-Swap (`If-None-Match` ETag + Local Digests)

Fixed daily scheduled workflows and idle polling timers are both eliminated. Instead, tooling syncs **only when triggered by a concrete logical event** and only performs work when target code/models differ from what is currently running:

1. **Logical Event Triggers (`sync-console/server/memoryBridge.ts` & `scripts/memory/mem.py`)**:
   - Sync Console startup (`startMemoryBridge`),
   - Local filesystem edits (`fs.watch` across `scripts/memory/`, `crates/`, `docs/`, `.agents/skills/`, `sync-console/`, `style/`, `.github/workflows/`, and root manifests),
   - Sync Console GitHub & workspace actions (`status`, `diff`, `pull`, `resolve-merge`, `sync`, PR `merge`, `.gitignore` changes),
   - Upstream GitHub `main` branch changes detected by `githubMonitor.ts`, and
   - Automatically before every `scripts/memory/mem.py` CLI command (`--if-changed`).
2. **ETag & Workspace Change Detection (`scripts/memory/bootstrap_memory.py --if-changed`)**:
   - Sends lightweight GitHub API conditional requests (`If-None-Match` ETag + commit SHA check) for `adamosophy/Excalidraw-rs` `scripts/factory`, and computes local SHA/stat digests over `scripts/memory/`, `Cargo.toml`, `crates/`, `docs/`, `.agents/skills/`, and `sync-console/`.
   - **Unchanged -> immediate no-op**: Exits immediately without restarting servers or rebuilding indexes when all digests, upstream commit SHA, `L/M/S/D` models, binary versions, and `:3177` health match.
   - **Changed -> immediate stop, upgrade, and reload**: Stops any stale `ladybug_memory_mcp` PID, installs updated binaries/packages/configs into `/root/.exonovel-memory/`, verifies/self-heals `L/M/S/D` OpenCode models, restarts `:3177`, reloads both `codebase-memory-mcp` and `LadybugDB` indexes, and streams live `%` + step progress over Sync Console SSE (`event: memory`) to an accessible animated progress bar in `GitHubSyncPanel.tsx`.
3. **Baseline Snapshot Utility (`scripts/memory/upstream_sync.py`)**:
   - Available on demand whenever upstream changes are committed into `docs/memory-upstream.json` and `scripts/memory/upstream/`.

### 3. Decoupled ExoNovel Adapter, Git-Backed Lessons & Agent CLI (`scripts/memory/`)

- **`scripts/memory/sync_ladybug_memory.py`**: Implements the `sync_ladybug_memory` contract dynamically from `Cargo.toml`, maps `sync-console/`, ingests `AGENTS.md`, `workspace.md`, `README.md`, `docs/session.md`, `docs/adr/**/*.md`, `docs/architecture/**/*.md`, `docs/guides/**/*.md`, `.agents/skills/**/SKILL.md`, and `docs/memory-lessons.json`, and links `GOVERNS` / `REFERENCES_DOC` graph edges.
- **`docs/memory-lessons.json`**: Git-tracked structured store of verified engineering lessons seeded into `LadybugDB` on every boot and updated automatically whenever `mem.py record-lesson` runs, ensuring lessons survive container resets and propagate across accounts and fresh AI Studio imports.
- **`scripts/memory/mem.py`**: Unified CLI (`ensure`, `status`, `code-search`, `code-trace`, `code-query`, `doc-search`, `crate-impact`, `lessons`, `record-lesson`, `cypher`, `mcp-tools`, `mcp-call`, `opencode-models`, `opencode-run --tier L|M|S|D`) that runs `--if-changed` freshness verification before each call and enforces live-verified free models on `opencode-run`.

### 4. Session Survival, New-Project Portability & Container Hygiene

- All binaries (`uv`, `codebase-memory-mcp`, `opencode`), Python virtualenvs (`/root/.exonovel-memory/ladybug-venv`), generated `/root/.config/opencode` symlinks, logs, and databases (`.lbug` and `/root/.cache/codebase-memory-mcp`) live outside `/app/applet` so Git diffs stay clean and zero Rust `target/` folders are created.
- Once pushed to `exonomyapp/exonovel@main`, any fresh AI Studio session or brand-new AI Studio project importing the repository automatically receives `scripts/memory/`, `sync-console/server/memoryBridge.ts`, `docs/memory-lessons.json`, `docs/adr/014-agent-memory.md`, and `.agents/skills/exonovel-memory/SKILL.md`; Sync Console startup (`server.ts`) installs the binaries into `/root/.exonovel-memory/`, starts `:3177`, and indexes the new container automatically.

## Consequences

- Zero idle background churn: nothing runs on fixed cron schedules when upstream and local code match.
- Upstream fixes in `adamosophy/Excalidraw-rs` take effect immediately in the active workspace without manual upgrades, and agents gain zero-cost OpenCode sub-delegation wired directly into both memory MCPs.
- Ephemeral `/root/.exonovel-memory/` caches rebuild automatically after container resets while `docs/memory-lessons.json` keeps recorded lessons intact inside Git.

