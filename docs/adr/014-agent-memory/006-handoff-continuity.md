# 014-006. Two-Level Document-First Checkpointing & Cross-Account Handoff Continuity

Date: 2026-12-18
Status: Accepted
Parent: [014-agent-memory](../014-agent-memory.md)
Related: [002-007](../../002-data/007-neon-failover.md), [014-001](001-opencode-verifier.md), [014-005](005-opencode-capture.md)

## Context

ExoNovel contributors switch across multiple AI Studio accounts sharing one centralized **Neon PostgreSQL** database (under active Primary/Backup failover routing defined in `002-007`), **DBOS** durable workflow history, **GitHub** remote state, and local **OpenCode** subagent delegation (`014-001`, `014-005`). When an AI Studio session hits usage or rate limits mid-task, two operational blind spots prevent seamless continuation from a sibling account:

1. **Orchestration-level post-completion logging**: Recording DBOS session events and updating architectural documentation only after implementation completes leaves interrupted in-flight work invisible to recovery snapshots (`session-context`), forcing a sibling session to reconstruct active intent from partial workspace files.
2. **Execution-level subagent opacity & Primary credential coupling**: Launching standalone **OpenCode** subagents without a pre-execution DBOS checkpoint leaves interrupted runs unrecorded until exit, while host readiness checks that inspect only Primary PostgreSQL environment variables fail to reflect Backup availability during failover.

## Options Considered

1. **End-of-turn summary synchronization**: Low overhead, but discards mid-task orchestration state and interrupted subagent execution trails whenever a session terminates unexpectedly.
2. **Two-level pre-execution DBOS checkpointing paired with real-time OpenCode step flushing and Backup-aware readiness**: Persists orchestration intent, documentation, and subagent execution state prior to and continuously during execution using shared DBOS tables and the append-only OpenCode outbox (`014-005`).

## Decision

Adopt **Option 2** across both the orchestration layer and the subagent execution layer:

