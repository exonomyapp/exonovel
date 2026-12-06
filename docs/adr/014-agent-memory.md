# 014. Event-Triggered Dual Agent Memory & OpenCode Tooling

Date: 2026-12-02
Status: Accepted

## Context

ExoNovel spans three Rust workspace crates (`crates/app`, `crates/frontend`, `crates/server`), Fluent locale packs, Neon SQL migrations, architectural decision records (`docs/adr/`), end-user guides (`docs/guides/`), and the isolated **Sync Console** (`sync-console/`). Without persistent structural and documentation indexes inside the workspace container, coding sessions repeatedly scan raw files to reconstruct cross-crate call paths, dependency boundaries, ADR rules, and past defect lessons.

The owner maintains a proven memory + coding-CLI stack inside `https://github.com/adamosophy/Excalidraw-rs` (`main`):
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
  - **Archon (`coleam00/Archon`)** adds a heavy Bun/TypeScript monorepo, web UI server, and unattended workflow database meant for autonomous loop execution rather than interactive AI Studio engineering, risking RAM pressure inside the 4 GB (`0` swap) container (`AGENTS.md` Rule 12).
  - **AI Factory (`factory/`)** encodes Excalidraw-specific JS-to-Rust migration fences (`excalidraw-upstream`) and local Docker host runners irrelevant to ExoNovel's Leptos + Neon architecture.

### 2. Zero-Schedule Pure Event-Triggered Hot-Swap (`If-None-Match` ETag + Local Digests)

Fixed daily scheduled workflows and idle polling timers are both eliminated. Instead, tooling syncs **only when triggered by a concrete logical event** and only performs work when target code/models differ from what is currently running:

1. **Logical Event Triggers (`sync-console/server/memoryBridge.ts` & `scripts/memory/mem.py`)**:
   - Sync Console startup (`startMemoryBridge`),
   - Local filesystem edits (debounced 2.5s `fs.watch` across `scripts/memory/`, `crates/`, `docs/`, `.agents/skills/`, `sync-console/`, `style/`, `.github/workflows/`, and root manifests, ignoring build/test artifacts),
   - Sync Console workspace-mutating actions (`pull`, `resolve-merge`, `.gitignore` changes, and explicit manual `Check` / `Re-Index & Sync` — read-only `status` and `diff` polls and non-mutating pushes/merges never spawn memory probes), and
   - Automatically before every `scripts/memory/mem.py` CLI command (`--if-changed`).
2. **ETag & Workspace Change Detection (`scripts/memory/bootstrap_memory.py --if-changed`)**:
   - Sends lightweight GitHub API conditional requests (`If-None-Match` ETag + commit SHA check) for `adamosophy/Excalidraw-rs` `scripts/factory`, and tracks separated source-code AST (`_source_code_digest`) vs. documentation (`_docs_digest`) stat digests.
   - **Unchanged -> immediate no-op**: Exits immediately without touching `progress.json`, restarting servers, or broadcasting SSE progress bars when all digests, model tiers, binaries, and `:3177`/`:3178` health match.
   - **Docs-only edits -> quiet LadybugDB `/sync`**: Updates `/sync` on `:3177` in place without re-running `codebase-memory-mcp` AST indexing, probing OpenCode Free models, or surfacing progress bars.
   - **Source/tooling/upstream changed -> immediate stop, upgrade, and reload**: Stops any stale `:3177` / `:3178` PIDs, installs updated binaries/packages/configs into `/root/.exonovel-memory/`, verifies/self-heals `L/M/S` Free OpenCode models and `D: local/julia-1-onnx`, restarts `:3177` and `:3178`, reloads both `codebase-memory-mcp` and `LadybugDB` indexes, and streams live `%` + step progress over Sync Console SSE (`event: memory`) strictly while work is active (`percent < 100`, `phase` not `ready`/`idle`).
