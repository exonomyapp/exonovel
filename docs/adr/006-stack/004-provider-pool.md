---
status: accepted
date: 2026-12-21
decision-makers: ExoNovel Architecture
parent: ../006-stack.md
related:
  - ../002-data/008-key-pool.md
  - ../002-data/010-peer-pool-sync.md
  - ../014-agent-memory/006-handoff-continuity.md
---

# 006-004. Unified Provider & Credential Pool, Mid-Task Key Rotation & Automated Onboarding

## Context and Problem Statement

ExoNovel and its development orchestration depend on external services whose keys, endpoints, and quotas fluctuate independently: managed and self-hosted PostgreSQL (`neon`, `supabase`, `postgres_self_hosted`), inference providers (`opencode`, `nvidia_nim`, `openrouter`, `google_ai_studio`, `groq`, `cerebras`, `mistral`), transactional/auth email (`brevo`), OAuth identity (`google`), repository access (`github`), and control-plane onboarding (`hub`). Single static environment variables cannot rotate keys mid-task upon `429`/`402`/`423` failures or onboard new accounts cleanly.

## Decision Drivers

* Every external credential and database peer must live in one encrypted, queryable registry with health, quota, cooldown, and audit tracking.
* Rate-limited or exhausted inference keys must rotate mid-task without losing completed subagent progress.
* Raw decrypted secrets must remain strictly server-side and never appear in client responses or Git.
* ExoNovel must consume the registry strictly as an application and never act as an onboarding hub.

## Considered Options

* **Per-service single environment variables with manual rotation**
* **Unified AES-256-GCM encrypted provider pool (`sync_console.provider_pool`) with automatic mid-task failover**

## Decision Outcome

Chosen option: **Unified AES-256-GCM encrypted provider pool (`sync_console.provider_pool`) with automatic mid-task failover**, because it applies uniform health, cooldown, encryption, and recovery mechanics across databases, inference providers, email, OAuth, repository credentials, and control-plane tokens.

### 1. Single Unified Registry (`sync_console.provider_pool`)

* Stores `entry_id`, `service_kind` (`database`, `inference`, `email`, `oauth`, `repo`, `hub`), `provider`, `label`, `role_or_tier`, `priority`, `status` (`healthy`, `rate_limited`, `exhausted`, `offline`, `disabled`), masked preview (`****last4`), AES-256-GCM ciphertext (`enc:v1:...` backed by shared `EXO_POOL_KEY`, with read-fallback to `DID_KEY_ENCRYPTION_SECRET`) or environment reference (`env:...`), routing `metadata` JSONB (including `parityVerified` and `backfillComplete`), `usage_ratio`, `cooldown_until`, `quota_reset_at`, and `next_probe_at`.
* Audit events persist in `sync_console.provider_pool_events` separately from `sync_console.session_events`.
* Coordinator (`pool_coordinator.mjs` on `127.0.0.1:3890`), ExoFactory, and ExoNovel read the canonical cross-application registry (`exosystems_pool.sync_console.provider_pool`) over encrypted loopback SSH tunnel `127.0.0.1:5439` (`EXO_POOL_DB_URL`, least-privilege read-only role `exo_pool_ro` with `scram-sha-256`).

### 2. Automatic Rate-Limit Swap & Mid-Task Continuation

* `crates/server/src/cms.rs` and `scripts/memory/mem.py` acquire credentials dynamically from the pool prior to execution.
* On HTTP `429`, `402`, `423`, authentication failure, or provider rate-limit telemetry, callers report to `/internal/mem-dbos/pool/report`, transitioning the entry into `rate_limited` or `exhausted` with a cooldown window.
* Interrupted `mem.py opencode-run` subtasks flush completed SQLite outbox steps to centralized DBOS (`sync_console.opencode_sessions` / `opencode_messages`), acquire the next healthy key for that provider (or fallback provider), record a `pool-failover` checkpoint, and resume execution automatically.

### 3. Automated Onboarding & External Provider Boundaries

