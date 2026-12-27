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
supersedes-scope: "App-embedded DB pool governance, read/write peer routing, provider-pool reads/writes, quota polling, and direct vendor-endpoint exposure inside ExoNovel"
---

# 002-011. Remove Embedded DB Pool Management — ExoFactory Service-Abstraction Boundary

## Context and Problem Statement

ExoNovel currently embeds infrastructure governance directly inside `crates/server/src/db.rs`:

* It connects directly to `exosystems_pool.sync_console.provider_pool` (`EXO_POOL_DB_URL`) and reads/writes `sync_console.provider_pool`, `sync_console.provider_pool_events`, and `sync_console.sibling_accounts`.
* It decrypts shared pool credentials using `EXO_POOL_KEY`.
* It polls Neon control-plane APIs across multiple organizations using `NEON_API_KEY*` secrets, evaluates compute/egress budget ratios, runs a 15-minute metadata refresh loop, executes a 4-hour peer rebalance cycle, and maintains `writer_pool()` / `reader_pool()` peer selection plus `active_auth_endpoints()` routing.

That design predates ExoFactory acting as the central application development support platform (see `002-007`, `002-010`, and `006-004`). Even exposing a raw active Neon database URL or Neon Better Auth URL to ExoNovel leaks ExoFactory's *internal organs*—vendor identity, hostnames, failover topology, and credential layout.

## Decision Drivers

* ExoNovel must be a **normal ExoFactory-supported application** that speaks **ExoFactory's service vocabulary**, not vendor internals (Neon, PostgreSQL pool peers, backup hosts, or `sync_console.*` tables).
* All resource provisioning, quota tracking, replication, peer readiness, read-scaling, failover election, backup, and secret rotation live **exclusively** inside ExoFactory.
* Remove `reader_pool()` / multi-peer read-routing concepts from ExoNovel; ExoNovel never needed a separate `read` URL outside the legacy dual-Neon router.
* Keep a crisp distinction between **operator sign-in** (GitHub sign-in used by Sync Console and ExoFactory) and **end-user identity** (writers and readers signing into ExoNovel itself).
* Maintain strong security and least privilege: ExoNovel receives only a revocable, project-scoped ExoFactory service credential—never multi-org provider keys or raw vendor URLs.

## Considered Options

1. **Keep pool management inside ExoNovel (status quo):** Rejected. Duplicates ownership with ExoFactory and leaks internal platform schemas and provider keys into app code.
2. **Inject raw active Neon database/auth URLs into ExoNovel:** Rejected. Still leaks ExoFactory's underlying provider, active host, and failover topology instead of abstracting them behind platform services.
3. **ExoFactory service-abstraction contract (chosen):** ExoNovel consumes ExoFactory's named platform services through an ExoFactory-owned boundary using its own project-scoped identity. Zero knowledge of Neon, pool peers, backups, or `sync_console.*`.

## Decision Outcome

Chosen option: **ExoFactory service-abstraction contract.**

### 1. Service Vocabulary (What ExoNovel Sees)

Instead of knowing about Neon, PostgreSQL pool peers, `reader_pool()` replicas, or `sync_console.*`, ExoNovel depends only on **ExoFactory logical services** behind a stable, vendor-neutral ExoFactory boundary:

* **Project Identity:** One ExoFactory service base endpoint and a short-lived, project-scoped service credential (revocable and rotatable by ExoFactory without app changes).
* **Data Service** (replaces raw active Neon DB URLs, `writer_pool()`, `reader_pool()`, and `db_router`): ExoFactory owns storage placement, active/standby routing, read scaling, connection pooling, quota tracking, replication, and failover entirely behind this service boundary. *(During transition, if ExoNovel still executes direct SQL transactions for Row-Level Security `002-006`, ExoFactory terminates the connection through an ExoFactory-owned neutral data proxy—never exposing Neon hostnames, peer labels, or provider credentials—while typed Data Service APIs mature over time.)*
* **End-User Identity Service** (replaces `NEON_AUTH_BASE_URL` / `NEON_AUTH_JWKS_URL` / `active_auth_endpoints()`): Used strictly for **ExoNovel end users (writers and readers)** signing into ExoNovel itself. Completely separate from GitHub sign-in used by developers/operators in Sync Console and ExoFactory. ExoFactory hides which auth engine powers it behind this neutral service name.
* **Optional Future Capabilities:** Additional platform concerns (media/blob storage, event streams, session/audit history, scheduled jobs) follow the same pattern—named ExoFactory capabilities, never vendor brands or server addresses.

