---
status: proposed
date: 2026-12-27
decision-makers: exosystemsnet@gmail.com
parent: ../002-data.md
related:
  - 001-neon.md
  - 006-rls-tenancy.md
  - 007-neon-failover.md
  - 008-key-pool.md
  - 009-backup-cutover.md
  - 010-peer-pool-sync.md
  - ../006-stack/004-provider-pool.md
supersedes-scope: "App-embedded DB pool governance, provider-pool reads/writes, quota polling, and peer rebalancing inside ExoNovel"
---

# 002-011. Remove Embedded DB Pool Management — Platform-Agnostic App Boundary

## Context and Problem Statement

ExoNovel currently embeds full database pool governance directly inside `crates/server/src/db.rs`:

* It connects directly to `exosystems_pool.sync_console.provider_pool` (`EXO_POOL_DB_URL`) and manages/writes `sync_console.provider_pool`, `sync_console.provider_pool_events`, and `sync_console.sibling_accounts`.
* It decrypts shared pool credentials using `EXO_POOL_KEY`.
* It calls Neon control-plane APIs across multiple organizations using `NEON_API_KEY*` secrets, evaluates compute/egress budget ratios, runs a 15-minute metadata refresh window, executes a 4-hour peer rebalance cycle, and quarantines/promotes database peers internally.

That logic predates ExoFactory acting as the central resource manager (see `002-007`, `002-010`, and `006-004`). Keeping resource governance inside ExoNovel creates four problems:

1. **Conflicted ownership:** Both ExoFactory and ExoNovel decide which database peer is healthy, exhausted, or active, risking split-brain decisions and duplicated failure modes.
2. **Tight platform coupling:** ExoNovel knows about internal ExoFactory/Sync Console schemas (`sync_console.*`), shared encryption keys (`EXO_POOL_KEY`), and multi-account provider APIs—none of which an ordinary application should know about.
3. **Avoidable latency and complexity:** Control-plane refreshes inside the app binary stalled live requests (~16.5 s) before being moved to the background, and expanded ExoNovel's credential surface to multi-org provider API keys.
4. **Harder onboarding for other apps and hosts:** If ExoNovel requires custom pool plumbing to run, it cannot serve as the reference template for a normal app deployed through ExoFactory or any standard PostgreSQL host.

## Decision Drivers

* ExoNovel must behave like a **normal, portable web application** that knows nothing more about ExoFactory than any newly created app.
* All database provisioning, quota monitoring, replication, peer readiness, failover election, and credential rotation belong in the **platform/infrastructure layer** (ExoFactory / ExoBackup), not in application code.
* ExoNovel must still preserve fast startup, PostgreSQL Row-Level Security isolation (`002-006`), serverless scale-to-zero behavior, and graceful handling of transient connection drops.
* Runtime secrets handed to ExoNovel must follow least privilege: only the credentials needed to serve user traffic.

## Considered Options

1. **Keep pool management inside ExoNovel (status quo, with background refresh):** Rejected. Leaves conflicted ownership, leaks platform schemas and multi-org keys into the app, and keeps ExoNovel special-cased rather than standard.
2. **Move all pool governance out to the platform layer; ExoNovel consumes standard environment configuration only (chosen):** Clean single-responsibility boundary; ExoNovel runs identically on ExoFactory, any PaaS, Docker, or local PostgreSQL.
3. **Replace embedded routing with an ExoFactory-specific SDK inside ExoNovel:** Rejected. Still couples ExoNovel specifically to ExoFactory instead of treating it like any other app.

## Decision Outcome

Chosen option: **Move all pool governance out to the platform layer; ExoNovel consumes standard environment configuration only.**

### 1. Application Boundary (What Stays in ExoNovel)

ExoNovel becomes a standard PostgreSQL-backed Rust + Leptos application:

* **Connection inputs (standard env vars only):**
  * `DATABASE_URL` — primary read/write PostgreSQL connection string.
  * `DATABASE_READ_URL` (optional) — read connection string; falls back to `DATABASE_URL` when unset.
  * `AUTH_BASE_URL` (optional) — external authentication endpoint (e.g. Better Auth) injected by the host.
