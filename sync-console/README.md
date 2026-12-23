# Sync Console (`sync-console/`)

The **Sync Console** is a segregated Node.js + Express + React/Vite web utility used inside preview containers to inspect workspace differences against the configured GitHub repository (`GITHUB_OWNER`/`GITHUB_REPO` @ `GITHUB_BASE_BRANCH`, auto-detected from `.git/config`), perform protected 3-way merges, manage `.gitignore` visibility rules, monitor CI/production status, inspect the **Dual-Index & Decision Engine**, and push or merge changes cleanly to GitHub.

> **Security & Runtime Boundary**: Sync Console runs strictly inside AI Studio preview hosts (`/`). Requests arriving from public external hostnames receive `HTTP 403`. Sync Console is never bundled into the production application binary.

---

## Layout

```text
server.ts                               Root Express + Vite dev/prod server mounting Sync Console routes on port 3000
index.html                              Sync Console HTML entry point
sync-console/
  src/
    App.tsx                             Sticky header (`Refresh Diff`, `Report`, `Light`/`Dark` theme, `Fullscreen`), zero-secret workspace onboarding bar, multi-tab navigation (`Inspect differences against...` | `Memory Tooling` | `Provider & DB Pool`), and layout shell
    components/
      GitHubSyncPanel.tsx               Status summary, live production probe, CI run logs, file diff table, `.gitignore` manager, PR/push form, Merge Review UI, and SSE index/tier progress indicator with live tool-version tooltips
      MemoryToolingPanel.tsx            Dual-Index & Decision Engine tab (`Activity & Services` with collapsible 4-line summary strip & Monitored Tools / Upgrade Proposals, `Architecture Map` SVG + module inspector, `Indexed Docs` reader/editor, `Lessons & Cross-Account` manager, and `Session History` DBOS log + paginated SQL Query View)
      LineDiffViewer.tsx                Line-by-line unified/split diff inspector
  server/
    index.ts                            Sync Console Express API routes (`/api/admin/github/*`, `/api/admin/memory/*`, `/api/admin/pool/*`, `/api/admin/workspace/*`, `/api/workspace/ui-prefs`, loopback `/internal/mem-dbos/*`)
    workspaceAuth.ts                    Passwordless AI Studio workspace access guard (`ws_sync_session` `HttpOnly; Secure; SameSite=None; Partitioned` cookie + Bearer token + AI Studio host isolation + `workspace-sync` CSRF checks)
    gitEngine.ts                        Real system `git` subprocess helpers (`git merge-file` 3-way merge, full-history `--filter=blob:none` deletion inspection, native hash-object/status/diff helpers)
    githubSync.ts                       GitHub API integration, category classification, `.gitignore` enforcement, Layer 2 Git-history deletion push guard, Direct Push, Pull & Merge, Create PR & Merge PR
    syncMerge.ts                        3-way merge helpers delegating text merge to `git merge-file` via `gitEngine.ts` and converging stale baselines
    githubMonitor.ts                    Zero-cost ETag GitHub branch poller & live site probes powering SSE `/api/admin/github/events` (including `event: memory`)
    sessionDbos.ts                      Durable `@dbos-inc/dbos-sdk` workflows backed by unpooled PostgreSQL (`session_events`, `git_sync_runs`, `tool_upgrade_watch`, `merge_conflicts`, `getSessionContextSnapshot`, paginated `executeReadOnlySessionSql`) with discrete per-account author attribution
    toolMonitor.ts                      Multi-ecosystem release & news scanner (`npm`, `PyPI`, `GitHub`) monitoring `dbos`, `ladybugdb`, `codebase-memory-mcp`, `opencode`, `pg`, and `excalidraw-rs` with auto-proposed upgrade workflows
    memoryBridge.ts                     Event-triggered (`fs.watch` + GitHub/startup) orchestrator reading live tool versions and coordinating the Docs Graph (`:3177`), Remote Decision Classifier (`/api/decision/*` via ExoFactory), Source Symbol Graph, assistant `L/M/S` Free tiers, and Shared DB lesson sync
    neonDb.ts                           Isolated PostgreSQL persistence (`sync_console.settings`, workspace-scoped `sync_console.baselines`, `sync_console.workspace_heads`, `sync_console.tool_upgrades`, `sync_console.tool_upgrade_proposals`, and `sync_console.memory_lessons`)
    __tests__/syncBaseline.test.ts      Regression suite for workspace-scoped baseline convergence, blobless Git deletion history checks, git merge-file, DBOS chat/session events, SQL pagination, remote Decision Classifier gateway, and toolMonitor proposals
```

---

## Key Features

- **Full-Width Dual-Tab Workspace (`Inspect differences against...` & `Memory Tooling`)**: Renders both tabs directly below **`Sync Console`** across the full window width (with `78ch` reading measure in `MarkdownViewer`), keeps `GitHubSyncPanel` mounted when switching tabs, persists the active tab server-side, and presents **`Dual-Index & Decision Engine`** telemetry inside a persistently collapsible summary panel (`Refresh Telemetry` stacked above `Re-Index & Sync`) with a unified 4-line runtime strip (`Tiers`, `Assistant CLI`/`Symbol Indexer`, `Docs Graph`/`Classifier`/`Shared DB`, and `Workflow Runtime` / `sync_console.session_events_view` / `Schema`) plus live brand/version hover tooltips.
- **Workspace Architecture & Coverage Scope (`Architecture Map` & `Crate Coverage`)**: Dynamically positions discovered workspace modules (`crates/*`) in **Architecture Map** and **Crate Coverage**, excluding `sync-console` so tooling internals never clutter application specs.
- **Persistent `Indexed Docs` Split Reader/Editor & Embedded-Image Indicators**: Stores `indexedDocPath`, `indexedDocSearch`, `indexedDocKind`, and `indexedDocPaneOpen` in `sync_console.settings`, restores the last viewed document and active filters automatically, keeps a valid document selected even when the editor pane is collapsed so opening the editor always displays its contents immediately, and renders a right-aligned image indicator icon beside titles of Markdown docs containing embedded diagrams.
- **Git-Native 3-Way Merge, Workspace-Scoped Baselines & Blobless Deletion Guard**: Uses real `git merge-file` via `gitEngine.ts`, scopes `sync_console.baselines` cleanly per container `workspace_id`, checks committed remote deletion history via `--filter=blob:none` full-history Git (`git log --full-history -n 1 --diff-filter=D`) plus GitHub REST commits, and rejects accidental stale re-creations during Direct Push unless explicitly resolved as `keep_local`.
- **DBOS Workflows, Blow-by-Blow Chat Log, Paginated SQL Query View & Loopback Bridge**: Runs Sync Console Git mutations, conflict resolutions, multi-account operational and `chat-turn`/`decision`/`discussion` conversation history (`sync_console.session_events`), compaction-recovery snapshots (`/api/admin/memory/session-context`), and release-watch scans inside durable DBOS workflows (`sessionDbos.ts`); serves explicit on-demand SQL execution (`SQL Query View`) with `200`-row `LIMIT/OFFSET` pagination (`Previous` / `Next`) and column-aware result filters; exposes a loopback-only `X-Sync-Bridge-Token` bridge (`/internal/mem-dbos/*`) for CLI agent access via `scripts/memory/mem.py`; and presents versioned `(toolKey, toVersion)` upgrade proposals with stacked **`Accept`** / **`Dismiss`** controls without auto-upgrading runtime packages.
- **Cross-Account Lesson Sync (`sync_console.memory_lessons`)**: Synchronizes verified engineering lessons bi-directionally by newest timestamp between PostgreSQL, Git-tracked `docs/memory-lessons.json`, and local `LadybugDB` (`:3177`).
- **Symmetric File Classification & Gating**: Classifies changes into **App & CI**, **Sync Console**, **Superseded on base branch**, and **Ignored (`.gitignore`)** tabs; distinguishes `Edited here`, `Add to GitHub`, `Updated on GitHub`, `New on GitHub`, `Both changed · merge`, `Removed here`, and `Deleted on GitHub`; and protects remote-managed lockfiles (`Cargo.lock`) and local container lockfiles.
- **Shareable `Report` Export**: The **`Report`** button in the sticky header (between **Refresh Diff** and the theme toggle) saves a complete Markdown + JSON snapshot of all currently visible Sync Console state (repo/branch status, CI logs, probe health, all file statuses, filters, selections, merge review queue, and draft commit/PR inputs—excluding secrets) to disk for sharing across sessions.
- **Live ETag Events, Memory Progress & Inline Diagnostics**: Automatically refreshes when the configured GitHub base branch advances, streams live `%` progress during memory runtime bootstrap/hot-swaps, and renders inline CI/deploy workflow logs alongside optional `PRODUCTION_SITE_URL` probes.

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
- `GITHUB_PAT` — GitHub personal access token with repo push/PR access to the target repository
- `GITHUB_OWNER`, `GITHUB_REPO`, `GITHUB_BASE_BRANCH`, `PRODUCTION_SITE_URL` — Optional repository and site overrides (owner/repo auto-detected from `.git/config` when unset)
- `EXO_POOL_KEY` — Shared AES-256-GCM wrapping key across **Exosystems** apps and workspaces for decrypting `sync_console.provider_pool` credentials
- `EXO_POOL_DB_URL` — Optional PostgreSQL URI targeting **ExoBackup** `exosystems_pool` as the canonical cross-app provider registry
- `EXOFACTORY_URL` / `EXOFACTORY_SERVICE_TOKEN` / `EXOFACT_ADMIN` — Optional **ExoFactory** control-plane URL (default `https://exofactory.exosystems.net`), headless service token for automated workspace onboarding, and single admin Bearer token for trusted server-to-server calls (`/api/decision/*`, `/api/a2a/*`)
- `DATABASE_URL_BACKUP` / `NEON_API_KEY_BACKUP` / `DATABASE_URL` / `NEON_API_KEY` — PostgreSQL connection / API credentials for `sync_console.*` persistence