3. **Baseline Snapshot Utility (`scripts/memory/upstream_sync.py`)**:
   - Available on demand whenever upstream changes are committed into `docs/memory-upstream.json` and `scripts/memory/upstream/`.

### 3. Decoupled ExoNovel Adapter, Cross-Account Neon Lesson Persistence & Agent CLI (`scripts/memory/`, `sync-console/server/neonDb.ts`)

- **`scripts/memory/sync_ladybug_memory.py`**: Implements the `sync_ladybug_memory` contract dynamically from `Cargo.toml`, maps `sync-console/`, ingests `AGENTS.md`, `workspace.md`, `README.md`, `docs/session.md`, `docs/adr/**/*.md`, `docs/architecture/**/*.md`, `docs/guides/**/*.md`, `docs/testing/**/*.md`, `.agents/skills/**/SKILL.md`, and `docs/memory-lessons.json`, and links `GOVERNS` / `REFERENCES_DOC` graph edges.
- **Bi-Directional Cross-Account Lesson Persistence (`Neon sync_console.memory_lessons` <-> `docs/memory-lessons.json` <-> `LadybugDB :3177`)**: Verified engineering lessons sync cleanly by `lesson_id` with newest `updated_at` timestamp precedence between Neon PostgreSQL (`sync_console.memory_lessons`), Git-tracked `docs/memory-lessons.json`, and local `LadybugDB :3177` on Sync Console boot, manual sync, `docs/memory-lessons.json` file edits, and UI form submissions. Sibling AI Studio accounts sharing Neon inherit recorded lessons immediately without losing lessons across unpushed sessions or container resets.
- **`scripts/memory/run_decision_server.py` & `scripts/memory/mem.py`**: Runs `SupersonicLabs/Julia-1-ONNX` on `127.0.0.1:3178` (`/health`, `/decide`, `/activity`, `/mcp/`, `/sse`) and exposes `mem.py decide`, `ensure`, `status`, `code-search`, `code-trace`, `code-query`, `doc-search`, `crate-impact`, `lessons`, `record-lesson`, `cypher`, `mcp-tools`, `mcp-call`, `opencode-models`, and `opencode-run --tier L|M|S|D` with automatic `--if-changed` freshness verification.

### 4. Dual-Tab Sync Console UI (`sync-console/src/App.tsx`, `GitHubSyncPanel.tsx`, `MemoryToolingPanel.tsx`)

