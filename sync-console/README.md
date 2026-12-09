# ExoNovel Sync Console (`sync-console/`)

The **Sync Console** is a segregated Node.js + Express + React/Vite web utility used exclusively inside AI Studio preview containers to inspect workspace differences against `exonomyapp/exonovel@main`, perform protected 3-way merges, manage `.gitignore` visibility rules, monitor CI/production status, inspect the **Dual-Index & Decision Engine**, and push or merge changes cleanly to GitHub.

> **Security & Runtime Boundary**: Sync Console runs strictly inside AI Studio preview hosts (`/`). Requests arriving from public external hostnames receive `HTTP 403`. Sync Console is never built into or deployed with the ExoNovel production Rust binary.

---

## Layout

```text
server.ts                               Root Express + Vite dev/prod server mounting Sync Console routes on port 3000
index.html                              Sync Console HTML entry point
sync-console/
  src/
    App.tsx                             Sticky header (`Refresh Diff`, `Report`, `Light`/`Dark` theme, `Lock`), passcode gate, dual-tab navigation (`Inspect differences against...` | `Memory Tooling`), and layout shell
    components/
      GitHubSyncPanel.tsx               Status summary, live production probe, CI run logs, file diff table, `.gitignore` manager, PR/push form, Merge Review UI, and SSE index/tier progress indicator with live tool-version tooltips
      MemoryToolingPanel.tsx            Dual-Index & Decision Engine tab (`Activity & Services` with 7 header-collapsible cards including Monitored Tools & Auto-Proposed Upgrades, `Architecture Map` SVG + module inspector, `Indexed Docs` reader/editor, `Lessons & Cross-Account` manager, and `Session History` DBOS workflow + read-only SQL view)
      LineDiffViewer.tsx                Line-by-line unified/split diff inspector
  server/
    index.ts                            Sync Console Express API routes (`/api/admin/github/*`, `/api/admin/memory/*`, `/api/workspace/ui-prefs`, loopback `/internal/mem-dbos/*`)
    workspaceAuth.ts                    7-day `scrypt` passcode gate (`HttpOnly; Secure; SameSite=None; Partitioned` cookie + Bearer token + lockout + CSRF checks)
    gitEngine.ts                        Real system `git` subprocess helpers (`git merge-file` 3-way merge, full-history `--filter=blob:none` deletion inspection, native hash-object/status/diff helpers)
    githubSync.ts                       GitHub API integration, category classification, `.gitignore` enforcement, Layer 2 Git-history deletion push guard, Direct Push, Pull & Merge, Create PR & Merge PR
    syncMerge.ts                        3-way merge helpers delegating text merge to `git merge-file` via `gitEngine.ts` and converging stale baselines
    githubMonitor.ts                    Zero-cost ETag GitHub branch poller & live site probes powering SSE `/api/admin/github/events` (including `event: memory`)
    sessionDbos.ts                      Durable `@dbos-inc/dbos-sdk` workflows backed by unpooled Neon PostgreSQL (`session_events`, `git_sync_runs`, `tool_upgrade_watch`, `merge_conflicts`, `getSessionContextSnapshot`) with discrete per-account author attribution
    toolMonitor.ts                      Multi-ecosystem release & news scanner (`npm`, `PyPI`, `GitHub`) monitoring `dbos`, `ladybugdb`, `codebase-memory-mcp`, `opencode`, `pg`, and `excalidraw-rs` with auto-proposed upgrade workflows
    memoryBridge.ts                     Event-triggered (`fs.watch` + GitHub/startup) orchestrator reading live tool versions and coordinating the Docs Graph (`:3177`), Decision Classifier (`:3178`), Source Symbol Graph, assistant `L/M/S` Free tiers, and Shared DB lesson sync
    neonDb.ts                           Isolated PostgreSQL persistence (`sync_console.settings`, workspace-scoped `sync_console.baselines`, `sync_console.workspace_heads`, `sync_console.tool_upgrades`, `sync_console.tool_upgrade_proposals`, and `sync_console.memory_lessons`)
    __tests__/syncBaseline.test.ts      Regression suite for workspace-scoped baseline convergence, blobless Git deletion history checks, git merge-file, DBOS chat/session events, and toolMonitor proposals
```

---

## Key Features

- **Full-Width Dual-Tab Workspace (`Inspect differences against...` & `Memory Tooling`)**: Renders both tabs directly below **`Sync Console`** across the full window width (zero narrow `max-w-5xl` gutter constraint, with `78ch` reading measure in `MarkdownViewer`), keeps `GitHubSyncPanel` mounted when switching tabs, persists the active tab server-side, and presents **`Dual-Index & Decision Engine`** telemetry using operational labels (**`Architecture & Docs Graph`**, **`Source Symbol Graph`**, **`Decision Classifier`**, **`Design Intent vs. Code Structure`**, `L/M/S/D:local-classifier` tiers) backed by live brand/version hover tooltips and a single explicit reference strip beneath `Tiers:` (`Assistant CLI: OpenCode <ver>`, `Symbol Indexer: codebase-memory-mcp <ver>`, `Docs Graph: LadybugDB <ver>`, `Classifier: SupersonicLabs/Julia-1-ONNX (ONNX Runtime <ver>)`, `Shared DB: Neon PostgreSQL (pg <ver>)`, `Workflow Runtime: @dbos-inc/dbos-sdk <ver>`).
- **Dedicated ExoNovel Architecture & Coverage Scope (`Architecture Map` & `Crate Coverage`)**: While the underlying indexers index repository files across the workspace, Sync Console's **Architecture Map** and **Crate Coverage** render strictly ExoNovel's core Rust crates (`exonovel-app`, `exonovel-frontend`, `exonovel-server`), excluding `sync-console` so tooling internals never clutter product specs.
- **Persistent `Indexed Docs` Split Reader/Editor & Embedded-Image Indicators**: Stores `indexedDocPath`, `indexedDocSearch`, `indexedDocKind`, and `indexedDocPaneOpen` in Neon `sync_console.settings`, restores the last viewed document and active filters automatically, keeps a valid document selected even when the editor pane is collapsed so opening the editor always displays its contents immediately, and renders a right-aligned image indicator icon beside titles of Markdown docs containing embedded Excalidraw/raster diagrams.
- **Git-Native 3-Way Merge, Workspace-Scoped Baselines & Blobless Deletion Guard**: Uses real `git merge-file` via `gitEngine.ts`, scopes `sync_console.baselines` cleanly per container `workspace_id`, checks committed remote deletion history via `--filter=blob:none` full-history Git (`git log --full-history -n 1 --diff-filter=D`) plus GitHub REST commits, and rejects accidental stale re-creations during Direct Push unless explicitly resolved as `keep_local`.
- **DBOS Workflows, Blow-by-Blow Chat Log, Loopback Bridge & Monitored Tool Upgrades**: Runs Sync Console Git mutations, conflict resolutions, multi-account operational and `chat-turn`/`decision`/`discussion` conversation history (`sync_console.session_events`), compaction-recovery snapshots (`/api/admin/memory/session-context`), and release-watch scans inside durable DBOS workflows (`sessionDbos.ts`); exposes a loopback-only token bridge (`/internal/mem-dbos/*`) for CLI agent access via `scripts/memory/mem.py`; and monitors `@dbos-inc/dbos-sdk`, `ladybug`, `codebase-memory-mcp`, `opencode`, `pg`, and `excalidraw-rs` upgrades without auto-upgrading runtime packages.
- **Cross-Account Lesson Sync (`sync_console.memory_lessons`)**: Synchronizes verified engineering lessons bi-directionally by newest timestamp between Neon PostgreSQL, Git-tracked `docs/memory-lessons.json`, and local `LadybugDB` (`:3177`).
- **Symmetric File Classification & Gating**: Classifies changes into **ExoNovel App & CI**, **Sync Console**, **Superseded on `main`**, and **Ignored (`.gitignore`)** tabs; distinguishes `Edited here`, `Add to GitHub`, `Updated on GitHub`, `New on GitHub`, `Both changed · merge`, `Removed here`, and `Deleted on GitHub`; and protects remote-managed lockfiles (`Cargo.lock`) and local container lockfiles (`bun.lock` gitignored in favor of `package-lock.json`).
- **Shareable `Report` Export**: The **`Report`** button in the sticky header (between **Refresh Diff** and the theme toggle) saves a complete Markdown + JSON snapshot of all currently visible Sync Console state (repo/branch status, CI logs, probe health, all file statuses, filters, selections, merge review queue, and draft commit/PR inputs—excluding secrets) to disk for sharing across sessions.
- **Persistent Server Preferences (`sync_console.settings`)**: Stores `theme`, `statusPanelExpanded`, `activeTab`, `indexedDocPath`, `indexedDocSearch`, `indexedDocKind`, and `indexedDocPaneOpen` in PostgreSQL rather than browser `localStorage` so UI state survives container restarts and account switches.
- **Live ETag Events, Memory Progress & Inline CI Diagnostics**: Automatically refreshes when `exonomyapp/exonovel@main` advances, streams live `%` progress during memory runtime bootstrap/hot-swaps, and renders inline `ExoNovel CI Failure Diagnostic` and `ExoNovel Deploy Failure Diagnostic` logs alongside live health checks for `https://exonovel.exosystems.net`.

---

## Local Verification Commands

Run TypeScript type-checking, baseline tests, and Vite bundling inside the container:

```bash
npm run lint       # tsc --noEmit
npm run test:sync  # tsx --test sync-console/server/__tests__/syncBaseline.test.ts
npm run build      # vite build (outputs to dist/)
npm run dev        # tsx server.ts (dev server with Vite middleware on port 3000)
```

Environment variable names used by Sync Console (set via server secrets / `.env`, never committed):
- `GITHUB_PAT` — GitHub personal access token with repo push/PR access to `exonomyapp/exonovel`
- `ADMIN_PASSCODE` — Optional pre-configured workspace passcode hash/value
- `DATABASE_URL` / `NEON_API_KEY` — PostgreSQL connection / API credential for `sync_console.{settings,baselines,memory_lessons}` persistence
