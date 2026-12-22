---
status: proposed
date: 2026-12-22
decision-makers: ExoNovel Architecture
related:
  - 002-data/010-peer-pool-sync.md
  - 006-stack/004-provider-pool.md
  - 014-agent-memory/006-handoff-continuity.md
---

# 018. Standalone Repo-Agnostic Sync Console, Three-Tab Layout & Domain-Scoped Erasure

## Context and Problem Statement

Sync Console currently lives inside `exonomyapp/exonovel` (`sync-console/`) and mixes two distinct audiences: day-to-day repository developers (code diffs, GitHub sync, docs, architecture map, lessons, sessions) and infrastructure/service operators (provider pool management, index/decision history logs, upstream tool upgrade monitors, and raw live query benches). Coupling Sync Console inside the application repository also forces every new project repository to duplicate Sync Console's code instead of simply pasting a GitHub URL into a standalone, repo-agnostic environment backed by ExoFactory-managed services.

Furthermore, unbinding or removing a repository from Sync Console must erase every repository-specific trace across Sync Console and ExoFactory services without touching shared global provider credentials or other repositories.

## Decision Drivers

* Extract Sync Console into a standalone, reusable template repository (`exosystemsnet/sync-console`) so application repositories contain only their own application code and documentation.
* Keep the user interface focused with exactly three top-level tabs: **Code**, **Memory**, and **Providers**.
* Separate developer-centric memory workflows from operator-centric service diagnostics and pool administration.
* Support a strict **bind-once** repository lifecycle inside **Code** (assign via URL, never edit in place, delete to completely erase and return to unbound state).
* Guarantee complete, leak-free erasure of all repository traces—including scoped logs and session history—via isolated logical domains inside ExoFactory services.
* Preserve zero-manual-secret operation for configured sessions and honest single-confirmation trust for brand-new blank containers referencing public repositories.

## Considered Options

* **Keep Sync Console embedded inside each project repository with editable remote targets**
* **Standalone Sync Console repository with three role-aligned tabs, immutable bind-once URL assignment, and `repo_domain`-scoped cascading erasure**

## Decision Outcome

Chosen option: **Standalone Sync Console repository with three role-aligned tabs, immutable bind-once URL assignment, and `repo_domain`-scoped cascading erasure**, because it decouples developer tooling from individual application repos, keeps developer views free of operator noise, and makes complete repo deletion atomic and deterministic.

### 1. Standalone Repository Segregation (`exosystemsnet/sync-console`)

* Sync Console's frontend (`sync-console/src/`), backend (`sync-console/server/`), memory orchestration scripts (`scripts/memory/`), and standalone build/entry configuration move into a dedicated repository (`exosystemsnet/sync-console`) managed under the `exosystemsnet` GitHub account.
* Opening the standalone Sync Console repository in a fresh AI Studio session boots immediately with ExoFactory-backed **Memory** and **Providers** capabilities wired and ready, while recognizing that no target repository is bound yet.
* Application repositories (such as `exonomyapp/exonovel`) remain pure product codebases managed *by* Sync Console rather than bundling Sync Console source files.
* Migration executes in safe phases without interrupting active workspaces:
  1. Provision and verify the standalone `exosystemsnet/sync-console` repository from the current codebase.
  2. Configure ExoFactory recognition for standalone Sync Console workspaces and `repo_domain` registration.
  3. Validate binding `https://github.com/exonomyapp/exonovel` inside standalone Sync Console against live DBOS, pool, docs, and GitHub sync flows.
  4. Cut active workspaces over to `exosystemsnet/sync-console`.
  5. Remove embedded `sync-console/` files from `exonomyapp/exonovel` only after cutover verification passes.

### 2. Three-Tab Layout & Operator vs. Developer Tooling Separation

Rename and consolidate top-level navigation to three tabs:

* **Code** (replaces `"Inspect differences against..."`):
  * When unbound: displays a single GitHub repository URL input at the top of the tab.
  * When bound: collapses the URL input completely, displays the bound repository name inside the clickable top status row directly after the check timestamp and **Open** link, and renders a **Delete** icon beside the repository name.
  * Houses diff review, conflict resolution, commit drafting, push gating, branch/PR inspection, and live site probes for the bound repository.
* **Memory** (replaces `"Memory Tooling"`):
  * Strictly developer-focused views supporting active work in the bound repository: Active Knowledge/Symbol Service summary, Architecture Map, Indexed Docs reader/editor (including ADRs, guides, `ops`, skills, architecture, testing), Cross-Account Lessons, and Session Events & File Leases.
* **Providers** (replaces `"Provider & DB Pool"`):
  * Operator and support-service administration views shared across managed repositories:
    * Unified Provider & DB Pool registry (databases, inference keys, email, OAuth, repo tokens, gateway tokens) with icon-only category/health/brand rows.
    * **Index & Decision Operations History** (moved from **Memory**, because indexing telemetry belongs to service operators managing Sync Console/ExoFactory backends rather than coders).
    * **Monitored Tools & Auto-Proposed Upgrades** (moved from **Memory**, because upstream toolchain auditing manages shared platform infrastructure rather than per-feature coding).
    * **Decision & Live Query Bench** (moved from **Memory**, because raw Cypher/decision-model query diagnostics serve platform operators tuning ExoFactory support services rather than developers reading/editing code).

### 3. Bind-Once Immutable Assignment & Complete Erasure

