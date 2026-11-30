# ExoNovel Sync Console (`sync-console/`)

The **Sync Console** is a segregated Node.js + Express + React/Vite web utility used exclusively inside AI Studio preview containers to inspect workspace differences against `exonomyapp/exonovel@main`, perform protected 3-way merges, manage `.gitignore` visibility rules, monitor CI/production status, and push or merge changes cleanly to GitHub.

> **Security & Runtime Boundary**: Sync Console runs strictly inside AI Studio preview hosts (`/`). Requests arriving from public external hostnames receive `HTTP 403`. Sync Console is never built into or deployed with the ExoNovel production Rust binary.

---

## Layout

```text
server.ts                               Root Express + Vite dev/prod server mounting Sync Console routes on port 3000
index.html                              Sync Console HTML entry point
sync-console/
  src/
    App.tsx                             Sticky header (`Refresh Diff`, `Report`, `Light`/`Dark` theme, `Lock`), passcode gate & layout shell
    components/
      GitHubSyncPanel.tsx               Status summary, live production probe, CI run logs, file diff table, `.gitignore` manager, PR/push form, Merge Review UI
      LineDiffViewer.tsx                Line-by-line unified/split diff inspector
  server/
    index.ts                            Sync Console Express API routes (`/api/admin/github/*`, `/api/workspace/ui-prefs`)
    workspaceAuth.ts                    7-day `scrypt` passcode gate (`HttpOnly; Secure; SameSite=None; Partitioned` cookie + Bearer token + lockout + CSRF checks)
    githubSync.ts                       GitHub API integration, category classification, `.gitignore` enforcement, Direct Push, Pull & Merge, Create PR & Merge PR
    syncMerge.ts                        `.aistudio/sync-base/` baseline hashing/storage, `node-diff3` 3-way merge & automatic stale-baseline convergence
    githubMonitor.ts                    Zero-cost ETag GitHub branch poller powering SSE `/api/admin/github/events` and live site probes
    neonDb.ts                           Isolated `sync_console.settings` PostgreSQL UI preference persistence
```

---

## Key Features

- **3-Way Merge Baselines (`.aistudio/sync-base/`)**: Tracks SHA-256-keyed local baseline snapshots per workspace so **Pull & Merge**, **Merge Review**, **Push Directly to `main`**, and **Merge PR** update baselines automatically without overwriting concurrent edits from other sessions. Non-overlapping stale baselines converge automatically.
- **Symmetric File Classification & Gating**: Classifies changes into **ExoNovel App & CI**, **Sync Console**, **Superseded on `main`**, and **Ignored (`.gitignore`)** tabs; distinguishes `Edited here`, `Add to GitHub`, `Updated on GitHub`, `New on GitHub`, `Both changed · merge`, `Removed here`, and `Deleted on GitHub`; and guards managed lockfiles (`Cargo.lock`).
- **Shareable `Report` Export**: The **`Report`** button in the sticky header (between **Refresh Diff** and the theme toggle) saves a complete Markdown + JSON snapshot of all currently visible Sync Console state (repo/branch status, CI logs, probe health, all file statuses, filters, selections, merge review queue, and draft commit/PR inputs—excluding secrets) to disk for sharing across sessions.
- **Persistent Server Preferences (`sync_console.settings`)**: Stores `theme` and `statusPanelExpanded` in PostgreSQL rather than browser `localStorage` so UI state survives container restarts and account switches.
- **Live ETag Events & Inline CI Diagnostics**: Automatically refreshes when `exonomyapp/exonovel@main` advances and renders inline `ExoNovel CI Failure Diagnostic` and `ExoNovel Deploy Failure Diagnostic` logs alongside live health checks for `https://exonovel.exosystems.net`.

---

## Local Verification Commands

Run TypeScript type-checking and Vite bundling inside the container:

```bash
npm run lint    # tsc --noEmit
npm run build   # vite build (outputs to dist/)
npm run dev     # tsx server.ts (dev server with Vite middleware on port 3000)
```

Environment variable names used by Sync Console (set via server secrets / `.env`, never committed):
- `GITHUB_PAT` — GitHub personal access token with repo push/PR access to `exonomyapp/exonovel`
- `ADMIN_PASSCODE` — Optional pre-configured workspace passcode hash/value
- `DATABASE_URL` / `NEON_API_KEY` — PostgreSQL connection / API credential for `sync_console.settings` persistence