- Directly beneath the **`Sync Console`** title, a persisted WAI-ARIA dual-tab strip (`activeTab: 'sync' | 'memory'` in `sync_console.settings.settings_json`) keeps `"Inspect differences against..."` (`GitHubSyncPanel`, kept mounted across tab switches with live production `gitSha` parity comparison against `main` HEAD) as Tab 1 and adds **`"Memory Tooling"`** (`MemoryToolingPanel`, pane title **`"Dual-Memory & Decision Engine"`**) as Tab 2.
- **Tab 2 (`Memory Tooling`)** adapts `Excalidraw-rs`'s `MemoryExplorer`, `MarkdownViewer`, and 3-state `SpecsEditorPane` patterns into Sync Console's Light (`#FAF8F4` / `#FFFFFF`) and Dark (`#111317` / `#171A21`) dual-theme workspace with a unified summary KPI band (`LadybugDB Knowledge`, `Codebase AST Graph`, `Active MCP Services`, `Cross-Account Lessons`), uniform `L / M / S / D` model & binary version strip, animated SSE `event: memory` bootstrap/hot-swap progress meter, and four sub-tabs:
  1. **`Activity & Services`**: Six header-click-collapsible cards (`Active Memory, AST & Decision Engines`, `Dual-Memory Index Footprint`, `Live Operation Latency & Intent Mix` with calibrated millisecond Y-axis, chronological X-axis timestamps, colored service diodes, and single-line `Operation Intent` breakdown pairing darker-shaded labels with bar-matched counts in exact `Reads · Writes · Decisions · Discovery` bar order, `Per-Module Spec-to-Code Coverage` tracking `exonovel-app`, `exonovel-frontend`, `exonovel-server`, and neutral `sync-console`, `Decision & Live Query Bench` combining neutral `Choice`/`Score`/`Yes/No` evaluation on `/api/admin/memory/decision-eval` with Code AST & Docs/BM25 search on `/api/admin/memory/query`, and `Recent Memory & Decision Operations`), each without separate collapse buttons and carrying a per-label dropdown help panel explaining the card in plain language alongside green/blue/amber service indicator lights.
  2. **`Architecture Map`**: Interactive module dependency SVG (`exonovel-app`, `exonovel-frontend`, `exonovel-server`, `sync-console`) and module inspector linking AST counts, upstream `MAPS_FROM` origins, and clickable `GOVERNS` documentation that opens directly into the `Indexed Docs` 50/50 split workspace.
  3. **`Indexed Docs`**: Inline collapsible workspace (`100%` Docs List <-> `50/50` desktop split / stacked mobile <-> `100%` Reader/Editor, with zero modal overlays) pairing the searchable, kind-filtered documentation list (`/api/admin/memory/doc`) alongside `MarkdownViewer` (`react-markdown` + `remark-gfm`) and the 3-state **`Rendered | Raw | Edit`** control (`PUT /api/admin/memory/doc`, `GET /api/admin/memory/doc-asset`). Clicking a doc reveals the editor at 50/50 desktop width, clicking the active doc row again or the editor's top-right collapse icon returns 100% width to the Docs List, and collapsing the Docs List switches to 100% full-width reading/editing with top-left expand-list and top-right collapse-editor icon buttons; saving edits immediately triggers LadybugDB `/sync`, Codebase AST fast re-indexing, Neon lesson reconciliation (when editing `docs/memory-lessons.json`), and Sync Console Git diff refresh via SSE.
  4. **`Lessons & Cross-Account`**: Bi-directional `Neon sync_console.memory_lessons <-> docs/memory-lessons.json <-> LadybugDB :3177` inspection, manual sync, and authoring panel (`/api/admin/memory/lessons`).

### 5. Session Survival, New-Project Portability & Container Hygiene

- All binaries (`uv`, `codebase-memory-mcp`, `opencode`), Python virtualenvs (`/root/.exonovel-memory/ladybug-venv`, `/root/.exonovel-memory/decision-venv`), ONNX model weights (`/root/.exonovel-memory/decision-model/julia-1-onnx`), generated `/root/.config/opencode` symlinks, logs, and databases (`.lbug` and `/root/.cache/codebase-memory-mcp`) live outside `/app/applet` so Git diffs stay clean and zero Rust `target/` folders are created.
- Once pushed to `exonomyapp/exonovel@main`, any fresh AI Studio session or brand-new AI Studio project importing the repository automatically receives `scripts/memory/`, `sync-console/`, `docs/memory-lessons.json`, `docs/adr/014-agent-memory.md`, and `.agents/skills/exonovel-memory/SKILL.md`; Sync Console startup (`server.ts`) installs runtimes into `/root/.exonovel-memory/`, starts `:3177` and `:3178`, hydrates Neon lessons, and indexes the container automatically.

## Consequences

- Zero idle background churn: nothing runs on fixed cron schedules when upstream and local code match.
- Upstream fixes in `adamosophy/Excalidraw-rs` take effect immediately in the active workspace without manual upgrades, `D:` deterministically routes System-1 classification to CPU `Julia-1-ONNX` (`:3178`), and agents gain zero-cost OpenCode sub-delegation wired across all three MCP servers.
- Ephemeral `/root/.exonovel-memory/` caches rebuild automatically after container resets while Neon `sync_console.memory_lessons` and Git `docs/memory-lessons.json` keep recorded lessons shared across all accounts and sessions.

