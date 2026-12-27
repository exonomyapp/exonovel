---
status: accepted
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
supersedes-scope: "App-embedded DB pool governance, read/write peer routing, provider-pool reads/writes, quota polling, Neon Better Auth coupling, and all direct vendor-endpoint exposure inside ExoNovel"
---

# 002-011. Complete ExoFactory Platform Service API Boundary & Removal of Neon Better Auth

## Context and Problem Statement

ExoNovel currently embeds infrastructure governance and vendor-specific service wiring directly inside `crates/server/`:

* **Pool governance in app code (`crates/server/src/db.rs`):** Connects directly to `exosystems_pool.sync_console.provider_pool` (`EXO_POOL_DB_URL`), decrypts shared credentials with `EXO_POOL_KEY`, polls multi-org Neon APIs (`NEON_API_KEY*`), runs 15-minute metadata refreshes and 4-hour rebalance cycles, and maintains `writer_pool()` / `reader_pool()` peer routing.
* **Neon Better Auth coupling (38 lines across 6 files):** Verifies end-user tokens against `NEON_AUTH_BASE_URL*` / `NEON_AUTH_JWKS_URL*` / `NEON_AUTH_COOKIE_SECRET` and queries `neon_auth."user"` and `neon_auth.account`. Neither Sync Console nor ExoFactory uses Neon Better Auth at all—keeping Better Auth enabled forces every pool member to carry vendor-specific auth configuration and forces ExoFactory's pool sync to special-case `--exclude-schema=neon_auth`.

Even passing raw active database URLs or standing up a long-lived SQL proxy shortcut leaves ExoNovel coupled to underlying database internals. The full, complete architecture replaces all of this directly—nothing deferred to "later."

## Decision Drivers

* **Full implementation now:** This ADR specifies the complete end-state that satisfies the requirement. No temporary SQL-proxy compromise, no transitional Neon URL injection, and no phased "later" deferral.
* **ExoFactory service vocabulary:** ExoNovel speaks exclusively to **typed ExoFactory Platform Service APIs** using a single revocable, project-scoped ExoFactory service credential. Zero knowledge of Neon, PostgreSQL hosts, backup servers, peer labels, or `sync_console.*`.
* **Decommission Neon Better Auth completely:** Stop configuring or provisioning Better Auth on any Neon database in the pool. All ExoNovel end-user identity (writers and readers) is served by **ExoFactory's End-User Identity Service**.
* **Distinct auth domains:** Developer/operator sign-in for Sync Console and ExoFactory uses **GitHub sign-in only**; ExoNovel end-user sign-in uses **ExoFactory's End-User Identity Service**.

## Decision Outcome

Build and cut over directly to the **complete ExoFactory Platform Service API boundary**:

### 1. Typed ExoFactory Data Service API (Replaces All Direct DB & Pool Code)

ExoNovel calls ExoFactory's typed **Data Service API** with its project-scoped service token for all persistence operations—preserving existing tenant isolation (`002-006`) inside ExoFactory's server-side execution layer:

* Typed record/query/transaction endpoints scoped to the authenticated ExoNovel end-user identity and workspace/group context.
* Atomic multi-step mutations executed as server-side transactions enforced with the exact same non-owner tenant isolation guarantees specified in `002-006`.
* ExoFactory handles storage engine selection, active/standby routing, read scaling, connection pooling, quota tracking, replication, backups, and failover strictly behind the API.
* ExoNovel holds **zero** database drivers/DSNs, **zero** `writer_pool()` / `reader_pool()` helpers, **zero** vendor names, and **zero** pool or rebalancing logic.

### 2. ExoFactory End-User Identity Service API (Replaces Neon Better Auth Completely)

* ExoNovel delegates end-user sign-up, sign-in, session issuance, token verification, linked SSO account management, and profile snapshot reads to **ExoFactory's End-User Identity Service API**.
* One-time migration copies any existing user/account records from `neon_auth."user"` and `neon_auth.account` into ExoFactory's Identity Service while preserving `auth_user_id` → `did:peer` linkage.
* After cutover, **Neon Better Auth is disabled and removed from our entire operational model**—new and existing Neon pool members are provisioned as plain PostgreSQL with zero Better Auth configuration and zero `--exclude-schema=neon_auth` exceptions.

### 3. Complete Platform Capabilities & Health Contract

* **Project Identity:** One ExoFactory service base URL and one revocable, rotatable, project-scoped service credential.
* **Abstract Health (`/api/health`):** Reports only ExoNovel readiness, build identity, and abstract ExoFactory capability status (`data: ok|unavailable`, `identity: ok|unavailable`). Zero vendor brands, hostnames, peer labels, or quota metrics.
* **Zero leftover internals:** All of the following are deleted from ExoNovel as part of this single complete deliverable:
  * `sync_console.provider_pool`, `sync_console.provider_pool_events`, `sync_console.sibling_accounts`, and `exosystems_pool` access.
  * `EXO_POOL_DB_URL`, `EXO_POOL_KEY`, `EXO_REBALANCE_INTERVAL_HOURS`, `NEON_API_KEY*`, `DATABASE_URL*`.
  * `NEON_AUTH_BASE_URL*`, `NEON_AUTH_JWKS_URL*`, `NEON_AUTH_COOKIE_SECRET`, `neon_auth."user"`, `neon_auth.account`, and `neon_auth_session_verifier`.
  * `DbRouter`, `writer_pool()`, `reader_pool()`, `active_auth_endpoints()`, and all control-plane polling loops.

## Full Coordinated Implementation Scope (Delivered Together)

1. **ExoFactory (`exosystemsnet/exofactory` ADR 021):** Ship the typed **Data Service API** (with tenant-isolated transactions), the **End-User Identity Service API** (with one-time `neon_auth` user migration), project-scoped service credentials, and remove Better Auth provisioning/exclusions from the pool coordinator.
2. **ExoNovel (this repo):** Replace `crates/server/src/db.rs` pool/router code and the 38 Neon Better Auth lines across `auth.rs`, `connected_apps.rs`, `db.rs`, `main.rs`, `crates/app/src/lib.rs`, and `crates/app/src/models.rs` with the typed ExoFactory Data Service and End-User Identity Service clients; remove all deleted env vars from `.env.example` and runtime configs; simplify `/api/health`.
3. **Sync Console (`exosystemsnet/sync-console` ADR 020):** Remove the 2 dead `NEON_AUTH_BASE_URL*` fallback lines in `server/providerPool.ts` alongside its sign-in gate, empty-user state, and GitHub repo picker.
4. **Operational Verification:** Migrate existing `neon_auth` user rows into ExoFactory Identity Service, confirm zero Neon Better Auth configuration remains on any pool member, run full CI/RLS/auth/end-to-end tests across all three repos, and verify transparent backend failover in ExoFactory with zero ExoNovel config or code changes.

## Confirmation

* `grep` across ExoNovel `crates/` returns zero matches for `sync_console.provider_pool`, `exosystems_pool`, `EXO_POOL_`, `NEON_API_KEY`, `EXO_REBALANCE_`, `DATABASE_URL`, `reader_pool`, `neon_auth`, `NEON_AUTH_`, or `better-auth`.
* Zero pool members in ExoFactory require or configure Neon Better Auth.
* ExoNovel passes build, SSR/WASM checks, end-user sign-in/SSO, tenant-isolation tests, and live `/api/health` using **only** its ExoFactory service endpoint and project-scoped credential.
* Switching the active backend inside ExoFactory completes with zero ExoNovel restarts, config edits, or code changes.
