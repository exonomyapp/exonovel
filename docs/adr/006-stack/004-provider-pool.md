# 006-004. Unified Provider & Credential Pool, Mid-Task Key Rotation & Automated Onboarding

Date: 2026-12-18
Status: Accepted
Parent: [006-stack](../006-stack.md)
Related: [002-008](../002-data/008-key-pool.md), [002-010](../002-data/010-peer-pool-sync.md), [005-003](../005-docs-ui/003-maturity-cms.md), [014-006](../014-agent-memory/006-handoff-continuity.md)

## Context

ExoNovel and its development orchestration depend on multiple external infrastructure and AI services whose keys, endpoints, and quotas fluctuate independently:
1. Managed and self-hosted PostgreSQL backends (`neon`, `supabase`, `postgres_self_hosted`).
2. Headless and interactive inference providers (`opencode`, `nvidia_nim`, `openrouter`, `google_ai_studio`, `groq`, `cerebras`, `mistral`).
3. Transactional/auth email (`brevo`) and OAuth identity providers (`google`, `github`).

Previously, only single environment variables or separate failover lists existed per service, preventing mid-task key failover when an OpenCode or inference account encountered rate limits (`429`) or quota depletion (`402`/`423`), and requiring manual steps to onboard new providers.

## Decision

### 1. Single Unified Pool Registry (`sync_console.provider_pool`)
- Consolidate all service resources, database peers, source-control credentials, hub credentials, and provider API keys into `sync_console.provider_pool` plus audit log `sync_console.provider_pool_events`, with **ExoBackup** (`exosystems_pool.sync_console.provider_pool`) acting as the canonical cross-application source of truth across **Exosystems** apps managed from `exofactory.exosystems.net`.
- Each record stores `entry_id`, `service_kind` (`database`, `inference`, `email`, `oauth`, `repo`, `hub`), `provider`, `label`, `role_or_tier`, `priority`, `status` (`healthy`, `rate_limited`, `exhausted`, `offline`, `disabled`), a masked preview (`****last4`), an encrypted secret (`enc:v1:...` using AES-256-GCM backed by shared **`EXO_POOL_KEY`**, with read-fallback to `DID_KEY_ENCRYPTION_SECRET`) or environment key reference (`env:...`), structured routing `metadata` JSONB (including `parityVerified` and `backfillComplete` promotion flags), `usage_ratio`, `cooldown_until`, `quota_reset_at`, and `next_probe_at`.
- Production CI/CD, **ExoBackup** (`pool_coordinator.mjs` on `127.0.0.1:3890`), **ExoFactory**, and Sync Console encrypt and decrypt live provider secrets inside `sync_console.provider_pool` using the single shared **`EXO_POOL_KEY`** aligned to **ExoBackup**'s canonical 64-character master key (`sha256_12: ba0ed56c6647`, stored in `/etc/exosystems/coordinator.env`, `/etc/exofactory/env`, `/opt/exonovel/env`, and `exonomyapp/exonovel` GitHub Actions Secrets; value never committed to Git). **ExoNovel** and **ExoFactory** read `exosystems_pool` over encrypted loopback tunnel `127.0.0.1:5439 -> ExoBackup:5432` (`EXO_POOL_DB_URL`, least-privilege role `exo_pool_ro` with `scram-sha-256`). Raw secrets never leave server-side processes or appear in UI responses. **ExoNovel** consumes this registry strictly as an application and never serves as an onboarding hub.

### 2. Automatic Rate-Limit Swap & Mid-Task Continuation
- Both `crates/server/src/cms.rs` and `scripts/memory/mem.py` acquire credentials dynamically from the unified pool prior to inference execution.
- When any key returns HTTP `429`, `402`, `423`, authentication failure, or provider rate-limit telemetry:
  1. The caller reports the failure to `/internal/mem-dbos/pool/report`, transitioning that entry into `rate_limited` or `exhausted` with a cooldown window (`cooldown_until` / `quota_reset_at`).
  2. For `mem.py opencode-run` subtasks interrupted mid-flight, `mem.py` immediately flushes completed SQLite outbox steps to centralized DBOS (`sync_console.opencode_sessions` / `opencode_messages`), acquires the next healthy key in the pool for that provider (or fallback provider), records a durable `pool-failover` checkpoint, and automatically re-invokes `opencode` with session continuation context so the interrupted task completes seamlessly.

### 3. Automated Onboarding & External Provider Boundaries
- Adding a Neon API key, self-hosted PostgreSQL DSN, inference key, or Brevo credential in Sync Console automatically validates connectivity, provisions database roles/replication/Auth SMTP/domains where supported, and activates pool participation immediately.
- **Google OAuth Redirect URI Boundary**: Verified against Google Cloud Platform documentation (`2026-12-18`), Google Cloud exposes no public REST API or `gcloud` CLI command to mutate `Authorized redirect URIs` on user-facing Web Application OAuth 2.0 Client IDs (`gcloud iam oauth-clients` is restricted to Workforce/Workload Identity Federation). To support seamless addition of new Auth peers without per-instance Google Cloud Console edits, ExoNovel routes new dynamic/peer OAuth callbacks through ExoNovel's own single static gateway callback (`https://exonovel.exosystems.net/api/oauth/google/callback` / Better Auth `oAuthProxy` pattern), while retaining direct Neon Auth callback URLs where already registered.
- **Brevo Automation**: Transactional sender registration uses Brevo's REST API (`POST /v3/senders` with `BREVO_API_KEY`), and stored `BREVO_SMTP_KEY` automatically provisions `email_provider` on every newly onboarded Neon Auth branch via Neon API v2 (`PATCH .../auth/email_provider`).

## Consequences

- Multi-account API keys across OpenCode, NVIDIA NIM, OpenRouter, Gemini, and future services rotate dynamically on rate limits without dropping long-running orchestrator tasks.
- Managed and self-hosted databases share the exact same health, exhaustion, cooldown, and recovery engine as AI/email providers.
- Onboarding new external accounts is driven from one central Sync Console pool interface and API.
