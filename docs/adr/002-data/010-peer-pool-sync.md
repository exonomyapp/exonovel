---
status: accepted
date: 2026-12-21
decision-makers: ExoNovel Architecture
parent: ../002-data.md
related:
  - 004-db-prefs.md
  - 008-key-pool.md
  - ../../006-stack/004-provider-pool.md
  - ../../014-agent-memory/006-handoff-continuity.md
---

# 002-010. Multi-Peer PostgreSQL Pool & Data-Triggered Bidirectional Pulsed Sync

## Context and Problem Statement

ExoNovel requires horizontal PostgreSQL 18 availability across heterogeneous peers: multiple independent managed serverless organizations/projects, managed PostgreSQL providers (`neon`, `supabase`), and self-hosted PostgreSQL 18 instances (`postgres_self_hosted`). Fixed Primary/Backup pairs cannot enroll additional peers dynamically, and continuous logical replication keeps serverless computes permanently awake, exhausting free-tier budgets.

## Decision Drivers

* Any healthy managed or self-hosted PostgreSQL 18 peer must enroll dynamically via registry data with zero hardcoded instance IDs or redeployments.
* Write traffic must route stickily to the healthy peer with the highest remaining headroom (lowest `max(computeRatio, transferRatio)`), switching only when parity is verified and meaningful headroom gain exists.
* Idle serverless computes must scale to zero (`0 CU`) without continuous replication sockets, persistent `LISTEN` connections, or synthetic `SELECT 1` polling.
* Bidirectional synchronization must prevent echo loops and replicate sequences across PostgreSQL 18 peers.
* User authentication sessions must survive writer rotations across independent database projects.

## Considered Options

* **Fixed Primary/Backup failover with continuous logical streaming**
* **Dynamic registry-driven peer pool with least-consumed sticky routing and data-triggered pulsed replication (`origin = 'none'`)**

## Decision Outcome

Chosen option: **Dynamic registry-driven peer pool with least-consumed sticky routing and data-triggered pulsed replication (`origin = 'none'`)**, because it eliminates hardcoded instance wiring, balances consumption across all enrolled peers, and preserves serverless scale-to-zero behavior.

### 1. Heterogeneous Peer Onboarding (`sync_console.provider_pool`)

* Register all database peers inside `sync_console.provider_pool` (`service_kind = 'database'`, supporting `neon`, `supabase`, and `postgres_self_hosted`), encrypted with shared master key `EXO_POOL_KEY` (key derivation `SHA-256("exonovel-pool-v1:" + key)`).
* The canonical cross-application registry resides in the coordinator PostgreSQL 18 instance (`exosystems_pool`) accessed over encrypted loopback SSH tunnel `exosystems-pool-tunnel.service` (`127.0.0.1:5439`) via `EXO_POOL_DB_URL` using least-privilege read-only role `exo_pool_ro` (`scram-sha-256`, `SELECT` only on `provider_pool`, `provider_pool_events`, and `sibling_accounts`).
* Saving a database peer row (`POST /api/admin/pool/entries` or `POST /api/admin/pool/onboard-db`) executes automated onboarding:
  1. Verify PostgreSQL connectivity and `server_version_num >= 180000` (`PostgreSQL 18` parity).
  2. Provision the non-superuser runtime role (`exonovel_app` with `NOCREATEROLE NOCREATEDB NOBYPASSRLS`), execute `GRANT exonovel_app TO CURRENT_USER WITH SET TRUE` (PostgreSQL 16+/18 explicit `SET ROLE` requirement), and apply `public` and `neon_auth` schema grants.
  3. On Neon peers: enable `enable_logical_replication = true`, create `exonovel`, `exoflow`, and `exofactory` databases when absent, discover pooled/unpooled URIs and Managed Auth endpoints, apply custom Brevo SMTP (`BREVO_SMTP_KEY`), and sync OAuth credentials (`GOOGLE_OAUTH_CLIENT_ID`/`SECRET`) and trusted domains.
  4. Install `dblink` (`1.2`), create restricted `sync_console._repl_peer_targets` (revoked from `PUBLIC` and `exonovel_app`), create outbound logical publications (`exo_replication_rev`, `exoflow_replication`, `exofactory_replication`), and create paused inbound subscriptions with `WITH (origin = 'none', copy_data = false, enabled = false)`.

### 2. Loop-Free Bidirectional Sync (`WITH (origin = 'none')`)

* Every logical replication subscription specifies PostgreSQL 18 `origin = 'none'`, transmitting only locally originating mutations and dropping rows arriving from another replication origin to eliminate echo loops and duplicate writes.

### 3. Data-Triggered Wake Relay (`dblink` -> Coordinator -> Healthy Peers)

* Each synced table carries a fail-safe `FOR EACH STATEMENT` trigger (`AFTER INSERT OR UPDATE OR DELETE`, wrapped in `EXCEPTION WHEN OTHERS`) invoking `sync_console.exo_emit_repl_wake()`.
* Using `sync_console._repl_wake_state`, the trigger emits at most one `dblink` notification (`pg_notify('exo_repl_wake', '<node>|<db>|<table>')`) per database per cooldown window (`15s`, `connect_timeout=2`).
* On the coordinator host (`db-pg-alibaba-01`), PostgreSQL 18 exposes TLS access (`ssl = on`, `scram-sha-256`) strictly to two least-privilege roles (superuser stays bound to `127.0.0.1/32`):
  * `exo_wake`: `LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS NOREPLICATION CONNECTION LIMIT 4`, zero table privileges, `CONNECT` only on `exonovel`.
  * `exo_repl`: `LOGIN REPLICATION NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS CONNECTION LIMIT 8`, read-only `SELECT` on `exonovel`, `exoflow`, and `exofactory`.
