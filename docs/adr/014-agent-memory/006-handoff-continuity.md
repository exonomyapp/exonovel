---
status: accepted
date: 2026-12-21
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

ExoNovel contributors work across multiple AI Studio accounts sharing one active PostgreSQL peer from the unified pool (`002-010`), DBOS durable workflow history, GitHub remote state, and local OpenCode subagents (`014-001`, `014-005`). When a session hits rate or usage limits mid-task, post-completion-only logging and opaque subagent runs leave in-flight intent invisible to sibling accounts. In addition, newly created blank workspaces require automated, passwordless onboarding through ExoFactory without placing control-plane responsibilities inside the ExoNovel application or storing workspace UI preferences in browser storage.

## Decision Drivers

* Mid-task interruptions must leave active intent, edit leases, and subagent progress recoverable from any sibling account.
* All Sync Console preferences (visible and invisible, including theme and panel collapse state) must persist strictly server-side in PostgreSQL (`sync_console.settings`) so state follows the contributor across machines and accounts.
* Blank workspaces must connect to the active pool database and shared GitHub credentials via ExoFactory without pasting secrets manually.
* ExoNovel must remain strictly an end-user application with zero hub or credential-distribution endpoints.
* Status bars and telemetry clocks must remain compact and free of redundant `AM`/`PM` markers so dense time-series bars stay readable.

## Considered Options

* **End-of-turn summary logging with browser-local UI state**
* **Two-level pre-execution DBOS checkpointing, server-side-only Sync Console preferences, and ExoFactory device-flow onboarding**

## Decision Outcome

Chosen option: **Two-level pre-execution DBOS checkpointing, server-side-only Sync Console preferences, and ExoFactory device-flow onboarding**, because it guarantees cross-account continuity for both work state and workspace ergonomics without coupling UI settings to any single browser or treating ExoNovel as a control-plane hub.

### Architectural Rules

1. **Document-First Checkpointing**: Before editing repository files, the parent session acquires temporary leases in `sync_console.file_leases`, writes an `in_progress` checkpoint to `sync_console.session_events` with explicit author attribution (`EXONOVEL_SESSION_AUTHOR`), and updates governing ADRs and documentation before modifying code. Completion or failure updates the same `event_id` idempotently.
2. **Handoff-Complete Recovery Snapshots (`session-context`)**: Recovery endpoints aggregate recent `chat-turn`, `decision`, and `discussion` records, open `in_progress`/`blocked` work items, active `file_leases` across all contributor accounts, and captured OpenCode subagent sessions.
3. **Subagent Step Capture**: OpenCode runs write a pre-execution `in_progress` DBOS checkpoint, flush `_exonovel_sync_outbox` changes across lifecycle transitions (`014-005`), and reconcile the parent checkpoint on exit.
4. **Pool-Agnostic Availability**: Workspace persistence checks treat any healthy configured database peer in the unified pool (`002-010`) symmetrically without hardcoding fixed Primary/Backup roles.
5. **Passwordless Sibling Workspace Onboarding via ExoFactory**:
   * Interactive `ADMIN_PASSCODE` lock screens are not used. Sync Console restricts access to AI Studio / loopback hosts, enforces same-origin plus `X-Requested-With: workspace-sync` CSRF checks, issues `HttpOnly; Secure; SameSite=None; Partitioned` session cookies, and blocks concurrent pushes on leased files (`409 Conflict`).
   * **ExoFactory** (`EXOFACTORY_URL`, backed by the encrypted coordinator registry) serves sibling onboarding via browser-approved RFC 8628 device authorization (`/device-authorize`) and constant-time headless token authorization (`POST /api/cms/sibling-bootstrap` with `EXOFACTORY_SERVICE_TOKEN`).
   * Onboarding delivers only allowlisted runtime credentials (active pool database connection, shared `EXO_POOL_KEY`, shared `GITHUB_PAT`, and active inference keys) into gitignored mode-`0600` `.env.local`, excluding server-local tunnel URLs and host control-plane tokens.
   * Sync Console displays the ExoFactory onboarding banner solely when database access or GitHub access is absent (`!hasDb || !hasGithub`). Operator usage instructions reside in [docs/ops/workspace-onboarding.md](../../ops/workspace-onboarding.md).
6. **Server-Side-Only Sync Console Preferences (`002-004`)**:
   * Theme (`light`/`dark`), active tabs, expanded/collapsed panel states, split-pane ratios, and time-window selections persist exclusively in PostgreSQL `sync_console.settings` via `/api/workspace/ui-prefs`.
   * Browser `localStorage` is prohibited for Sync Console UI preferences so appearance and layout remain identical across devices and accounts.
   * When a persistence request fails (for example due to quota exhaustion or missing database access), the workspace must route to a healthy peer or surface the backend error rather than falling back silently to browser storage.
7. **Compact Sync Console Telemetry & Status Row Interaction**:
   * All Sync Console clock timestamps use compact 24-hour formatting (`hour12: false`) without `AM`/`PM` suffixes so dense latency charts and status bars expose more timestamps visually.
   * Repository/live status summary rows display the compact check timestamp immediately to the left of the `Open` link and toggle expand/collapse on row click without a redundant `Collapse` button.
8. **Three-Layer Enforcement**:
   * **Push Gate** (`POST /api/admin/github/sync`): requires a recent DBOS checkpoint (within 12 hours) and non-empty `.local/pending-commit.json` (HTTP `412` when absent).
   * **Resume Checklist** (`mem.py session-context`): prepends `startChecklist` (`checkpoint`, `activeLeases`, `recentOpencode`).
   * **CI Governance** (`.github/workflows/governance-check.yml`): verifies pushes and pull requests affecting `crates/` or `sync-console/` carry either a `docs/adr/` update or a valid Conventional Commit summary.

### Consequences

* Good, because sibling accounts recover active intent, leases, and subagent transcripts directly from the shared active pool database.
* Good, because Sync Console theme, panel states, and layout stay identical across every workstation and account without browser-local drift.
* Good, because ExoNovel remains strictly an application while ExoFactory manages sibling workspace authorization.
* Bad, because an unconfigured blank workspace requires an initial ExoFactory approval or service-token bootstrap before server-side settings and telemetry load.

### Confirmation

* Verified via `POST /api/admin/github/sync` gate checks, `PATCH /api/workspace/ui-prefs` persistence tests against a healthy PostgreSQL pool peer, `GET /api/admin/memory/tool-upgrades` population checks, and live ExoFactory device-flow endpoint checks.
