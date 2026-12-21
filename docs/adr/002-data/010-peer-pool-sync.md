# 002-010. Multi-Peer PostgreSQL Pool & Data-Triggered Bidirectional Pulsed Sync

Date: 2026-12-18
Status: Accepted
Parent: [002-data](../002-data.md)
Related: [002-007](007-neon-failover.md), [002-008](008-key-pool.md), [002-009](009-backup-cutover.md), [006-004](../006-stack/004-provider-pool.md)

## Context

ExoNovel requires seamless horizontal database scaling across heterogeneous peers:
1. Multiple independent Neon organizations/projects (`NEON_API_KEY`, `NEON_API_KEY_BACKUP`, and dynamically added Neon API keys).
2. Managed PostgreSQL providers (such as Neon and Supabase).
3. Self-hosted PostgreSQL instances installed on dedicated cloud servers (including Tencent and Alibaba cloud hosts) version-aligned to PostgreSQL `18`.

Continuous logical replication (`wal_level = logical` with perpetually connected subscribers) prevents serverless computes from scaling to zero, while one-way static subscriptions cannot propagate changes written externally to peer nodes or recover cleanly when one peer exhausts quota or goes offline.

## Decision

### 1. Heterogeneous Managed + Self-Hosted Peer Onboarding
- Register all database peers inside the unified `sync_console.provider_pool` registry (`service_kind = 'database'`, supporting `neon`, `supabase`, and `postgres_self_hosted`).
- Onboarding any new database peer automatically executes deterministic setup:
  1. Verify PostgreSQL connectivity and `server_version_num >= 180000` (`PostgreSQL 18` baseline parity).
  2. Provision the non-superuser runtime role (`exonovel_app` with `NOCREATEROLE NOCREATEDB NOBYPASSRLS`) and execute `GRANT exonovel_app TO CURRENT_USER WITH SET TRUE` (satisfying PostgreSQL 16+/18 explicit `SET ROLE` membership requirements) plus `public` and `neon_auth` schema grants.
  3. On Neon peers: enable `enable_logical_replication = true`, discover pooled/unpooled URIs and Managed Auth endpoints, apply custom Brevo SMTP (`BREVO_SMTP_KEY`), sync OAuth provider credentials (`GOOGLE_OAUTH_CLIENT_ID`/`SECRET`), and sync trusted application domains.
  4. Install `dblink`, establish `sync_console._repl_peer_targets` (restricted from `PUBLIC` and `exonovel_app` so trigger functions contain zero embedded DSN secrets), configure outbound logical publications (`exo_replication`, `exoflow_replication`, `exofactory_replication`), and create inbound peer subscriptions with `WITH (origin = 'none', copy_data = false, enabled = false)`.

### 2. Loop-Free Bidirectional Sync (`WITH (origin = 'none')`)
- Every logical replication subscription across all peers specifies PostgreSQL 18 `origin = 'none'`.
- Because `origin = 'none'` instructs the publisher to transmit only rows originating locally on that node and drop transactions that arrived from another replication origin, bidirectional and multi-peer topologies operate without echo loops or duplicate mutations.

### 3. Normalized Symmetric Hub-and-Spoke Wake Ping (`dblink` -> `pg-alibaba-01` -> Healthy Peers)
- Active Neon PostgreSQL 18 peers include `neon-eu-01` (`curly-pine-66858617`), `neon-eu-02` (`frosty-smoke-40063762`), and `neon-eu-03` (`wild-bird-15214951`). Production schema and data belong on every pooled database peer so load balancing can shift writes to whichever healthy instance has the most headroom; exhausted peers remain registered for recovery at billing-cycle reset.
- Neon PostgreSQL does not emit outbound webhooks or include `pg_net`/`http` extensions; Neon and self-hosted PostgreSQL 18 both include `dblink` (`1.2`).
- Each synced table on every healthy database peer carries a fail-safe `FOR EACH STATEMENT` trigger (`AFTER INSERT OR UPDATE OR DELETE`, wrapped in `EXCEPTION WHEN OTHERS` so external writes never abort if a peer is offline) executing `sync_console.exo_emit_repl_wake()`.
- To prevent write bursts from opening redundant outbound TCP/TLS sessions, `sync_console.exo_emit_repl_wake()` consults `sync_console._repl_wake_state` and emits at most one `dblink` notification (`pg_notify('exo_repl_wake', '<node>|<db>|<table>')`) per database per cooldown window (`15` seconds by default) with `connect_timeout=2`.
- On `pg-alibaba-01` (`8.209.97.235`), PostgreSQL 18 exposes remote TLS access (`ssl = on`, `scram-sha-256`) strictly to a dedicated least-privilege role (`exo_wake`: `LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS NOREPLICATION CONNECTION LIMIT 4`, zero table privileges, `CONNECT` only on `exonovel`). Superuser access remains bound to loopback (`127.0.0.1/32`).
- A zero-polling systemd relay (`exosystems-wake-relay.service`) maintains a single local `127.0.0.1` `LISTEN exo_repl_wake` socket on `pg-alibaba-01` (`0 CU` on Neon), debounces bursts (`10` seconds per `(sourceNode, dbName)`), records every wake ping and sync outcome in `sync_console.provider_pool_events`, runs a bounded PostgreSQL 18 logical-replication **delta pull** (`origin = 'none'`, `ALTER SUBSCRIPTION ... ENABLE` -> catch up changed WAL bytes -> `setval` sequences -> `DISABLE`, avoiding full `pg_dump` egress transfers), and then fans out only those changed rows to other **healthy, enabled** Neon peers while keeping `exhausted`, `limit_reached`, `offline`, and `paused` peers strictly untouched at `0 CU`.
- ExoNovel's active `PgListener` (`crates/server/src/live.rs` and `sync-console/server/neonDb.ts`) remains strictly disabled on `.neon.tech` endpoints unless explicitly opted in (`EXONOVEL_ALLOW_IDLE_PG_LISTEN=1`) so idle Neon computes suspend cleanly.

### 4. Automatic Quarantine, Self-Healing Recovery & Automatic Wake-Target Arming
- Any peer that exhausts compute/egress quota (`423`/cap watermark) or fails SQL connectivity enters `exhausted` or `offline` status inside `sync_console.provider_pool` with a computed `quota_reset_at` or exponential backoff `next_probe_at`.
- Sync pulses, outbound `_repl_peer_targets` wake lists, and read routers exclude quarantined peers immediately.
- Lightweight background checks evaluate expired `quota_reset_at` / `next_probe_at` timers (polling Neon REST API metadata only—without SQL compute wakeups—for Neon nodes, and bounded TCP/SQL probes for self-hosted/managed DSNs). As soon as a peer transitions back to `healthy`, the coordinator immediately re-arms outbound `_repl_peer_targets` and paused `origin = 'none'` subscriptions symmetrically between the recovered peer and all active healthy peers, catches up buffered changes and sequences, and restores full bidirectional sync automatically without manual intervention.

## Consequences

- Zero continuous replication connections keep idle Neon peers sleeping at `0 CU` while still reacting to external peer writes within seconds.
- New Neon organizations, Supabase databases, and Tencent/Alibaba self-hosted PostgreSQL `18` servers join the cluster dynamically via one unified onboarding workflow.
- Exhausted or unreachable peers isolate cleanly without blocking ExoNovel operations and rejoin automatically upon quota reset or node recovery.