* The zero-polling relay (`exosystems-wake-relay.service`) listens strictly on `127.0.0.1` (`LISTEN exo_repl_wake`), debounces bursts (`10s` per `(sourceNode, dbName)`), logs events in `sync_console.provider_pool_events` (separate from `sync_console.session_events`), executes a bounded delta pull (`ALTER SUBSCRIPTION ... ENABLE` -> catch up changed WAL bytes -> `setval` sequences -> `DISABLE`), and fans deltas out to other **healthy, enabled** peers by pulsing each paused `<db>_from_exobackup_sub` subscription and immediately disabling it. Exhausted, `limit_reached`, `offline`, and `paused` peers remain untouched at `0 CU`.

### 4. Least-Consumed Sticky Routing, Quarantine & Parity Gate

* Applications run with `EXONOVEL_ACTIVE_DB_NODE="auto"` and discover peers dynamically from `EXO_POOL_DB_URL` (falling back to the active database's `sync_console.provider_pool` and `NEON_EU_*` / `NEON_API_KEY*` env scanning on cold start). Zero peer IDs are hardcoded in routing logic.
* `DualNeonRouter` evaluates Neon REST metadata (`0 CU` SQL wakeups) enforcing `compute_usage_ratio < 1.0 && data_transfer_usage_ratio < 1.0`. Headroom score is `1.0 - max(compute_usage_ratio, data_transfer_usage_ratio)`.
* Rebalancing runs on boot, connection/quota error, or `EXO_REBALANCE_INTERVAL_HOURS` (default `4` hours) with hysteresis `EXO_REBALANCE_HYSTERESIS` (default `0.10` / 10 percentage points).
* Promotion requires both metadata flags (`parityVerified !== false && backfillComplete !== false`) and a live SQL probe confirming `public.user_profiles`, `public.works`, and `public.adr_records` exist.
* Peers hitting quota caps (`423`/limit) or connectivity errors transition to `exhausted` or `offline` with `quota_reset_at` or exponential `next_probe_at` backoff. Metadata-only recovery checks detect reset/recovery and re-arm `_repl_peer_targets` and paused `origin = 'none'` subscriptions symmetrically.

### 5. Shared Authentication Across Peers

* Centralized authentication issuance runs on one issuer (Better Auth `jwt()` plugin with signing key rotation and grace period) while all database peers and applications verify JWTs statelessly against the cached public JWKS endpoint (`/.well-known/jwks.json`), keeping user sessions intact across writer rotations.

### 6. Responsible Serverless Stewardship (Zero-Polling & Scale-to-Zero)

* Set `suspend_timeout_seconds: 60` wherever the provider plan permits; on fixed free-tier plans returning `HTTP 412`, endpoints remain on the platform's `300s` auto-suspend interval.
* Persistent `LISTEN` / `PgListener` connections remain disabled on `.neon.tech` endpoints in both **ExoNovel** (`crates/server/src/live.rs`) and Sync Console (`sync-console/server/neonDb.ts`) unless explicitly opted in (`EXONOVEL_ALLOW_IDLE_PG_LISTEN=1`). Live single-instance UI updates broadcast in memory via `LiveBus`.
* Passive router cache TTL is `900` seconds (`15` minutes) in both `crates/server/src/db.rs` and `sync-console/server/neonDb.ts`, strictly exceeding the `300`-second auto-suspend window.
* `/api/health`, `DualNeonRouter::refresh(false)`, `refreshDualNeonCoordinator(false)`, and recovery timers must not execute synthetic `SELECT 1` probes against healthy or idle serverless computes. SQL connectivity is verified only on boot, forced diagnostics, explicit deep checks (`?db=1`), or actual query error invalidation.
* Pools keep `min_connections = 0` and idle eviction timeouts `<= 30` seconds.

### Consequences

* Good, because new database peers join and rotate automatically without code changes or redeployments.
* Good, because idle serverless computes stay asleep at `0 CU` while healthy headroom is consumed evenly.
* Good, because loop-free pulsed replication and sequence `setval` maintain parity across `exonovel`, `exoflow`, and `exofactory`.
* Good, because stateless JWKS verification preserves active user sessions across writer rotations.
* Bad, because pulsed sync introduces bounded lag equal to cooldown plus debounce (`~25s`), and fixed free-tier plans enforce a `300s` auto-suspend interval.

### Confirmation

* Verified via live router diagnostics, `exo_pool_ro` read-only privilege checks, `PgListener` disablement checks on `.neon.tech`, `900s` cache TTL enforcement, and parity schema probes.

## More Information

* Live peer status, host paths, and secret inventory reside in [docs/ops/pool-operations.md](../../ops/pool-operations.md).
* Supersedes [002-007](007-neon-failover.md) and [002-009](009-backup-cutover.md).