### 2. What Leaves ExoNovel

* All reads, writes, and DDL touching `sync_console.provider_pool`, `sync_console.provider_pool_events`, `sync_console.sibling_accounts`, or `exosystems_pool`.
* All references to `EXO_POOL_DB_URL`, `EXO_POOL_KEY`, `EXO_REBALANCE_INTERVAL_HOURS`, `NEON_API_KEY*`, `NEON_AUTH_BASE_URL*`, and `NEON_AUTH_JWKS_URL*` inside the ExoNovel server binary.
* `reader_pool()` peer round-robin logic (existed solely inside the legacy dual-Neon router; no separate read URL is introduced).
* All Neon control-plane API polling, compute/egress budget math, 15-minute metadata refresh loops, 4-hour rebalance cycles, exhaustion quarantine, and peer parity checks.
* Any vendor/pool metadata in `/api/health`, which reports only application readiness and abstract service health (*data: ok/unavailable*, *identity: ok/unavailable*).

### 3. Further Abstraction Rules for All ExoFactory Projects

* **Capability names over vendor names:** App code, config, and health checks name *what* the app needs (`data`, `identity`, `media`, `events`), never *who* provides it (`neon`, `eu-05`, `alibaba`).
* **Project-scoped service credentials:** No shared cross-project encryption keys or multi-org admin API keys in app runtimes.
* **Zero control-plane leakage:** Provisioning, scaling, backups, quota alerts, and failover remain strictly inside ExoFactory; apps simply experience stable service continuity and standard retry behavior.
* **Standalone portability:** When run outside ExoFactory (e.g. local dev or third-party hosting), any adapter implements the same logical service contract without changing ExoNovel domain code.

## Consequences

* **Good:** True separation of concerns—ExoFactory owns infrastructure and service continuity; ExoNovel owns storytelling and product features.
* **Good:** Zero leaked vendor URLs, org keys, or pool internals inside ExoNovel.
* **Good:** Eliminates both the `reader_pool()` dead weight and the ~16.5 s control-plane stall pattern from app request paths.
* **Good:** Establishes a reusable, vendor-neutral ExoFactory service vocabulary for every future app developed on the platform.
* **Bad / Trade-off:** Requires ExoFactory to stand up the neutral service boundary (data gateway/proxy and identity facade) before the legacy pool code is deleted from `crates/server/src/db.rs`.

## Migration Plan (After Approval — No Code Changes in This ADR)

1. **ExoFactory service boundary:** Define and deploy ExoFactory's vendor-neutral **Data Service** (preserving RLS transaction compatibility `002-006`) and **End-User Identity Service** facade with project-scoped credentials.
2. **Swap ExoNovel to the service contract:** Replace `DbRouter`, `writer_pool()`, `reader_pool()`, and `active_auth_endpoints()` in `crates/server/src/db.rs` with thin adapters targeting ExoFactory's logical services.
3. **Remove leaked internals:** Delete `sync_console.*` queries/DDL, `EXO_POOL_*`, `NEON_API_KEY*`, and `NEON_AUTH_*` references from `crates/server/`, `.env.example`, and production app env; simplify `/api/health` to abstract service status only.
4. **Update superseded ADRs & verify:** Mark embedded pool governance in `002-010` and `006-004` superseded by ExoFactory's platform boundary; verify ExoNovel CI, RLS tests, end-user sign-in, and transparent backend failover with zero ExoNovel code changes.

## Confirmation

* `grep` across `crates/` finds zero references to `sync_console.provider_pool`, `exosystems_pool`, `EXO_POOL_DB_URL`, `EXO_POOL_KEY`, `NEON_API_KEY`, `EXO_REBALANCE_INTERVAL_HOURS`, or `reader_pool`.
* ExoNovel runtime config contains zero Neon hostnames, peer labels, or vendor API keys.
* ExoFactory can promote a new underlying data backend transparently with zero ExoNovel config edits or code changes.
