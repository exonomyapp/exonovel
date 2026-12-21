---
status: superseded
date: 2026-12-17
decision-makers: ExoNovel Architecture
parent: ../002-data.md
superseded-by: 010-peer-pool-sync.md
related:
  - 001-neon.md
  - 006-rls-tenancy.md
  - ../006-stack/002-sync-workflows.md
status-note: "010-peer-pool-sync.md"
---

# 002-007. Dual-Neon Compute Budget Balancing, Pulsed Replication & Automated Failover

## Context and Problem Statement

ExoNovel persists application state (`public`, `neon_auth`), DBOS durable workflows (`dbos`), and Sync Console operational history (`sync_console`) across three databases (`exonovel`, `exoflow`, `exofactory`) hosted on Neon PostgreSQL 18.7 (`aws-eu-central-1`). Operations span two separate Neon organizations on independent Free Plan allocations (`100 CU-hours` and `5 GB` egress per project per billing period):

1. **Primary Instance (`curly-pine-66858617` / org `org-still-credit-09220145`)**: Credentials resolved via `NEON_API_KEY`, branch `production`, logical replication enabled (`wal_level = logical`), publications `exo_replication`, `exoflow_replication`, and `exofactory_replication`.
2. **Backup Instance (`frosty-smoke-40063762` / org `org-orange-waterfall-08691262`)**: Credentials resolved via `NEON_API_KEY_BACKUP`, branch `main`, subscriptions `exonovel_sub`, `exoflow_sub`, and `exofactory_sub`, currently running with `wal_level = replica`.

Direct Neon API and PostgreSQL inspection on `2026-12-17` identified four operational constraints requiring architectural standardization before automated cutover or traffic distribution:

- **Continuous replication prevents Scale-to-Zero**: Under Neon's serverless compute model, an active logical replication subscriber connection keeps the publisher compute marked continuously active (`0.25+ CU/hour`, exhausting `~180 CU-hours` over 30 days). Continuous streaming drove Primary consumption to `98.59 / 100.00 CU-hours` by mid-December while Backup sat at `0.14 / 100.00 CU-hours`. Conversely, Neon removes inactive replication slots automatically after approximately `40 hours`.
- **Incomplete historical backfill**: Although PostgreSQL `pg_subscription_rel` reported `srsubstate = 'r'` and `lag_bytes = 0` for newly arriving WAL transactions, initial snapshot synchronization omitted historical rows on `24+` non-empty tables in `exonovel` (including `sync_console.session_events`, `sync_console.baselines`, `sync_console.memory_op_events`, `public.adr_records`, `public.scratchpad_updates`, `public.billing_ledger`, `public.group_members`, `public.dear_world_guide_translations`, `public.user_identities`, `public.user_personas`, `neon_auth.account`, and `dbos.workflow_status`) and `3` tables in `exoflow`.
- **PostgreSQL 18 sequence exclusion**: Native logical replication in PostgreSQL 18 replicates table row mutations without transferring sequence values. All serial/identity sequences on Backup remained uninitialized (`null`/`1`), creating immediate primary-key collision failures upon write promotion.
- **Single-direction topology constraints**: Uncontrolled writes to both instances under one-way replication produce silent divergence, while continuous two-way replication keeps both computes permanently awake and exceeds the combined monthly Free compute capacity.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

### 1. Historical Parity Backfill & PostgreSQL 18 Sequence Synchronization

- Perform a deterministic backfill across `exonovel`, `exoflow`, and `exofactory` for every table with row-count drift between Primary and Backup (including `neon_auth.*`, `public.*`, `sync_console.*`, and `dbos.*`), validating row-count parity per relation across both instances.
- Immediately following backfill and at the conclusion of every synchronization cycle, advance every PostgreSQL sequence on the standby database via `setval` to match the maximum primary-key value / source `last_value`, compensating for PostgreSQL 18's lack of native `FOR ALL SEQUENCES` replication.
- Verify PgBouncer transaction pooling (`-pooler`) and Managed Better Auth (`NEON_AUTH_BASE_URL`, `NEON_AUTH_JWKS_URL`) readiness on the Backup project prior to enabling automated failover routing.

### 2. Pulsed Logical Replication Preserving Scale-to-Zero

- Operate logical subscriptions in **pulsed catch-up mode** rather than permanently open 24/7 streams:
  1. Enable standby subscriptions (`ALTER SUBSCRIPTION ... ENABLE`).
  2. Poll publisher replication slots (`pg_replication_slots`) and subscriber apply workers (`pg_stat_subscription`) until `lag_bytes = 0` and zero relations remain outside `'r'` (`ready`).
  3. Run the deterministic sequence `setval` pass across all user schemas.
  4. Pause subscriptions (`ALTER SUBSCRIPTION ... DISABLE`) so network connections close and Neon's 5-minute Scale-to-Zero idle suspension triggers cleanly on both computes when application traffic is idle.
- Schedule sync pulses automatically (for example every `6`–`12` hours or after write bursts) strictly inside Neon's `~40`-hour inactive replication slot retention ceiling so replication slots are never purged due to inactivity.
- **No external-writer push trigger (single-writer freeze while failed over)**: Neon PostgreSQL does not emit cross-cluster webhooks or push notifications to Backup when external processes write to Primary tables. Pulsed synchronization fires strictly on a timed interval **only while Primary is the designated active writer**. While Backup is the active writer, Standby subscriptions remain `DISABLED` and pulses are skipped intentionally to prevent split-brain primary-key collisions and keep an exhausted or suspended Primary asleep (`Scale-to-Zero`).

### 3. Single-Writer Governance, Read Distribution & Quota-Aware Failover