* Adding a Neon API key, self-hosted PostgreSQL DSN, inference key, or Brevo credential in Sync Console validates connectivity, provisions database roles/replication/Auth SMTP/domains where supported, and activates pool participation automatically.
* **Google OAuth Redirect URI Boundary**: Google Cloud exposes no public REST API or `gcloud` CLI command to mutate `Authorized redirect URIs` on user-facing Web Application OAuth 2.0 Client IDs (`gcloud iam oauth-clients` applies only to Workforce/Workload Identity Federation). Dynamic peer OAuth callbacks route through the single static gateway callback (`https://exonovel.exosystems.net/api/oauth/google/callback`, Better Auth `oAuthProxy` pattern) while retaining registered direct callbacks.
* **Brevo Automation**: Transactional sender registration uses Brevo REST API (`POST /v3/senders` with `BREVO_API_KEY`), and stored `BREVO_SMTP_KEY` provisions `email_provider` on onboarded Neon Auth branches via Neon API v2 (`PATCH .../auth/email_provider`).

### 4. Telemetry Parity, Forecasting, Priority Tuning & Host Monitoring

* **All-Peer Metadata Refresh & Configurable Cadence**: Every enabled Neon peer inside `sync_console.provider_pool` refreshes quota and usage metadata via Neon API v2 using its own decrypted `enc:v1:` management key (metadata-only REST calls; zero compute wakeups). Refresh cadence persists server-side inside `sync_console.settings` (`poolStatsRefreshMinutes`, default `60`, selectable across `15`, `30`, `60`, `360` minutes, or `0` for manual-only).
* **Active Compute vs. Compute Quota**: `active_time_seconds` measures wall-clock duration the compute endpoint stayed awake, while `compute_time_seconds` measures CU-weighted usage (`CU × seconds`). Their ratio (`compute_time_seconds / active_time_seconds`) reports average compute size in CUs, surfacing autoscaling or wake-loop overhead rather than duplicating remaining monthly budget.
* **Baseline-Aware Storage Forecasting**: Monthly storage countdowns never divide total database size by elapsed days since billing-period start, because restored baseline data inflates apparent daily growth. Instead, each refresh appends timestamped points to `metadata.storageHistory`, derives organic daily growth strictly from `(latestBytes - baselineBytes) / elapsedDays`, projects month-end size to the final day of the calendar month inside the expanded row chart against the `512 MB` (0.5 GB) free-tier cap, and reports `stable` whenever organic growth is negligible or insufficient elapsed history exists.
* **Priority Auto-Tuning & Manual Override**: Numeric `priority` (`1..999`, lower values preferred) governs selection order. When `metadata.priorityAutoTune` is enabled (default `true`), any enabled peer forecasting compute, transfer, or organic storage exhaustion before month-end steps its priority upward (`+10`, capped below `900`) to reduce selection likelihood; once forecasts clear month-end safely, priority steps back toward `metadata.basePriority` (`-5`). Operators can adjust priority manually at any time or disable auto-tuning per peer via `PATCH /api/admin/pool/:entryId/priority`.
* **Last-Used Timestamp Discipline**: Database routing updates `last_used_at` (throttled in memory to avoid write chatter) whenever a connection/pool routes active traffic to a peer. The UI omits the clock indicator entirely whenever `lastUsedAt` is null so idle rows never render empty chrome.
* **ExoBackup Host Monitoring Footprint**: Because ExoBackup runs with approximately `1.67 GB` RAM (`~1.0 GB` available beside PostgreSQL 18), running traditional **Prometheus + Grafana + exporters** (`~700 MB – 1 GB+` RAM) risks out-of-memory kills. Light host telemetry (RAM, disk, database sizes, replication slots) populates `db-pg-alibaba-01` directly via coordinator snapshots, and any future time-series dashboard stack uses **VictoriaMetrics (single-node) + Grafana + `node_exporter` + `postgres_exporter`** (`~300–500 MB` RAM).

### Consequences

* Good, because multi-account keys rotate automatically on rate limits without dropping long-running subtasks.
* Good, because databases, inference models, email, and repo credentials share one consistent health, cooldown, and recovery engine.
* Good, because raw secrets never leave server processes or appear in Git.
* Bad, because rotating `EXO_POOL_KEY` requires coordinated updates across all participating runtime environments.

### Confirmation

* Verified via pool decryption checks, least-privilege `exo_pool_ro` role tests, and `POST /api/admin/pool/entries` validation.

## More Information

* Live key inventory and secret propagation details reside in [docs/ops/pool-operations.md](../../ops/pool-operations.md).
