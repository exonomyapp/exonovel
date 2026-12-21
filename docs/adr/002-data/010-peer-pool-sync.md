---
status: accepted
date: 2026-12-21
parent: ../002-data.md
related:
  - 004-db-prefs.md
  - 008-key-pool.md
  - ../../006-stack/004-provider-pool.md
  - ../../014-agent-memory/006-handoff-continuity.md
---

# 002-010. Multi-Peer PostgreSQL Pool & Data-Triggered Bidirectional Pulsed Sync

## Context and Problem Statement

ExoNovel requires horizontal PostgreSQL 18 availability across heterogeneous peers (independent managed serverless projects across multiple organizations and self-hosted PostgreSQL 18 instances). Fixed Primary/Backup pairs cannot enroll additional peers dynamically, and continuous logical replication keeps serverless computes permanently awake, exhausting free-tier budgets.

## Decision Drivers

* Any healthy managed or self-hosted PostgreSQL 18 peer must enroll dynamically via registry data with zero hardcoded instance IDs or redeployments.
* Write traffic must route stickily to the healthy peer with the highest remaining headroom (lowest `max(computeRatio, transferRatio)`), switching only when parity is verified and meaningful headroom gain exists.
* Idle serverless computes must scale to zero (`0 CU`) without continuous replication sockets, `LISTEN` connections, or synthetic `SELECT 1` polling.
* Bidirectional data synchronization must avoid echo loops and replicate sequences across PostgreSQL 18 peers.
* User authentication sessions must survive writer rotations across independent database projects.

## Considered Options

* **Fixed Primary/Backup failover with continuous logical streaming**
* **Dynamic registry-driven peer pool with least-consumed sticky routing and data-triggered pulsed replication (`origin = 'none'`)**

## Decision Outcome

Chosen option: **Dynamic registry-driven peer pool with least-consumed sticky routing and data-triggered pulsed replication (`origin = 'none'`)**, because it eliminates hardcoded instance wiring, balances consumption across all enrolled peers, and preserves serverless scale-to-zero behavior.

### Architectural Rules

1. **Dynamic Pool Registry (`sync_console.provider_pool`)**:
   * All database peers (`neon`, `supabase`, `postgres_self_hosted`) register inside `sync_console.provider_pool` with encrypted credentials using shared master key `EXO_POOL_KEY` (key derivation `SHA-256("exonovel-pool-v1:" + key)`).
   * The canonical cross-application registry resides on the dedicated backup/coordinator host and is accessed over an encrypted loopback SSH tunnel (`EXO_POOL_DB_URL`) using a least-privilege read-only PostgreSQL 18 role (`SELECT` only on pool registry tables; `scram-sha-256` authentication).
   * Onboarding a peer row verifies PostgreSQL 18 connectivity (`server_version_num >= 180000`), provisions the non-superuser runtime role (`exonovel_app` with `NOCREATEROLE NOCREATEDB NOBYPASSRLS`), configures databases and Managed Auth/SMTP/OAuth metadata where supported, installs `dblink` and protected `_repl_peer_targets`, and creates paused outbound/inbound logical replication definitions (`WITH (origin = 'none', copy_data = false, enabled = false)`).
2. **Loop-Free Data-Triggered Pulsed Sync**:
   * Every synced table carries a fail-safe statement trigger (`EXCEPTION WHEN OTHERS`) invoking `sync_console.exo_emit_repl_wake()`, emitting at most one `dblink` `pg_notify('exo_repl_wake', ...)` per database per cooldown window (`15s`, `connect_timeout=2`).
   * The coordinator relay listens strictly on local loopback (`127.0.0.1`), debounces bursts (`10s`), pulls changed WAL bytes from the source peer using `origin = 'none'`, advances sequences via `setval`, disables the subscription immediately, and fans deltas out to other **healthy, enabled** peers only. Exhausted, `limit_reached`, `offline`, and `paused` peers remain untouched at `0 CU`.
3. **Least-Consumed Sticky Routing & Parity Gate**:
   * Applications run with `EXONOVEL_ACTIVE_DB_NODE="auto"` and evaluate control-plane Neon API v2 metadata (`0 CU` SQL wakeups) across discovered peers (`compute_usage_ratio < 1.0 && data_transfer_usage_ratio < 1.0`). Headroom score is `1.0 - max(compute_usage_ratio, data_transfer_usage_ratio)`.
   * Rebalancing runs on boot, connection/quota error, or the scheduled interval (`EXO_REBALANCE_INTERVAL_HOURS`, default `4` hours) with minimum hysteresis (`EXO_REBALANCE_HYSTERESIS`, default `0.10`).
   * Writer promotion requires both metadata parity flags (`parityVerified !== false && backfillComplete !== false`) and a live schema probe confirming core tables exist (`public.user_profiles`, `public.works`, `public.adr_records`).
4. **Automatic Quarantine & Recovery**:
   * Peers hitting quota caps (`423`/limit) or connectivity errors transition to `exhausted` or `offline` with `quota_reset_at` or exponential `next_probe_at` backoff and are excluded from pulses and routing immediately.
   * Metadata-only recovery checks detect reset/recovery and symmetrically re-arm `_repl_peer_targets` and paused `origin = 'none'` subscriptions.
5. **Responsible Serverless Stewardship (Zero-Polling & Scale-to-Zero)**:
   * Set `suspend_timeout_seconds: 60` wherever the provider plan permits; on fixed free-tier plans that reject the change (`HTTP 412`), endpoints operate on the platform default (`300s`).
   * Persistent `LISTEN` / `PgListener` connections remain disabled on `.neon.tech` endpoints in both **ExoNovel** (`crates/server/src/live.rs`) and Sync Console (`sync-console/server/neonDb.ts`) unless explicitly opted in (`EXONOVEL_ALLOW_IDLE_PG_LISTEN=1`). Live single-instance UI updates broadcast in memory via `LiveBus`.
   * Passive router cache TTL is `900` seconds (`15` minutes), strictly exceeding the `300`-second auto-suspend interval.
   * Routine health routes, passive refreshes, and recovery timers must not execute synthetic `SELECT 1` probes against healthy or idle serverless computes; SQL connectivity checks run strictly on boot, forced diagnostics, explicit deep checks (`?db=1`), or actual query failure invalidation.
   * Pools keep `min_connections = 0` and idle eviction timeouts `<= 30` seconds.
6. **Stateless Shared Authentication Across Peers**:
   * Centralized authentication issuance signs JWTs via a single issuer while every peer and application verifies tokens statelessly against the cached public JWKS endpoint (`/.well-known/jwks.json`), keeping user sessions intact across writer rotations.

### Consequences

* Good, because new database peers join and rotate automatically without code changes or redeployments.
* Good, because idle serverless computes stay asleep at `0 CU` while healthy headroom is consumed evenly.
* Good, because loop-free pulsed replication and sequence synchronization maintain parity across managed and self-hosted PostgreSQL 18 peers.
* Bad, because pulsed sync carries a bounded replication lag equal to the trigger cooldown and debounce window (`~25s`), and free-tier plans enforce a fixed `300s` auto-suspend delay.

### Confirmation

* Verified via live router diagnostics, `exo_pool_ro` read-only privilege checks, `PgListener` disablement checks on `.neon.tech`, `900s` cache TTL enforcement, and automated pool parity probes. Operational inventory and current live peer state reside in [docs/ops/pool-operations.md](../../ops/pool-operations.md).
