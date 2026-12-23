---
status: accepted
date: 2026-12-21
decision-makers: ExoNovel Architecture
parent: ../014-agent-memory.md
related:
  - ../../002-data/004-db-prefs.md
  - ../../002-data/010-peer-pool-sync.md
  - ../../006-stack/004-provider-pool.md
  - 001-opencode-verifier.md
  - 005-opencode-capture.md
---

# 014-006. Two-Level Document-First Checkpointing & Cross-Account Handoff Continuity

## Context and Problem Statement

ExoNovel contributors switch across multiple AI Studio accounts sharing one active PostgreSQL peer from the unified pool (`002-010`), DBOS durable workflow history, GitHub remote state, and local OpenCode subagents (`014-001`, `014-005`). When a session hits usage or rate limits mid-task, post-completion-only logging and opaque subagent runs leave in-flight intent invisible to sibling accounts. Fresh blank workspaces also need automated onboarding through ExoFactory without placing control-plane responsibilities inside the ExoNovel application or storing Sync Console preferences in browser storage.

## Decision Drivers

* Mid-task interruptions must leave active intent, edit leases, and subagent progress recoverable from any sibling account.
* All Sync Console preferences (visible and invisible, including theme and panel collapse state) must persist strictly server-side in PostgreSQL (`sync_console.settings`) so state follows the contributor across every workstation and account.
* Blank workspaces must never require manual secret pasting or manual email entry during onboarding when the session already exposes the signed-in account email.
* ExoNovel must remain strictly an end-user application with zero hub or credential-distribution endpoints.
* Status bars and telemetry clocks must remain compact (`hour12: false`, no `AM`/`PM`) so dense time-series bars stay readable.

## Considered Options

* **End-of-turn summary logging with browser-local UI state**
* **Two-level pre-execution DBOS checkpointing, server-side-only Sync Console preferences, and ExoFactory device-flow onboarding**

## Decision Outcome

Chosen option: **Two-level pre-execution DBOS checkpointing, server-side-only Sync Console preferences, and ExoFactory device-flow onboarding**, because it guarantees cross-account continuity for both work state and workspace ergonomics without coupling UI settings to any single browser or treating ExoNovel as a control-plane hub.

### 1. Document-First Checkpointing & Handoff Snapshots

* Before editing repository files, the parent session acquires temporary leases in `sync_console.file_leases`, writes an `in_progress` checkpoint to `sync_console.session_events` with explicit author attribution (`EXONOVEL_SESSION_AUTHOR`), and updates governing ADRs and documentation before code edits proceed. Completion or failure updates the same `event_id` idempotently.
* Recovery snapshots (`mem.py session-context`) aggregate recent `chat-turn`, `decision`, and `discussion` records, open `in_progress`/`blocked` work items, active `file_leases` across all contributor accounts, and captured OpenCode subagent sessions.
* OpenCode runs write a pre-execution `in_progress` DBOS checkpoint, flush `_exonovel_sync_outbox` changes across lifecycle transitions (`014-005`), and reconcile the parent checkpoint on exit.
* Workspace persistence checks treat any healthy configured database peer in the unified pool (`002-010`) symmetrically without fixed Primary/Backup role assumptions.

### 2. Passwordless Sibling Workspace Onboarding (`exofactory.exosystems.net`)

* Interactive `ADMIN_PASSCODE` lock screens are not used. Sync Console security relies on AI Studio / loopback host isolation (`requireAiStudioEnvironment`), same-origin plus `X-Requested-With: workspace-sync` CSRF guards, `HttpOnly; Secure; SameSite=None; Partitioned` session cookies, and shared database `file_leases` conflict enforcement (`409 Conflict`).
* **ExoNovel** (`https://exonovel.exosystems.net`) hosts zero workspace onboarding, device-authorization, or secret-distribution endpoints. Control-plane onboarding belongs exclusively to **ExoFactory** (`EXOFACTORY_URL`, `/opt/exofactory/app/server.ts`, backed by `pool_coordinator.mjs` on `127.0.0.1:3890` and `sync_console.workspace_device_codes`).
* Because GitHub Actions Secrets on a public repository (`https://github.com/exonomyapp/exonovel`) are strictly write-only and cannot be read back through GitHub's API, cloning the repository URL alone cannot deliver runtime credentials. Onboarding therefore fetches only the allowlisted runtime subset from **ExoFactory**:
  1. **Browser-Approved RFC 8628 Device Flow** (`POST /api/cms/device-auth/start`, `/device-authorize`, `POST /api/cms/device-auth/exchange`; SHA-256 hashed `deviceCode`, 10-minute expiry, atomic `'approved' -> 'consumed'` transition): single confirmation protecting live database credentials from untrusted public clones.
  2. **Headless Service Bootstrap Token** (`POST /api/cms/sibling-bootstrap`, constant-time `x-exofactory-token` header matching `/etc/exofactory/env` `EXOFACTORY_SERVICE_TOKEN`): non-interactive automation path.
