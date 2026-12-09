# 014. Event-Triggered Dual Agent Memory & OpenCode Tooling

Date: 2026-12-02
Status: Accepted

## Context

ExoNovel spans three Rust workspace crates (`crates/app`, `crates/frontend`, `crates/server`), Fluent locale packs, Neon SQL migrations, architectural decision records (`docs/adr/`), end-user guides (`docs/guides/`), and the isolated **Sync Console** (`sync-console/`). Without persistent structural and documentation indexes inside the workspace container, coding sessions repeatedly scan raw files to reconstruct cross-crate call paths, dependency boundaries, ADR rules, and past defect lessons.

ExoNovel integrates a dual-memory and coding-CLI toolchain sourced from `https://github.com/adamosophy/Excalidraw-rs` (`main`):
1. **`codebase-memory-mcp`**: A static portable C binary indexing source code into a persistent AST/call/symbol graph queryable via CLI and MCP (`search_graph`, `trace_call_path`, `query_graph`).
2. **`LadybugDB` Operational Memory (`ladybug_memory_mcp.py`)**: An embedded Cypher graph + BM25 full-text search engine tracking workspace crates, architectural docs, ADRs, engineering lessons, and workspace changes synchronized on logical events on `127.0.0.1:3177`.
3. **`OpenCode` (`v2.4.x`)**: A lightweight standalone AI coding CLI configured strictly with live-verified **Free** OpenCode Zen/Console models (`opencode/*`) and connected to `ladybug-memory`, `codebase-memory`, and `decision-model` MCP servers so agents can delegate focused sub-tasks at zero API cost.

Both projects run inside 4 GB RAM Debian (`glibc 2.36`) workspace containers, while **Excalidraw-rs** also bundles **AI Factory (`factory/`)** and **Archon** workflow orchestration that ExoNovel intentionally excludes.

## Decision

### 1. Selective Upstream Sync Relationship (`adamosophy/Excalidraw-rs`)

ExoNovel maintains a **selective automated upstream relationship** to `https://github.com/adamosophy/Excalidraw-rs` (`main`) covering strictly memory and OpenCode tooling:

- **Included upstream artifacts**:
  - Unpinned tool installation rules resolved dynamically from `scripts/factory/rehydrate.sh` (`codebase-memory-mcp` `${CBM_LATEST_TAG}` and `opencode` `${OC_LATEST_TAG}` looked up against GitHub `releases/latest` + `checksums.txt` / `SHA256SUMS`, `uv`, `uv pip install --upgrade` for unpinned `ladybug`/`mcp`/`starlette`/`uvicorn` and `onnxruntime`/`tokenizers`/`numpy`, plus `SupersonicLabs/Julia-1-ONNX` model weights).
  - Live servers from `scripts/factory/ladybug_memory_mcp.py` (`:3177`) and `scripts/factory/decision_mcp.py` (`:3178`).
  - Free-tier provider structure and dual/decision MCP wiring from `scripts/factory/opencode.jsonc`, plus **`L` (Large), `M` (Medium), `S` (Small)** generative Free OpenCode model tiers parsed from `scripts/factory/archon-config.yaml` and **`D` (Decision)** locked strictly to `local/julia-1-onnx` (`SupersonicLabs/Julia-1-ONNX`, `144.3M` CPU ONNX classifier — never replaced with generative `assistants.opencode.model` defaults). All `L/M/S` slots are verified against live `opencode models --standalone` and zero-cost `models.dev` metadata, and any retired or paid upstream model automatically self-heals to the highest-priority active Free model.
  - Additive schema definitions (`CREATE NODE TABLE` / `CREATE REL TABLE`) detected in `scripts/factory/sync_ladybug_memory.py`.
- **Excluded artifacts (Archon & AI Factory)**:
  - **Archon (`coleam00/Archon`)** adds a heavy Bun/TypeScript monorepo, web UI server, and unattended workflow database meant for autonomous loop execution rather than interactive engineering, risking RAM pressure inside the 4 GB (`0` swap) container.
  - **AI Factory (`factory/`)** encodes Excalidraw-specific JS-to-Rust migration fences (`excalidraw-upstream`) and local Docker host runners irrelevant to ExoNovel's Leptos + Neon architecture.