1. **Orchestration-Level Document-First Checkpointing**: Before editing repository files, the parent session acquires temporary file-edit leases in `sync_console.file_leases`, writes a pre-execution `in_progress` checkpoint to `sync_console.session_events` with explicit author attribution, and updates governing ADRs before source changes proceed. Completion or failure updates that same `event_id` idempotently rather than creating orphaned work records.
2. **Handoff-Complete Compaction & Recovery Snapshots (`session-context`)**: Session recovery endpoints aggregate recent `chat-turn`/`decision`/`discussion` entries together with currently open `in_progress` or `blocked` work items, active file-edit leases across all contributor accounts, and recent captured OpenCode subagent sessions so any sibling account resumes with complete continuity.
3. **Execution-Level Subagent Step Tracking**: Subagent delegation writes an `in_progress` DBOS checkpoint prior to process launch, flushes SQLite `_exonovel_sync_outbox` changes via the OpenCode plugin across session creation, tool execution boundaries, compaction, status changes, errors, and idle transitions (`014-005`), and reconciles the parent checkpoint cleanly upon exit.
4. **Backup-Only Operational Self-Sufficiency**: Workspace authentication and persistence availability gates treat Primary and Backup Neon configuration variables symmetrically, keeping local tooling functional exclusively against Backup Neon without issuing SQL queries to a suspended or budget-exhausted Primary instance (`002-007`).
5. **Passwordless Sibling Workspace & Zero-Secret Control-Plane Onboarding (`exofactory.exosystems.net`)**:
   - Interactive `ADMIN_PASSCODE` workspace lock screens are retired completely. Sync Console security relies on strict AI Studio / loopback host isolation (`requireAiStudioEnvironment`), verified same-origin + `X-Requested-With: workspace-sync` CSRF guards on mutations, `HttpOnly; Secure; SameSite=None; Partitioned` session cookies, and shared database `file_leases` collision enforcement (`409 Conflict` when a sibling attempts to push a file locked by another contributor).
   - **ExoNovel** (`exonovel.exosystems.net`) is strictly an end-user application and hosts zero workspace onboarding, device-authorization, or secret-distribution endpoints. Control-plane onboarding belongs exclusively to **ExoFactory** (`EXOFACTORY_URL`, default `https://exofactory.exosystems.net`) backed by **ExoBackup** (`exosystems_pool.sync_console.provider_pool`).
   - Sibling accounts begin inside a blank AI Studio workspace by providing only the public GitHub repository URL (`https://github.com/exonomyapp/exonovel`). The workspace session clones/syncs the public repository locally and executes `scripts/memory/bootstrap_sibling.sh --author <session-email>`, using the shared `GITHUB_PAT` retrieved during onboarding for pushes while retaining strict per-account attribution (`EXONOVEL_SESSION_AUTHOR`) in DBOS `session_events` and `file_leases`.
   - **ExoFactory** (`https://exofactory.exosystems.net`, `/opt/exofactory/app/server.ts`, backed by **ExoBackup** `pool_coordinator.mjs` on `127.0.0.1:3890` and `sync_console.workspace_device_codes`) serves sibling onboarding via dual authorization without manual environment pasting:
     1. **Browser-Approved RFC 8628 Device Flow**: `bootstrap_sibling.sh` and Sync Console request a short-lived user code (`POST ${EXOFACTORY_URL}/api/cms/device-auth/start`; SHA-256 hashed `deviceCode`, 10-minute expiry, per-IP rate limit), the owner approves or denies it inside an authenticated **ExoFactory** session (`/device-authorize` with HMAC CSRF token and contextual host/account display), and the workspace exchanges the approved grant once (`POST ${EXOFACTORY_URL}/api/cms/device-auth/exchange`; atomic `'approved' -> 'consumed'` transition).
     2. **Headless Service Bootstrap Token (`POST ${EXOFACTORY_URL}/api/cms/sibling-bootstrap`)**: Non-interactive automation authenticates in constant time using `EXOFACTORY_SERVICE_TOKEN` (stored strictly in `/etc/exofactory/env`).
   - Both flows pull active writer/peer metadata, shared `EXO_POOL_KEY`, shared `GITHUB_PAT`, and healthy inference keys from encrypted `sync_console.provider_pool` (explicitly excluding `EXOFACTORY_SERVICE_TOKEN`, `FACTORY_REMOTE_TOKEN`, `POOL_COORDINATOR_TOKEN`, and server-local loopback `EXO_POOL_DB_URL`), write mode-`0600` `.env.local`, configure OpenCode and local MCP bridges, register the contributor in `sync_console.sibling_accounts`, activate Sync Console (`EXONOVEL_SESSION_AUTHOR`), and immediately hydrate cross-account leases and `in_progress` checkpoints.
   - Sync Console displays the sibling onboarding banner strictly when database access or GitHub access is missing (`!hasDb || !hasGithub`); an already-connected workspace never displays onboarding prompts solely because an optional author email variable is unset.
   - Sync Console persists theme preference (`light`/`dark`) immediately in browser `localStorage` (`sync_console_theme`) with an inline pre-paint script in `index.html` to eliminate flash-of-light-theme and preserve user choice even when remote database storage is unavailable or sleeping, while continuing best-effort background synchronization to `sync_console.settings`.
6. **Three-Layer Mechanical Enforcement of Checkpointing & Memory-First Continuity**:
   - **Layer 1 — Sync Console Push Gate (`POST /api/admin/github/sync`)**: Before publishing workspace edits to GitHub, Sync Console verifies that the active contributor has recorded a recent DBOS checkpoint (`in_progress` or `completed` in `sync_console.session_events` within the last 12 hours) and that `.local/pending-commit.json` exists with a non-empty commit title and summary, returning HTTP `412` with the exact missing requirement otherwise.
   - **Layer 2 — Resume Checklist Banner (`mem.py session-context`)**: Every recovery snapshot prepends a compact `startChecklist` summary (`checkpoint`, `activeLeases`, `recentOpencode`) so fresh or post-compaction sessions immediately identify missing pre-edit checkpoints or unclaimed leases before editing repository files.
   - **Layer 3 — GitHub Actions Governance Verification (`.github/workflows/governance-check.yml`)**: A fast read-only workflow check executes on pushes and pull requests modifying `crates/` or `sync-console/`, verifying that changes include either a matching `docs/adr/` documentation update or a valid Conventional Commit summary (`feat`, `fix`, `docs`, `refactor`, `chore`, `ci`, `perf`, `test`) so enforcement holds across every contributor workspace.

## GitHub Actions Secret Inventory & Sibling Workspace Rationale

GitHub Actions Secrets on `exonomyapp/exonovel` are strictly write-only and exist to configure production deployments on `https://exonovel.exosystems.net`. Sibling AI Studio workspaces do not read values directly from GitHub Actions; authorized workspaces receive only the active runtime subset from **ExoFactory** (`https://exofactory.exosystems.net`) backed by encrypted **ExoBackup** `exosystems_pool.sync_console.provider_pool`.

- **Deployment-Only (never sent to sibling workspaces)**:
  - `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_KEY`: SSH deployment target and scoped key used strictly by GitHub Actions to publish releases and docs to the production server.
