# 002-010. Multi-Peer PostgreSQL Pool & Data-Triggered Bidirectional Pulsed Sync

Date: 2026-12-18
Status: Accepted
Parent: [002-data](../002-data.md)
Related: [002-007](007-neon-failover.md), [002-008](008-key-pool.md), [002-009](009-backup-cutover.md), [006-004](../006-stack/004-provider-pool.md)

## Context

ExoNovel requires seamless horizontal database scaling across heterogeneous peers:
1. Multiple independent Neon organizations/projects (`NEON_API_KEY`, `NEON_API_KEY_BACKUP`, and dynamically added Neon API keys).
2. Managed PostgreSQL providers (such as Neon and Supabase).
3. Self-hosted PostgreSQL instances installed on dedicated cloud servers (such as **ExoBackup**, the canonical backup and fan-out coordinator host) version-aligned to PostgreSQL `18`.

Continuous logical replication (`wal_level = logical` with perpetually connected subscribers) prevents serverless computes from scaling to zero, while one-way static subscriptions cannot propagate changes written externally to peer nodes or recover cleanly when one peer exhausts quota or goes offline.

## Decision

### 1. Heterogeneous Managed + Self-Hosted Peer Onboarding
- Register all database peers inside the unified `sync_console.provider_pool` registry (`service_kind = 'database'`, supporting `neon`, `supabase`, and `postgres_self_hosted`).
- Saving a new database peer row in Sync Console (`POST /api/admin/pool/entries` or `POST /api/admin/pool/onboard-db`) automatically executes deterministic onboarding whenever a DSN, API key, or resolvable environment secret is supplied (accepting both underscore and hyphen secret-name aliases such as `NEON_EU_04`):
  1. Verify PostgreSQL connectivity and `server_version_num >= 180000` (`PostgreSQL 18` baseline parity).
  2. Provision the non-superuser runtime role (`exonovel_app` with `NOCREATEROLE NOCREATEDB NOBYPASSRLS`) and execute `GRANT exonovel_app TO CURRENT_USER WITH SET TRUE` (satisfying PostgreSQL 16+/18 explicit `SET ROLE` membership requirements) plus `public` and `neon_auth` schema grants.
  3. On Neon peers: enable `enable_logical_replication = true`, create `exonovel`, `exoflow`, and `exofactory` databases when absent, discover pooled/unpooled URIs and Managed Auth endpoints, apply custom Brevo SMTP (`BREVO_SMTP_KEY`), sync OAuth provider credentials (`GOOGLE_OAUTH_CLIENT_ID`/`SECRET`), and sync trusted application domains.
  4. Install `dblink`, establish `sync_console._repl_peer_targets` (restricted from `PUBLIC` and `exonovel_app` so trigger functions contain zero embedded DSN secrets), configure outbound logical publications (`exo_replication_rev`, `exoflow_replication`, `exofactory_replication`), and create inbound peer subscriptions with `WITH (origin = 'none', copy_data = false, enabled = false)`.

### 2. Loop-Free Bidirectional Sync (`WITH (origin = 'none')`)
- Every logical replication subscription across all peers specifies PostgreSQL 18 `origin = 'none'`.
- Because `origin = 'none'` instructs the publisher to transmit only rows originating locally on that node and drop transactions that arrived from another replication origin, bidirectional and multi-peer topologies operate without echo loops or duplicate mutations.