### 2. Zero-Schedule Pure Event-Triggered Hot-Swap (`If-None-Match` ETag + Local Digests)

Fixed daily scheduled workflows and idle polling timers are both eliminated. Instead, tooling syncs **only when triggered by a concrete logical event** and only performs work when target code/models differ from what is currently running:

1. **Logical Event Triggers (`sync-console/server/memoryBridge.ts` & `scripts/memory/mem.py`)**:
   - Sync Console startup (`startMemoryBridge`),
   - Local filesystem edits (debounced 2.5s `fs.watch` across `scripts/memory/`, `crates/`, `docs/`, `.agents/skills/`, `sync-console/`, `style/`, `.github/workflows/`, and root manifests, ignoring build/test artifacts),
   - Sync Console workspace-mutating actions (`pull`, `resolve-merge`, `.gitignore` changes, and explicit manual `Check` / `Re-Index & Sync` — read-only `status` and `diff` polls and non-mutating pushes/merges never spawn memory probes), and
   - Automatically before every `scripts/memory/mem.py` CLI command (`--if-changed`).
2. **ETag, Resumable Weights & Workspace Change Detection (`scripts/memory/bootstrap_memory.py --if-changed`)**:
   - Sends lightweight GitHub API conditional requests (`If-None-Match` ETag + commit SHA check) for `adamosophy/Excalidraw-rs` `scripts/factory`, and tracks separated source-code AST (`_source_code_digest`) vs. documentation (`_docs_digest`) stat digests.
   - **Unchanged -> immediate no-op**: Exits immediately without touching `progress.json`, restarting servers, or broadcasting SSE progress bars when all digests, model tiers, binaries, indexed AST databases, ONNX assets, and `:3177`/`:3178` health match (clearing any stale `active: true` progress state cleanly).
   - **Docs-only edits -> quiet LadybugDB `/sync`**: Updates `/sync` on `:3177` in place without re-running `codebase-memory-mcp` AST indexing, probing OpenCode Free models, or surfacing progress bars.
   - **Source/tooling/upstream changed -> ordered startup, resumable range fetch & live progress**: Starts `:3177` Docs Graph, resolves/self-heals `L/M/S/D` model tiers, builds the `codebase-memory-mcp` AST index, and flushes an intermediate `state.json` snapshot **before** fetching large classifier weights so dashboards immediately populate node/edge counts and model tiers. Large HF weight assets (`model.onnx.data`, `550 MiB`) download via `_download_file_range_resumable()` in `4 × 4 MB` verified concurrent HTTP `Range` batches appended sequentially into `.part` with `22s` per-chunk stall guards, per-file `.file-meta.json` byte-length/ETag tracking (preserving already-valid `tokenizer.json` / `model.onnx` on resume), and live MB progress streaming over Sync Console SSE (`event: memory`) before starting and health-polling `:3178`.
3. **Baseline Snapshot Utility (`scripts/memory/upstream_sync.py`)**:
   - Available on demand whenever upstream changes are committed into `docs/memory-upstream.json` and `scripts/memory/upstream/`.

### 3. Decoupled ExoNovel Adapter, Cross-Account Neon Lesson Persistence & Agent CLI (`scripts/memory/`, `sync-console/server/neonDb.ts`)

![Dual-Index Knowledge and Decision Pipeline](/diagrams/agent-memory-pipeline.svg)