- **Shared Sync & Memory Infrastructure (delivered to sibling workspaces via ExoFactory)**:
  - `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `DATABASE_URL_BACKUP`, `DATABASE_URL_BACKUP_UNPOOLED`: Pooled and direct PostgreSQL 18 connection strings for shared DBOS checkpoints, `file_leases`, `session_events`, Sync Console UI preferences (`sync_console.settings`), and `sync_console.provider_pool`.
  - `EXO_POOL_KEY`: Single shared 64-character master key aligned to **ExoBackup**'s canonical key (`sha256_12: ba0ed56c6647`; value never stored in Git), provisioned across `/etc/exosystems/coordinator.env`, `/etc/exofactory/env`, `/opt/exonovel/env`, and `exonomyapp/exonovel` GitHub Actions Secrets to encrypt and decrypt credentials stored inside `exosystems_pool.sync_console.provider_pool` (**ExoBackup**) and peer `sync_console.provider_pool` registries. The retired `EXONOVEL_POOL_KEY` secret has been deleted from GitHub Actions Secrets and scrubbed from production `/opt/exonovel/env`.
  - `EXO_POOL_DB_URL`: Server-local PostgreSQL URI pointing over encrypted SSH tunnel `exosystems-pool-tunnel.service` (`127.0.0.1:5439 -> ExoBackup:5432`) to **ExoBackup** `exosystems_pool` using least-privilege read-only role `exo_pool_ro` (`scram-sha-256`). Stored in `/opt/exonovel/env`, `/etc/exofactory/env`, and `exonomyapp/exonovel` GitHub Actions Secrets; excluded from remote sibling workspace payloads.
  - `EXONOVEL_GITHUB_PAT` (exported to runtime as `GITHUB_PAT`): Shared repository credential allowing any sibling workspace to push code and inspect CI on `exonomyapp/exonovel` without inviting every contributor account individually as a GitHub collaborator.
- **Provider Management & Optional Runtime Services (delivered when active in pool)**:
  - `NEON_API_KEY`, `NEON_API_KEY_BACKUP` *(legacy role-bound naming pending pool-neutral rename)*, `NEON_EU_03` *(maps to canonical pool node `neon-eu-03` / `wild-bird-15214951`, encrypted and backfilled into `exosystems_pool.sync_console.provider_pool`)*, `NEON_EU_04` *(maps to canonical pool node `neon-eu-04` / `proud-queen-68375779`; `secret_ref = 'env:NEON_EU_04'`, no stored API key currently present on **ExoBackup**, **ExoFactory**, or **ExoNovel**)*: Neon management API keys used by the unified DB pool to inspect quota metadata, detect recovery, and provision PostgreSQL 18 peers without issuing SQL wakeups.
  - `BREVO_SMTP_KEY`: Transactional email relay credential used by ExoNovel and Neon Auth verification flows.
  - `GOOGLE_OAUTH_CLIENT_SECRET`: Google OAuth 2.0 web client secret for connected-app and administrator sign-in flows.
  - `GEMINI_API_KEY`: Optional server-side model API key injected when configured.
- **Control-Plane Only / Excluded from ExoNovel**:
  - `EXOFACTORY_SERVICE_TOKEN` / `EXOFACTORY_URL`: Managed strictly by **ExoFactory** (`exofactory.exosystems.net`) for headless workspace onboarding. The retired `EXONOVEL_HUB_TOKEN` secret is removed from **ExoNovel** deployments and GitHub Actions Secrets.
  - `ADMIN_PASSCODE`: Retired and removed on every deployment.
  - `ALIBABA_PEM` *(legacy secret label for **ExoBackup** host administration)*, `EXOFACTORY_ROOT`: Infrastructure root credentials reserved strictly for host administration outside CI and sibling workspaces.

## Consequences

- Sibling accounts inspecting `session-context` immediately observe interrupted `in_progress` parent tasks, active edit locks, updated architectural decisions, and partial OpenCode tool/message transcripts stored in the active pool database.
- Dual-Neon failover continuity extends across workspace authentication checks without introducing polling timers or Primary wakeups.
- **ExoNovel** remains strictly an application with zero hub/control-plane endpoints; cross-app credential distribution and sibling onboarding belong exclusively to **ExoFactory** and **ExoBackup**.
- Onboarding an additional sibling account uses **ExoFactory** authorization backed by `EXO_POOL_KEY` rather than manual secret-by-secret duplication across containers, while zero secrets are stored in Git.