- **Active Writer Pinning**: Route all mutating writes (`INSERT`, `UPDATE`, `DELETE`, DDL migrations, DBOS workflow checkpoints, and `crates/server` tenant transactions) strictly to the currently designated active writer (`Primary` or promoted `Standby`), preventing split-brain data divergence.
- **Read-Split Load Balancing**: Route idempotent read-only queries (`GET` documentation queries, session history views, catalog/feed lookups) through a configurable read-balancing policy that can spread read load across both healthy instances when maximizing throughput, or bias reads toward a single active node when minimizing standby wakeups preserves compute headroom.
- **Quota & Health Cutover Coordinator (`crates/server` + Sync Console `neonDb.ts`)**:
  - Poll Neon REST API v2 project telemetry (`compute_time_seconds`, `active_time_seconds`, `data_transfer_bytes`, and billing period bounds) and endpoint states (`active`, `idle`, `suspended`) using `NEON_API_KEY` and `NEON_API_KEY_BACKUP` via a two-phase startup sequence: evaluate control-plane metadata and Backup eligibility across both instances first, elect the active writer from quota/endpoint status before opening PostgreSQL sockets, and only then execute `SELECT 1` against the elected writer (avoiding startup SQL probes, TCP stalls, or compute wakeups on an exhausted or suspended Primary).
  - Trigger automatic promotion of the healthy standby when the active writer reaches a configurable monthly consumption watermark (default `95%` / `95.0 CU-hours`), reports `423`/quota-lock API errors, enters a `suspended` endpoint state, or fails SQL health probes.
  - Execute a final pre-cutover catch-up pulse and sequence synchronization (when the outgoing primary remains reachable), atomically switch active pooled and unpooled connection targets (`DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `DBOS_SYSTEM_DATABASE_URL`) to the promoted instance, and cease replication chatter toward the exhausted instance until its billing period resets.
- **Billing-Cycle Reset & Reverse Re-Synchronization**: Upon monthly quota reset on the previously exhausted project, enable controlled catch-up synchronization from the active writer (promoting `wal_level = logical` if required for reverse logical streaming or executing a snapshot/backfill refresh) before re-entering normal balanced failover readiness.

### 4. Dynamic Dual-Neon Auth Endpoint Resolution & Failover

- **Dynamic Managed Auth Discovery (`crates/server`)**: Rather than pinning `/api/auth-config` and JWT verification to static startup environment variables pointing solely to Primary (`NEON_AUTH_BASE_URL` / `NEON_AUTH_JWKS_URL`), `DualNeonRouter` resolves each instance's Better Auth endpoints (`base_url`, `jwks_url`) directly from Neon REST API v2 (`GET /projects/{project_id}/branches/{branch_id}/auth`), honoring optional explicit per-node overrides (`NEON_AUTH_BASE_URL` + `NEON_AUTH_JWKS_URL` for Primary, `NEON_AUTH_BASE_URL_BACKUP` + `NEON_AUTH_JWKS_URL_BACKUP` for Backup).
- **Active-Writer Auth Config Routing**: Both `/api/auth-config` (`authConfigured`, `authUrl`) and `/api/health` (`services.auth`) read the currently active writer's resolved Auth endpoints dynamically (falling back to startup environment values only when `DualNeonRouter` has not resolved any active endpoint). Production deployments switch clients cleanly onto the promoted node's Better Auth host without manual environment file edits or process restarts.
- **URL-Keyed Multi-Issuer JWKS Verification (`auth.rs`)**: `JwksCache` indexes fetched JWK sets by `jwks_url` (`HashMap<String, (Instant, JwkSet)>`). `verify_neon_auth_token` evaluates verification candidates in deterministic priority order:
  1. The active writer's `(base_url, jwks_url)` (network fetch allowed).
  2. The standby node's `(base_url, jwks_url)` only if non-duplicate, allowing live JWKS network fetches exclusively when the standby node is reachable and within compute budget (otherwise validating solely against already-cached standby JWKS in memory without waking or probing an exhausted/suspended node).
  3. Any startup fallback `(neon_auth_base_url, neon_auth_jwks_url)` not already represented.
- **Non-Owner Runtime Role (`NOBYPASSRLS`) & Backup Auth Parity**:
  - `ensure_rls_policies` configures the PostgreSQL runtime role via `ALTER ROLE {runtime_role} NOCREATEROLE NOCREATEDB NOBYPASSRLS` rather than `NOSUPERUSER` (which Neon's non-superuser owner role rejects with SQLSTATE `42501`), keeping transaction-level grants reliable across both instances.
  - Standby Neon Managed Auth provisioning preserves replicated `neon_auth` identities (`user`, `account`, `session`), replicates trusted application origins and `email_and_password` behavior, configures standard OAuth providers (`google`), and requires external registration of Standby's OAuth callback URL (`.../auth/callback/google`) in Google Cloud Console plus optional custom SMTP credentials if replacing Neon's built-in sender.

### Consequences

- Both Neon instances can scale to zero (`0 CU`) during idle windows instead of draining `~180 CU-hours/month` continuously for keepalive replication traffic, stretching combined Free-tier capacity across the month.
- Automated cutover avoids December compute-exhaustion outages across both the ExoNovel Rust application (`crates/server`) and Sync Console / DBOS persistence (`sync-console/server`).
- Backfill parity, `setval` synchronization, and dynamic Dual-Neon Auth resolution eliminate missing auth/session/workspace history, primary-key sequence collisions, and stale Primary Better Auth redirects when traffic fails over to Backup.
- Pulsed synchronization introduces a bounded RPO equal to the time since the last sync pulse (while pre-cutover watermark failover triggers a final zero-lag flush whenever the outgoing primary is still online).

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