- **`scripts/memory/sync_ladybug_memory.py`**: Implements the `sync_ladybug_memory` contract dynamically from ExoNovel's Rust `Cargo.toml` workspace crates (`exonovel-app`, `exonovel-frontend`, `exonovel-server`), strictly excluding workspace tooling (`sync-console/`) from ExoNovel's Crate architecture graph (`MATCH (c:Crate) WHERE c.name IN ['exonovel-sync-console', 'sync-console'] DETACH DELETE c`), while ingesting `AGENTS.md`, `workspace.md`, `README.md`, `docs/session.md`, `docs/adr/**/*.md`, `docs/architecture/**/*.md`, `docs/guides/**/*.md`, `docs/testing/**/*.md`, `.agents/skills/**/SKILL.md`, and `docs/memory-lessons.json`, and linking `GOVERNS` / `REFERENCES_DOC` graph edges.
- **Bi-Directional Cross-Account Lesson Persistence (`Neon sync_console.memory_lessons` <-> `docs/memory-lessons.json` <-> `LadybugDB :3177`)**: Verified engineering lessons sync cleanly by `lesson_id` with newest `updated_at` timestamp precedence between Neon PostgreSQL (`sync_console.memory_lessons`), Git-tracked `docs/memory-lessons.json`, and local `LadybugDB :3177` on Sync Console boot, manual sync, `docs/memory-lessons.json` file edits, and UI form submissions. Sibling AI Studio accounts sharing Neon inherit recorded lessons immediately without losing lessons across unpushed sessions or container resets.
- **`scripts/memory/run_decision_server.py` & `scripts/memory/mem.py`**: Runs `SupersonicLabs/Julia-1-ONNX` on `127.0.0.1:3178` (`/health`, `/decide`, `/activity`, `/mcp/`, `/sse`) and exposes `mem.py decide`, `ensure`, `status`, `code-search`, `code-trace`, `code-query`, `doc-search`, `crate-impact`, `lessons`, `record-lesson`, `cypher`, `mcp-tools`, `mcp-call`, `opencode-models`, and `opencode-run --tier L|M|S|D` with automatic `--if-changed` freshness verification.

### 4. Dual-Tab Sync Console UI, Dedicated ExoNovel Architecture Scope, Indexed Docs Persistence & Excalidraw Docs (`sync-console/src/`, `docs/diagrams/*.excalidraw`, `assets/diagrams/*.svg`)

- Directly beneath the **`Sync Console`** title, a persisted WAI-ARIA dual-tab strip (`activeTab: 'sync' | 'memory'` in `sync_console.settings.settings_json`) keeps `"Inspect differences against..."` (`GitHubSyncPanel`, kept mounted across tab switches with live production `gitSha` parity comparison against `main` HEAD) as Tab 1 and adds **`"Memory Tooling"`** (`MemoryToolingPanel`, pane title **`"Dual-Index & Decision Engine"`**) as Tab 2.
- **Brand-Free Operational Surface, Single Reference Row & Automated Live-Version Tooltips (`OperationalBrandLabel` + `MemoryToolVersions`)**:
  - Third-party tool/vendor brand names (`LadybugDB`, `codebase-memory-mcp`, `SupersonicLabs/Julia-1-ONNX`, `OpenCode`, `Neon PostgreSQL`) are replaced across interactive UI surfaces with operational names describing function (**`Architecture & Docs Graph`** / `docs-graph`, **`Source Symbol Graph`** / `symbol-graph`, **`Decision Classifier`** / `decision` / `local-classifier`, **`Design Intent vs. Code Structure`**, **`Assistant CLI`**, **`Shared DB`**, and **`Knowledge & Assistant Tiers`** in Tab 1).
  - `sync-console/server/memoryBridge.ts` dynamically reads currently installed container versions (`ladybug` and `onnxruntime` `.dist-info/METADATA`, `codebase-memory-mcp --version`, `opencode --version`, and `node_modules/pg/package.json`) into `toolVersions: MemoryToolVersions` on every `/api/admin/memory/{status,activity}` payload.
  - Directly beneath the **`Tiers:`** row inside Tab 2 (`Dual-Index & Decision Engine`), a single compact reference line pairs each operational role explicitly with its underlying software brand and live version (`Assistant CLI: OpenCode <ver> · Symbol Indexer: codebase-memory-mcp <ver> · Docs Graph: LadybugDB <ver> · Classifier: SupersonicLabs/Julia-1-ONNX (ONNX Runtime <ver>) · Shared DB: Neon PostgreSQL (pg <ver>)`), never displaying bare versions next to abstract operational labels alone. Elsewhere across Tab 1 and Tab 2, reusable `<OperationalBrandLabel>` tooltips (`role="tooltip"`, `aria-describedby`, `Escape` dismiss, hoverable WCAG 1.4.13) reveal each underlying brand and live installed version on hover or keyboard focus.
