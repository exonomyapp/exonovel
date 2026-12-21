---
status: accepted
date: 2026-12-21
parent: ../006-stack.md
related:
  - ../002-data/008-key-pool.md
  - ../002-data/010-peer-pool-sync.md
  - ../014-agent-memory/006-handoff-continuity.md
---

# 006-004. Unified Provider & Credential Pool, Mid-Task Key Rotation & Automated Onboarding

## Context and Problem Statement

ExoNovel and its development toolchain depend on heterogeneous external services—managed and self-hosted PostgreSQL databases, inference APIs, transactional email, OAuth identity, repository access, and workspace onboarding—whose quotas and availability fluctuate independently. Separate single-value environment variables cannot swap keys mid-task upon `429`/`402`/`423` failures or onboard new provider accounts without manual edits.

## Decision Drivers

* Every external credential and database peer must live in one encrypted, queryable registry with health, quota, cooldown, and audit tracking.
* Rate-limited or exhausted inference keys must rotate mid-task without losing completed subagent progress.
* Raw decrypted secrets must remain strictly server-side and never appear in client responses or Git.
* Control-plane onboarding belongs exclusively to ExoFactory and the encrypted coordinator pool—never inside ExoNovel.

## Considered Options

* **Per-service single environment variables with manual rotation**
* **Unified AES-256-GCM encrypted provider pool (`sync_console.provider_pool`) with automatic mid-task failover**

## Decision Outcome

Chosen option: **Unified AES-256-GCM encrypted provider pool (`sync_console.provider_pool`) with automatic mid-task failover**, because it applies uniform health, cooldown, encryption, and recovery mechanics across databases, inference providers, email, OAuth, repository credentials, and control-plane tokens.

### Architectural Rules

1. **Single Unified Registry (`sync_console.provider_pool`)**:
   * Stores `entry_id`, `service_kind` (`database`, `inference`, `email`, `oauth`, `repo`, `hub`), `provider`, `label`, `role_or_tier`, `priority`, `status` (`healthy`, `rate_limited`, `exhausted`, `offline`, `disabled`), masked preview (`****last4`), AES-256-GCM ciphertext (`enc:v1:...` wrapped with shared `EXO_POOL_KEY`) or environment reference (`env:...`), routing `metadata` JSONB (including `parityVerified` and `backfillComplete`), `usage_ratio`, `cooldown_until`, `quota_reset_at`, and `next_probe_at`.
   * Audit events persist in `sync_console.provider_pool_events` separately from `sync_console.session_events`.
   * Applications and ExoFactory read the canonical cross-application registry over an encrypted loopback SSH tunnel (`EXO_POOL_DB_URL`) using a least-privilege read-only role.
2. **Automatic Rate-Limit Swap & Mid-Task Continuation**:
   * `crates/server/src/cms.rs` and `scripts/memory/mem.py` acquire credentials dynamically from the pool before execution.
   * On HTTP `429`, `402`, `423`, authentication failure, or rate-limit telemetry, callers report the outcome to `/internal/mem-dbos/pool/report`, transitioning the entry into `rate_limited` or `exhausted` with a cooldown window.
   * Interrupted `mem.py opencode-run` subtasks flush SQLite outbox steps to DBOS, acquire the next healthy key, record a `pool-failover` checkpoint, and resume execution automatically.
3. **Automated Onboarding & External Provider Boundaries**:
   * Saving a database peer, inference key, or email credential in Sync Console validates connectivity and activates pool participation automatically.
   * Because Google Cloud exposes no public REST API or CLI to mutate `Authorized redirect URIs` on user-facing Web OAuth 2.0 Client IDs, dynamic peer OAuth callbacks route through the single static gateway callback (`https://exonovel.exosystems.net/api/oauth/google/callback`).
   * Transactional sender registration uses Brevo REST API (`POST /v3/senders`), and stored `BREVO_SMTP_KEY` provisions `email_provider` on onboarded Neon Auth branches via Neon API v2 (`PATCH .../auth/email_provider`).

### Consequences

* Good, because multi-account keys rotate automatically on rate limits without dropping long-running subtasks.
* Good, because databases, inference models, and email share one consistent health, cooldown, and recovery engine.
* Good, because raw secrets never appear in Git or browser payloads.
* Bad, because adding or rotating `EXO_POOL_KEY` requires updating all participating runtime environments together to keep decryption aligned.

### Confirmation

* Verified via pool decryption checks, least-privilege read-only role tests, and `POST /api/admin/pool/entries` onboarding validation.