* Onboarding writes mode-`0600` gitignored `.env.local`, registers the contributor in `sync_console.sibling_accounts`, and explicitly excludes host-only infrastructure tokens (`EXOFACTORY_SERVICE_TOKEN`, `POOL_COORDINATOR_TOKEN`, `EXO_POOL_DB_URL`). `EXOFACT_ADMIN` is strictly server-side (never exposed to browser JavaScript or Git) and accepted only when explicitly provisioned via operator secrets or an owner-approved bootstrap payload.
* Agents supply the signed-in account email automatically without asking the owner to type it. Sync Console displays the onboarding banner solely when database access or GitHub access is absent (`!hasDb || !hasGithub`).

### 3. Server-Side-Only Sync Console Preferences (`002-004`)

* Theme (`light`/`dark`), active tabs, expanded/collapsed panel states, split-pane ratios, and time-window selections persist exclusively in PostgreSQL `sync_console.settings` via `/api/workspace/ui-prefs`.
* Browser `localStorage` is prohibited for Sync Console preferences so appearance and layout remain identical across devices and accounts.
* Backend persistence failures must route to a healthy peer or surface the real error rather than falling back silently to browser storage.

### 4. Compact Telemetry & Row-Click Status Controls

* Sync Console clock timestamps use compact 24-hour formatting (`hour12: false`) with zero `AM`/`PM` suffixes so dense latency charts and status bars expose more timestamps visually.
* Repository/live status summary rows show the compact check timestamp immediately to the left of `Open` and toggle expand/collapse on full-row click without a redundant `Collapse` button.

### 5. Three-Layer Enforcement

* **Push Gate** (`POST /api/admin/github/sync`): requires a recent DBOS checkpoint (within 12 hours) and non-empty `.local/pending-commit.json` (HTTP `412` otherwise).
* **Resume Checklist** (`mem.py session-context`): prepends `startChecklist` (`checkpoint`, `activeLeases`, `recentOpencode`).
* **CI Governance** (`.github/workflows/governance-check.yml`): verifies pushes and pull requests affecting `crates/` or `sync-console/` carry either a `docs/adr/` update or a valid Conventional Commit prefix (`feat`, `fix`, `docs`, `refactor`, `chore`, `ci`, `perf`, `test`).

### Consequences

* Good, because sibling accounts recover active intent, leases, and subagent transcripts directly from the shared active pool database.
* Good, because Sync Console theme, panel states, and layout stay identical across every workstation and account without browser-local drift.
* Good, because ExoNovel remains strictly an application while ExoFactory manages sibling workspace authorization.
* Bad, because GitHub Actions Secrets are write-only, so a brand-new blank container on a public repository still requires one initial ExoFactory authorization before credentials populate locally.

### Confirmation

* Verified via `POST /api/admin/github/sync` gate checks, `PATCH /api/workspace/ui-prefs` persistence tests against a healthy PostgreSQL pool peer, `GET /api/admin/memory/tool-upgrades` population checks, and live ExoFactory device-flow checks.

## More Information

* Full secret inventory (deploy-only, shared runtime, and excluded host-only secrets) resides in [docs/ops/pool-operations.md](../../ops/pool-operations.md).
* Operator guide for fresh workspaces resides in [docs/ops/workspace-onboarding.md](../../ops/workspace-onboarding.md).