### 3. Normalized Symmetric Hub-and-Spoke Wake Ping (`dblink` -> **ExoBackup** -> Healthy Peers)
- Active Neon PostgreSQL 18 peers include `neon-eu-01` (`curly-pine-66858617`), `neon-eu-02` (`frosty-smoke-40063762`), `neon-eu-03` (`wild-bird-15214951`), and `neon-eu-04` (`proud-queen-68375779`). Production schema and data belong on every pooled database peer so load balancing can shift writes to whichever healthy instance has the most headroom; exhausted peers remain registered for recovery at billing-cycle reset.
- Neon PostgreSQL does not emit outbound webhooks or include `pg_net`/`http` extensions; Neon and self-hosted PostgreSQL 18 both include `dblink` (`1.2`).
- Each synced table on every healthy database peer carries a fail-safe `FOR EACH STATEMENT` trigger (`AFTER INSERT OR UPDATE OR DELETE`, wrapped in `EXCEPTION WHEN OTHERS` so external writes never abort if a peer is offline) executing `sync_console.exo_emit_repl_wake()`.
- To prevent write bursts from opening redundant outbound TCP/TLS sessions, `sync_console.exo_emit_repl_wake()` consults `sync_console._repl_wake_state` and emits at most one `dblink` notification (`pg_notify('exo_repl_wake', '<node>|<db>|<table>')`) per database per cooldown window (`15` seconds by default) with `connect_timeout=2`.
- On **ExoBackup** (`8.209.97.235`, entry `db-pg-alibaba-01`, label `exobackup`), PostgreSQL 18 exposes remote TLS access (`ssl = on`, `scram-sha-256`) strictly to two least-privilege roles: `exo_wake` (`LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS NOREPLICATION CONNECTION LIMIT 4`, zero table privileges, `CONNECT` only on `exonovel`) and `exo_repl` (`LOGIN REPLICATION NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS CONNECTION LIMIT 8`, read-only `SELECT` on `exonovel`, `exoflow`, and `exofactory`). Superuser access remains bound to loopback (`127.0.0.1/32`).
- A zero-polling systemd relay (`exosystems-wake-relay.service`, `NODE_ID=exobackup`) maintains a single local `127.0.0.1` `LISTEN exo_repl_wake` socket on **ExoBackup** (`0 CU` on Neon), debounces bursts (`10` seconds per `(sourceNode, dbName)`), records every wake ping, backup pull, and fan-out result in **ExoBackup**'s local `sync_console.provider_pool_events`, runs a bounded PostgreSQL 18 logical-replication **delta pull** (`origin = 'none'`, `ALTER SUBSCRIPTION ... ENABLE` -> catch up changed WAL bytes -> `setval` sequences -> `DISABLE`), and then actively fans out deltas to every other **healthy, enabled** Neon peer registered in `exosystems_pool.sync_console.provider_pool` by pulsing each peer's paused `<db>_from_exobackup_sub` subscription and immediately disabling it. Exhausted, `limit_reached`, `offline`, and `paused` peers remain strictly untouched at `0 CU`.
- `sync_console.provider_pool_events` is an operational event log separate from `sync_console.session_events` and the LadybugDB documentation/code/lesson graphs; events recorded locally on **ExoBackup** must be queried directly or explicitly mirrored before appearing inside agent graph queries.
- ExoNovel's active `PgListener` (`crates/server/src/live.rs` and `sync-console/server/neonDb.ts`) remains strictly disabled on `.neon.tech` endpoints unless explicitly opted in (`EXONOVEL_ALLOW_IDLE_PG_LISTEN=1`) so idle Neon computes suspend cleanly.

