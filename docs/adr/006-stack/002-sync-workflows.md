---
status: accepted
date: 2026-12-09
decision-makers: ExoNovel Architecture
parent: ../006-stack.md
related:
  - ../002-data/001-neon.md
  - ../005-docs-ui/003-cms.md
  - ../005-docs-ui/005-admin-services.md
  - ../014-agent-memory.md
---

# 006-002. Git-Native Sync Console, Workspace Baselines & DBOS Workflow Orchestration

## Context and Problem Statement

The AI Studio workspace container provides a lightweight preview GitHub sync integration that does not preserve full multi-account Git history, three-way `git merge-file` conflict resolution, selective deletion staging, or cross-container shared memory. At the same time, keeping hand-rolled baseline caches in a single unscoped Neon table (`sync_console.baselines`) and firing GitHub branch-cleanup scripts unconditionally inside `deploy.yml` created three operational gaps:

1. **Cross-Workspace Baseline Pollution**: Different collaborator accounts and AI Studio workspaces sharing the same Neon `exonovel` database previously overwrote each other's common-ancestor baseline SHAs when `sync_console.baselines` was keyed solely by `rel_path`.
2. **Silent Resurrection of Remote Deletions**: If Collaborator A deleted a file on `main` (e.g., pruning stale German/Polish internal ADRs), Collaborator B—whose local container held an unpushed edit or un-tracked local remnant—could see that path classified as a new local creation (`Added here`) and unintentionally re-upload the deleted file to `main`.
3. **Ad-Hoc Sync Auditing & Unscoped Dependabot Cleanup**: Workspace actions lacked durable multi-step orchestration with accurate GitHub PAT author attribution, and `cleanup-dependabot-branches` ran redundantly on every `push` to `main` in `.github/workflows/deploy.yml` instead of reacting cleanly to closed Dependabot pull requests.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

### 1. Separated Native Git Engine (`sync-console/server/gitEngine.ts`)
- Rely directly on `git` CLI primitives over an isolated bare/separated directory (`/root/.exonovel-git`, passed via `--git-dir` and `--work-tree`, strictly outside `/app/applet` so AI Studio workspace tooling and `.git/` state remain undisturbed) rather than re-implementing diff/merge semantics in application code.
- Inject GitHub PAT credentials strictly via ephemeral `GIT_ASKPASS` helper files (`0o700`, removed in `finally`) so tokens never appear in command strings, Git remotes, or logs.
- Execute three-way content merges via native `git merge-file -p <local> <base> <remote>` (with `node-diff3` retained solely as an isolated fallback when Git cannot run or process binary edge cases) and synchronize `/root/.exonovel-git` using full-history blobless fetches (`git fetch --filter=blob:none` with plain `fetch` fallback) so `git log --full-history -n 1 --diff-filter=D` inspects complete commit/tree deletion history without downloading historical file blobs.
- Resolve target repository metadata (`owner`, `repo`, `baseBranch`, `siteUrl`) dynamically from `GITHUB_OWNER`, `GITHUB_REPO`, `GITHUB_BASE_BRANCH`, `.git/config`, and `PRODUCTION_SITE_URL`/`PUBLIC_SITE_URL` so Sync Console operates cleanly across any repository.

### 2. Workspace-Scoped Baselines & Git-History Deletion Protection (`sync-console/server/neonDb.ts`, `sync-console/server/githubSync.ts`)
- **Workspace-Scoped Baselines (`sync_console.baselines` + `sync_console.workspace_heads`)**:
  - Derive `workspace_id` deterministically from `SYNC_CONSOLE_WORKSPACE_ID || APPLET_ID || sha1(rootDir).slice(0, 12)` and create `sync_console.baselines` directly with composite `PRIMARY KEY (workspace_id, rel_path)`.
  - Record each workspace's synchronized commit SHA and file tree count in `sync_console.workspace_heads`.
- **Two-Layer Git-History Remote Deletion Safeguard**:
  - **Layer 1 (Full-History Blobless Git + GitHub REST Inspection)**: Inspecting diffs checks the separated blobless mirror (`git log --full-history -n 1 --diff-filter=D -- <path>`) alongside GitHub REST `/commits?sha=<baseBranch>&path=<path>&per_page=1` so locally modified or untracked copies of files previously deleted on the remote base branch classify accurately as `deleted_remote` (`Deleted on GitHub`) rather than `Added here`, eliminating custom database tombstone tables.
  - **Layer 2 (Direct-Push Resurrection Guard)**: `syncWorkspaceToGitHub` rejects unacknowledged local uploads of `deleted_remote` paths (`409` conflict / `GitHubSyncConflictError` with `reason: 'deleted_remote'`) until the operator explicitly chooses either **Remove local copy** or **`Keep Local File & Re-Add`** (`keep_local` persisted in `.aistudio/sync-base/keep-local.json` and cleared automatically once pushed or removed).

