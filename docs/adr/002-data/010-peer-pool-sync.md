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

### 3. Data-Triggered Zero-Stream Wake Notifications (`dblink` + `NOTIFY`)
- Neon PostgreSQL does not emit outbound webhooks or include `pg_net`/`http` extensions; however, Neon and self-hosted PostgreSQL 18 both include `dblink`.
- Each synced table on every active peer carries a fail-safe `FOR EACH STATEMENT` trigger (`AFTER INSERT OR UPDATE OR DELETE`, wrapped in `EXCEPTION WHEN OTHERS` so external writes never abort if a target peer is offline) executing `sync_console.exo_emit_repl_wake()`.
- When an external client writes to a peer, that write has already awakened that node; the statement trigger runs a bounded 2-second `dblink` call against the active writer (`SELECT pg_notify('exo_repl_wake', '<source_peer_id>')`) and disconnects immediately.
- ExoNovel's active `PgListener` (`crates/server/src/live.rs` and `sync-console/server/neonDb.ts`) receives `'exo_repl_wake'`, debounces bursts (`3–5` seconds), runs one catch-up pulse (`ALTER SUBSCRIPTION ... ENABLE` -> wait `lag_bytes = 0` -> deterministic sequence `setval` -> `ALTER SUBSCRIPTION ... DISABLE`) across healthy online peers, and drops replication connections so serverless computes suspend cleanly.

### 4. Automatic Quarantine & Self-Healing Recovery
- Any peer that exhausts compute/egress quota (`423`/cap watermark) or fails SQL connectivity enters `exhausted` or `offline` status inside `sync_console.provider_pool` with a computed `quota_reset_at` or exponential backoff `next_probe_at`.
- Sync pulses and read routers skip quarantined peers immediately.
- Lightweight background checks evaluate expired `quota_reset_at` / `next_probe_at` timers (polling Neon REST API metadata only—without SQL compute wakeups—for Neon nodes, and bounded TCP/SQL probes for self-hosted/managed DSNs). Once healthy again, the coordinator marks the peer `healthy`, catches up buffered changes and sequences, and restores it automatically to active peer duty.

## Consequences

- Zero continuous replication connections keep idle Neon peers sleeping at `0 CU` while still reacting to external peer writes within seconds.
- New Neon organizations, Supabase databases, and Tencent/Alibaba self-hosted PostgreSQL `18` servers join the cluster dynamically via one unified onboarding workflow.
- Exhausted or unreachable peers isolate cleanly without blocking ExoNovel operations and rejoin automatically upon quota reset or node recovery.