- **Full-Width Window Layout (`App.tsx`, `MarkdownViewer.tsx`)**:
  - Sync Console spans the full viewport width (`w-full px-3 sm:px-6`, removing the `max-w-5xl` container cap) so diff tables, side-by-side line comparisons, 2×2 analytics cards, and the `Indexed Docs` 50/50 reader use wide screens normally while Markdown prose retains a comfortable `78ch` reading measure.
- **Tab 2 (`Memory Tooling`)** renders Light (`#FAF8F4` / `#FFFFFF`) and Dark (`#111317` / `#171A21`) views with a unified KPI band (`Architecture & Docs`, `Source Symbol Graph`, `Active Engine Services`, `Cross-Account Lessons` reporting strictly ExoNovel's 3 core Rust modules), `L / M / S / D:local-classifier` tier and explicit brand/version reference strip, animated SSE `event: memory` bootstrap/hot-swap progress meter, and four sub-tabs:
  1. **`Activity & Services`**: Six header-click-collapsible cards (`Active Knowledge, Symbol & Decision Services`, `Dual-Memory Index Footprint` pairing `Design Intent` vs. `Code Structure`, `Live Operation Latency & Intent Mix` with calibrated millisecond Y-axis, chronological X-axis timestamps, `docs-graph · symbol-graph · decision` legend, and single-line `Operation Intent` breakdown pairing darker-shaded labels with bar-matched counts in exact `Reads · Writes · Decisions · Discovery` bar order, `Per-Module Spec-to-Code Coverage` tracking strictly ExoNovel's three Rust crates `exonovel-app`, `exonovel-frontend`, `exonovel-server`, `Decision & Live Query Bench` combining neutral `Choice`/`Score`/`Yes/No` evaluation on `/api/admin/memory/decision-eval` with `Source Symbols (Code & Call Graph)` & `Architecture & Docs (Full-Text Search)` on `/api/admin/memory/query`, and `Recent Index & Decision Operations`), each carrying a plain-English human-centric dropdown explanation free of vendor branding alongside green/blue/amber service indicator lights.
  2. **`Architecture Map`**: Dedicated ExoNovel module dependency SVG (`exonovel-frontend`, `exonovel-server`, `exonovel-app`—never surfacing `sync-console`) and module inspector linking AST counts and clickable `GOVERNS` documentation that opens directly into the `Indexed Docs` 50/50 split workspace.
  3. **`Indexed Docs`**: Persistent inline collapsible workspace (`100%` Docs List <-> `50/50` desktop split / stacked mobile <-> `100%` Reader/Editor, with zero modal overlays). Server-persisted preferences in Neon `sync_console.settings.settings_json` (`indexedDocPath`, `indexedDocSearch`, `indexedDocKind`, `indexedDocPaneOpen`) ensure a document is always selected even when the editor pane is collapsed, restore the last viewed document, search filter, and category filter on load, and immediately populate `openDoc` + `docDraft` whenever opening `Rendered | Raw | Edit`. Every doc row displaying embedded images renders a right-aligned image icon on its title row (`hasImages` computed outside code blocks by `detectDocEmbeddedImages`), and documentation visuals (`docs/diagrams/*.excalidraw` rendered via Excalidraw `exportToSvg` into `assets/diagrams/*.svg`) follow Cole Medin's Excalidraw diagram standards.
  4. **`Lessons & Cross-Account`**: Bi-directional `Shared DB <-> Git <-> Docs Graph` (`sync_console.memory_lessons <-> docs/memory-lessons.json <-> :3177`) inspection, manual sync, and authoring panel (`/api/admin/memory/lessons`).

### 5. Session Survival, New-Project Portability & Container Hygiene

- All binaries (`uv`, `codebase-memory-mcp`, `opencode`), Python virtualenvs (`/root/.exonovel-memory/ladybug-venv`, `/root/.exonovel-memory/decision-venv`), ONNX model weights (`/root/.exonovel-memory/decision-model/julia-1-onnx`), generated `/root/.config/opencode` symlinks, logs, and databases (`.lbug` and `/root/.cache/codebase-memory-mcp`) live outside `/app/applet` so Git diffs stay clean and zero Rust `target/` folders are created.
- Once pushed to `exonomyapp/exonovel@main`, any fresh AI Studio session or brand-new AI Studio project importing the repository automatically receives `scripts/memory/`, `sync-console/`, `docs/memory-lessons.json`, `docs/adr/014-agent-memory.md`, and `.agents/skills/exonovel-memory/SKILL.md`; Sync Console startup (`server.ts`) installs runtimes into `/root/.exonovel-memory/`, starts `:3177` and `:3178`, hydrates Neon lessons, and indexes the container automatically.

### 6. Shared Multi-Session Event Log (`@dbos-inc/dbos-sdk` + Unpooled Neon PostgreSQL)

- **`sync-console/server/neonDb.ts` & `sync-console/server/sessionDbos.ts`**:
  - Unpooled Neon PostgreSQL resolution prioritizes `DBOS_SYSTEM_DATABASE_URL`, `DATABASE_URL_UNPOOLED`, Neon API `connection_uri` with `pooled=false`, and direct hostname derivation (stripping `-pooler.` from `DATABASE_URL`) so `@dbos-inc/dbos-sdk` (`v5.7.0`) system schema migrations (`dbos.*`) and workflow checkpoints run outside PgBouncer transaction pooling.
  - `recordSessionEventWorkflow` checkpoints `validateSessionEvent` and idempotent PostgreSQL persistence (`sync_console.session_events`, storing normalized event metadata, `workflow_id`, indexed `files_text`, and a GIN-indexed `search_tsv` generated column) linked with `dbos.workflow_status` through `sync_console.session_events_view`.
  - Sync Console mutations (`sync`, `pull`, `resolve-merge`, `merge`, `doc PUT`, and `lessons POST`) and direct operator submissions record events asynchronously into `sync_console.session_events`.
- **Read-Only SQL Query View (`Session History` Sub-Tab)**:
  - `GET /api/admin/memory/session-events`, `POST /api/admin/memory/session-events`, and `POST /api/admin/memory/session-events/query` are authenticated via `requireWorkspaceSession` with CSRF validation.
  - SQL queries are verified structurally (allowing strictly single-statement `SELECT` or `WITH ... SELECT` queries and rejecting DDL/DML/privilege tokens or file-access functions) and execute inside an explicit `BEGIN READ ONLY` transaction with a `3000ms` local statement timeout and a `250`-row cap.

## Consequences

- Zero idle background churn: nothing runs on fixed cron schedules when upstream and local code match.
- Upstream fixes in `adamosophy/Excalidraw-rs` take effect immediately in the active workspace without manual upgrades, `D:` deterministically routes System-1 classification to CPU `Julia-1-ONNX` (`:3178`), and agents gain zero-cost OpenCode sub-delegation wired across all three MCP servers.
- Ephemeral `/root/.exonovel-memory/` caches rebuild automatically after container resets while Neon `sync_console.memory_lessons`, Neon `sync_console.session_events`, and Git `docs/memory-lessons.json` keep lessons and multi-session activity shared across all accounts and containers.

## Sub-ADRs

- [001-opencode-verifier](014-agent-memory/001-opencode-verifier.md) *(Proposed)* — Dedicated OpenCode independent-verifier isolated checkout, read-only dual-memory audit gates, and structured failure escalation workflow.