### 3. Durable DBOS Workflow Orchestration, Discrete Author Streams & Chat Continuity (`sync-console/server/sessionDbos.ts`)
- Orchestrate workspace mutations, CI Check Run imports, conversation turns, and release/news watch scans through registered `@dbos-inc/dbos-sdk` workflows backed by unpooled Neon PostgreSQL (`dbos.*` system tables + `sync_console.session_events`):
  - `recordSessionEventWorkflow`: Persists full, untruncated `chat-turn`, `decision`, `discussion`, and `work` records (`summary` in `TEXT` plus structured `userPrompt`, `decisions`, `openQuestions`, and `assistantSummary` `JSONB` metadata with zero arbitrary character truncation) and serves compaction-recovery snapshots via `getSessionContextSnapshot` (`GET /api/admin/memory/session-context`, CLI `mem.py session-context`).
  - `recordSyncMutationWorkflow`: Updates `sync_console.workspace_heads` and appends structured audit records (`sync-push`, `sync-pull`, `sync-delete`, `merge`, `doc-save`, `lesson`).
  - `recordCiCheckRunsWorkflow`: Idempotently logs completed GitHub Actions CI/Deploy Check Runs on `main` (`ci-<sha8>-<slug>`) into shared session history without duplicating entries across status polls.
  - `runToolUpgradeWatchWorkflow`: Persists tracked tool/SDK release snapshots and creates actionable upgrade proposals whenever newer releases or release news appear.
- Resolve the active session author dynamically from explicit per-account `--author`, verified GitHub PAT account (`/user/emails`), or environment variables (`EXONOVEL_SESSION_AUTHOR` / `ADMIN_EMAIL` / `GIT_AUTHOR_EMAIL`, falling back cleanly to `workspace@sync.local`), isolating each account's writes to its own attributed stream inside centralized `sync_console.session_events` while allowing full cross-account visibility.

### 4. Event-Driven Dependabot Branch Cleanup (`.github/workflows/cleanup-dependabot.yml`)
- Remove `cleanup-dependabot-branches` from `.github/workflows/deploy.yml` so routine `main` deploys never spend runner minutes scanning `dependabot/*` refs.
- Handle orphaned Dependabot branch cleanup exclusively in `.github/workflows/cleanup-dependabot.yml` triggered on `pull_request_target: types: [closed]` (scoped to `github.actor == 'dependabot[bot]' || github.actor == 'dependabot'`), weekly schedule, and manual `workflow_dispatch`.

### 5. Real-Time Sync Console Event Stream (`sync-console/server/githubMonitor.ts`)
- Maintain one shared, authenticated Server-Sent Events channel (`GET /api/admin/github/events`) across both Sync Console tabs using streaming `fetch` with explicit `Cache-Control: no-cache, no-transform` and `X-Accel-Buffering: no` headers plus `25s` keepalive comments.
- Active monitoring polls remote `branch`, open `pulls`, and commit `checks` endpoints conditionally via `If-None-Match` ETags strictly while at least one client stream is subscribed, halting background timers automatically when all browser tabs disconnect.
- Local mutations and runtime workers emit typed SSE events (`event: update` for `branch`, `pulls`, `checks`, `pull`, `sync`, `merge`, `resolve-merge`, `gitignore`, `doc-edit`, `memory-lesson`, `session-event`, `tool-upgrade`, `tool-upgrade-proposal`, and `tool-upgrade-applied`; `event: memory` for bootstrap phases and weight download progress) to drive:
  - Immediate Git diff, pull request, merge status, and GitHub Actions CI/Deploy check-run updates across open operator tabs.
  - Real-time index rebuild, model weight transfer, and service health progress telemetry without manual polling.
  - Instant cross-account `Session Events` log appends, persisted lesson updates, and tool-upgrade proposal notifications when background scans or peer sessions write to Neon DBOS.
  - Live deployment commit parity confirmation and multi-operator awareness across shared workspaces.

### Consequences

- Collaborators sharing the same Neon PostgreSQL project work concurrently in isolated workspace baselines while relying directly on full-history blobless Git deletion checks (`--filter=blob:none`) instead of bespoke database tombstones to prevent accidentally resurrecting pruned files.
- Sync Console defers canonical diffing, three-way merging, and deletion history checks to native `git`, while DBOS preserves continuous blow-by-blow chat, decision, and operational history across container resets, context compactions, and collaborator accounts.
- Automated Dependabot branch removal runs only when a Dependabot pull request closes, on weekly cleanup, or when dispatched manually.
- Sync Console pushes remote Git/CI transitions, runtime indexing telemetry, tool-upgrade notices, and shared session events over one zero-idle-overhead SSE channel.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