* A Sync Console instance binds to **at most one** repository URL at a time. Editing or swapping the assigned repository URL in place is prohibited to prevent cross-repository contamination of baselines, leases, graphs, or transcripts.
* Deleting the binding via the **Delete** icon beside the repository name executes a single confirmed **Delete & Purge** workflow that:
  1. Drops the repository's logical domain across every ExoFactory/Sync Console service (see Section 4).
  2. Clears local workspace clones, `.aistudio/sync-base`, `.local/pending-commit.json`, local LadybugDB graph files, local OpenCode SQLite caches, and repo-scoped runtime settings.
  3. Returns **Code** immediately to its clean unbound state awaiting the next repository URL.

### 4. Logical Domain Segregation (`repo_domain`) Inside ExoFactory Services

Using distinct logical domains per repository is simpler, safer, and easier to audit than manually hunting rows by URL across unrelated logs:

* **Root Domain Registry**: Create `sync_console.repo_domains` (`repo_id` UUID PK, `repo_slug` unique normalized `owner/repo`, `repo_url`, `created_at`, `created_by`).
* **PostgreSQL Cascading Isolation + Batched Erasure**:
  * Every repo-scoped table carries `repo_id UUID NOT NULL REFERENCES sync_console.repo_domains(repo_id) ON DELETE CASCADE` with a dedicated `btree (repo_id)` index and restrictive RLS policy (`SET LOCAL app.current_repo_id = '<uuid>'`):
    * `sync_console.baselines`
    * `sync_console.settings` (repo-scoped UI state such as selected doc path and crate)
    * `sync_console.file_leases`
    * `sync_console.session_events` (including repo-scoped operational and handoff history)
    * `sync_console.opencode_sessions` / `sync_console.opencode_messages`
    * `sync_console.memory_op_events` (index/decision logs generated for that repo)
    * `sync_console.lessons` (repo-scoped lessons)
  * **Complete Hard Erasure**: Purging a repo deletes child chunks in bounded batches (avoiding long locks or noisy-neighbor contention on active peers), deletes the `sync_console.repo_domains` root row (zero residual FK rows, zero soft-delete tombstones, zero repo-identifying log entries), and schedules targeted `VACUUM ANALYZE` on affected tables.
  * **Shared Global Domain (Preserved on Repo Delete)**: `sync_console.provider_pool`, `sync_console.provider_pool_events`, `sync_console.sibling_accounts`, `sync_console.workspace_device_codes`, and global Sync Console appearance preferences (`theme`, `activeTab`) stay outside `repo_domains` so deleting one project never destroys shared infrastructure credentials or account settings.
* **Per-Repo Filesystem & Graph Isolation**:
  * Local and coordinator artifacts isolate strictly under `<EXONOVEL_MEMORY_ROOT>/domains/<repo_slug_hash>/` (LadybugDB graph directory, codebase-memory index, OpenCode outbox/transcripts). Deleting the repo removes the entire directory in one atomic `rm -rf` operation.
* **Zero Cross-Repo Log Leakage**:
  * Operational log writers tag repo-specific entries strictly inside the repo's own domain store rather than global audit tables, ensuring deleting `repo_domains` leaves zero lingering trace of the deleted repository in logs, events, or UI views.

### 5. Onboarding Trust Boundary for Blank Workspaces

* Because GitHub Actions Secrets on public repositories are write-only and cannot be retrieved via GitHub's API, a public repository URL alone cannot authenticate an unknown container to ExoFactory without risking credential theft.
* **Two clean modes**:
  * **Registered/Pre-seeded session**: When the AI Studio environment or agent already holds a valid ExoFactory token (or account-level service secret), binding and service wiring execute automatically with zero clicks and zero manual email entry.
  * **Brand-new untrusted blank session**: Requires exactly **one** owner confirmation inside an authenticated ExoFactory session before releasing runtime pool credentials. Once approved, Sync Console persists the connection and automates all subsequent steps without further prompts.

### Consequences

* Good, because application repositories stay clean and lightweight without duplicating Sync Console code.
* Good, because **Code** and **Memory** stay focused on software delivery while **Providers** centralizes all operator diagnostics, tool upgrade monitors, query benches, and credential pools.
* Good, because logical `repo_domain` segregation turns full repository erasure (including logs, leases, transcripts, and graphs) into one deterministic purge with zero cross-repo leakage.
* Good, because bind-once immutability prevents accidental mixing of baselines, leases, or commits between two repositories.
* Bad, because deleting a bound repository is intentionally irreversible for all repo-scoped history and logs (only the GitHub repository itself remains untouched).
* Bad, because separating global vs. repo-scoped tables requires a schema migration and batched erasure worker before multi-repo production rollout.

### Confirmation

* Verified by confirming migration of `sync_console.repo_domains`, RLS isolation tests across two synthetic repo domains, complete zero-row verification after `Delete & Purge` (including `memory_op_events`, `session_events`, and filesystem graph directory), and end-to-end binding of `https://github.com/exonomyapp/exonovel` inside the standalone `exosystemsnet/sync-console` workspace.

## More Information

* Related active decisions: [002-010](002-data/010-peer-pool-sync.md), [006-004](006-stack/004-provider-pool.md), and [014-006](014-agent-memory/006-handoff-continuity.md).
* Live database peer status and secret distribution rules reside in [docs/ops/pool-operations.md](../ops/pool-operations.md).