* **Connection lifecycle:** Standard `sqlx::PgPool` with bounded max connections, idle connection timeout (allowing serverless Postgres to scale to zero naturally), and built-in reconnects on transient network drops. No synthetic `SELECT 1` keepalive pings.
* **Tenancy & data model:** Unchanged. All user/group isolation continues to enforce PostgreSQL Row-Level Security (`002-006`).
* **Health probe (`/api/health`):** Reports only application readiness, build identity, and simple database reachability. No provider-pool peer lists, quota ratios, Neon org metadata, or platform diagnostics.

### 2. Platform Boundary (What Leaves ExoNovel)

The following responsibilities move exclusively to the hosting/platform layer (ExoFactory / ExoBackup) and are removed from ExoNovel:

* All reads, writes, and DDL touching `sync_console.provider_pool`, `sync_console.provider_pool_events`, `sync_console.sibling_accounts`, or `exosystems_pool`.
* All references to `EXO_POOL_DB_URL`, `EXO_POOL_KEY`, `EXO_REBALANCE_INTERVAL_HOURS`, and multi-account `NEON_API_KEY*` secrets in the ExoNovel server binary.
* All Neon control-plane API polling, compute/egress budget calculations, 15-minute metadata refreshes, 4-hour peer rebalancing, exhaustion quarantine, and peer-to-peer parity checks.
* Any runtime awareness of ExoFactory, Sync Console, peer labels (`neon-eu-01`..`05`), or failover topology.

### 3. Failover & Rotation Contract (Zero App Awareness)

When the platform rotates credentials, promotes a replica, or fails over to another database peer, it interacts with ExoNovel identically to any off-the-shelf web application:

1. **Option A — Stable database proxy / virtual endpoint:** The platform points `DATABASE_URL` at a stable endpoint and switches the backend target transparently.
2. **Option B — Environment update + graceful reload/restart:** The platform updates `DATABASE_URL` (and `DATABASE_READ_URL` / `AUTH_BASE_URL` if changed) in the app's runtime environment and performs a standard rolling restart or zero-downtime process swap.

Neither option requires ExoNovel to import platform libraries, read platform tables, or hold provider management API keys.

## Consequences

* **Good:** Single source of truth for DB pool health, quotas, replication, and failover (ExoFactory).
* **Good:** Dramatically smaller attack surface—ExoNovel only holds its own active database connection string, never multi-org Neon API keys or shared pool encryption keys.
* **Good:** Eliminates control-plane latency spikes inside the application request path and removes thousands of lines of non-domain code from `crates/server/src/db.rs`.
* **Good:** ExoNovel becomes portable to any standard PostgreSQL host and serves as a clean blueprint for every future app managed by ExoFactory.
* **Bad / Trade-off:** Before removing app-side failover, the platform layer must reliably handle failover cutover (endpoint proxy or env update + graceful restart) including matching auth endpoints so user sign-in continues seamlessly during a switch.

## Migration Plan (After Approval — No Code Changes in This ADR)

1. **Platform readiness:** Confirm ExoFactory can provision, monitor, rebalance, and cut over ExoNovel's active database endpoint (and corresponding auth URL) externally without app participation.
2. **Simplify app DB layer:** Replace `DbRouter` discovery, Neon API polling, and rebalancing in `crates/server/src/db.rs` with standard `sqlx::PgPool` initialization from `DATABASE_URL` (+ optional `DATABASE_READ_URL` and `AUTH_BASE_URL`).
3. **Remove platform coupling:** Delete `sync_console.*` DDL/queries and `EXO_POOL_DB_URL` / `EXO_POOL_KEY` / `NEON_API_KEY*` / `EXO_REBALANCE_INTERVAL_HOURS` handling from `crates/server/`, `.env.example`, and production app env.
4. **Update related ADRs & tests:** Mark app-embedded pool governance clauses in `002-010` and `006-004` as superseded by platform-side management, and verify `/api/health`, RLS tests, and auth flows against a single plain `DATABASE_URL`.

## Confirmation

* `grep` across `crates/` finds zero references to `sync_console.provider_pool`, `exosystems_pool`, `EXO_POOL_DB_URL`, `EXO_POOL_KEY`, `NEON_API_KEY`, or `EXO_REBALANCE_INTERVAL_HOURS`.
* ExoNovel boots cleanly, passes all SSR/WASM/RLS CI checks, and serves `/api/health` and sign-in with only `DATABASE_URL` (plus optional `DATABASE_READ_URL` and `AUTH_BASE_URL`).
* ExoFactory can promote a new database peer and switch ExoNovel over externally with zero ExoNovel code changes.