### 4. Automatic Quarantine, Self-Healing Recovery & Automatic Wake-Target Arming
- Any peer that exhausts compute/egress quota (`423`/cap watermark) or fails SQL connectivity enters `exhausted` or `offline` status inside `sync_console.provider_pool` with a computed `quota_reset_at` or exponential backoff `next_probe_at`.
- Sync pulses, outbound `_repl_peer_targets` wake lists, and read routers exclude quarantined peers immediately.
- Lightweight background checks evaluate expired `quota_reset_at` / `next_probe_at` timers (polling Neon REST API metadata only—without SQL compute wakeups—for Neon nodes, and bounded TCP/SQL probes for self-hosted/managed DSNs). As soon as a peer transitions back to `healthy`, the coordinator immediately re-arms outbound `_repl_peer_targets` and paused `origin = 'none'` subscriptions symmetrically between the recovered peer and all active healthy peers, catches up buffered changes and sequences, and restores full bidirectional sync automatically without manual intervention.
- In production (`EXONOVEL_ACTIVE_DB_NODE="auto"`), **ExoBackup** (`exosystems_pool.sync_console.provider_pool`, reached via `EXO_POOL_DB_URL` with fallback to the active database's `sync_console.provider_pool` and dynamic `NEON_EU_*` / `NEON_API_KEY*` environment scanning during cold start) serves as the canonical cross-application peer registry for **Exosystems** products managed from `exofactory.exosystems.net`. Zero Neon peer IDs or instance labels are hardcoded in application routing logic; adding a peer row to `exosystems_pool.sync_console.provider_pool` enrolls that peer automatically.
- `DualNeonRouter` evaluates Neon REST metadata (`0 CU` SQL wakeups) across discovered peers and enforces both compute and data-transfer quota ratios (`compute_usage_ratio < 1.0 && data_transfer_usage_ratio < 1.0`). Each peer's headroom score is `1.0 - max(compute_usage_ratio, data_transfer_usage_ratio)`.
- **Sticky Least-Consumed Rebalancing**: On boot, failover error, or scheduled rebalance interval (`EXO_REBALANCE_INTERVAL_HOURS`, default `4` hours — `6` metadata checks per peer per day with zero idle SQL wakes), the router selects the highest-headroom (least consumed) eligible peer. During scheduled rebalances, switching away from a healthy active writer requires a minimum headroom advantage (`EXO_REBALANCE_HYSTERESIS`, default `0.10` / 10 percentage points) to prevent flapping.
- **Data-Parity Promotion Gate**: Before promoting a candidate peer to serve active writes, the router enforces both pool metadata parity (`metadata.parityVerified !== false && metadata.backfillComplete !== false`) and a live SQL schema probe confirming required application tables (`public.user_profiles`, `public.works`, and `public.adr_records`) exist on the target database. Unverified or incomplete peers are skipped until parity completes.
- **Cross-App Pool Key & Encrypted Read-Only Pool Tunnel**: Encrypted pool credentials use **`EXO_POOL_KEY`** aligned to **ExoBackup**'s canonical 64-character master key (`sha256_12: ba0ed56c6647`; value never stored in Git) across **ExoBackup** (`/etc/exosystems/coordinator.env`), **ExoFactory** (`/etc/exofactory/env`), **ExoNovel** (`/opt/exonovel/env`), and `exonomyapp/exonovel` GitHub Actions Secrets. All `10/10` `enc:v1:` rows in `exosystems_pool.sync_console.provider_pool` decrypt cleanly under `EXO_POOL_KEY` (key derivation `SHA-256("exonovel-pool-v1:" + key)`). **ExoNovel** and **ExoFactory** reach `exosystems_pool` over the encrypted SSH tunnel `exosystems-pool-tunnel.service` (`127.0.0.1:5439 -> ExoBackup:5432`) via `EXO_POOL_DB_URL` using least-privilege PostgreSQL 18 role `exo_pool_ro` (`scram-sha-256` in `/var/lib/pgsql/18/data/pg_hba.conf` above loopback `trust`; `SELECT` only on `provider_pool`, `provider_pool_events`, and `sibling_accounts`; mutations denied). `db-neon-eu-03` (`wild-bird-15214951`) is encrypted and stored in `exosystems_pool.sync_console.provider_pool`; `db-neon-eu-04` (`proud-queen-68375779`) retains `secret_ref = 'env:NEON_EU_04'` because no corresponding API key is stored on **ExoBackup**, **ExoFactory**, or **ExoNovel**.

### 5. Shared Authentication Sessions Across Multiple Neon Projects
- Because each Neon Managed Auth branch isolates its own `neon_auth` schema, issuer URL, and signing keys after initial branch creation, rotating active database writers must not rotate the authentication issuer.
- The canonical architecture keeps authentication issuance on one centralized Exosystems auth service (Better Auth `jwt()` plugin with key rotation/grace period backed by a shared signing secret) while all database peers and applications (`exonovel`, `exofactory`, and future products) verify JWTs **statelessly** against the cached public JWKS endpoint (`/.well-known/jwks.json`) with short-lived JWT cookie caching. This decouples user sessions from writer swaps across Neon projects and eliminates cross-database session lookups.

## Consequences

- Zero continuous replication connections keep idle Neon peers sleeping at `0 CU` while still reacting to external peer writes within seconds.
- New Neon organizations, Supabase databases, and self-hosted PostgreSQL `18` servers (including **ExoBackup**) join the cluster dynamically via one automated onboarding workflow triggered when saving a peer row—requiring zero manual code wiring.
- Least-consumed sticky routing with 4-hour metadata checks, 10% hysteresis, and data-parity gating distributes monthly quota evenly without flapping or promoting unbackfilled databases.
- Exhausted or unreachable peers isolate cleanly without blocking ExoNovel operations and rejoin automatically upon quota reset or node recovery.
- Centralized auth issuance paired with stateless JWKS verification preserves active user sessions across writer rotations and Exosystems applications.

