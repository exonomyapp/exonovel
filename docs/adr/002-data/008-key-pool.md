# 002-008. Multi-Account Encrypted Credential Pool, Metadata Co-Retrieval & Load-Balanced Rotation

Date: 2026-12-17
Status: Proposed
Parent: [002-data](../002-data.md)
Related: [002-006](006-rls-tenancy.md), [002-007](007-neon-failover.md), [005-003](../005-docs-ui/003-maturity-cms.md), [006-002](../006-stack/002-sync-workflows.md), [014-agent-memory](../014-agent-memory.md)

## Context

ExoNovel relies on external infrastructure and AI model services across three runtime layers: the compiled Rust server (`crates/server/src/db.rs` and `crates/server/src/cms.rs`), Sync Console + DBOS background services (`sync-console/server/`), and agent memory tooling (`scripts/memory/mem.py`). Current integrations exhibit four structural limitations when scaling beyond single environment variables:

1. **Fixed two-slot Neon configuration (`002-007`)**: Environment-based Dual-Neon failover supports only a fixed `primary` (`NEON_API_KEY`) and `backup` (`NEON_API_KEY_BACKUP`) pair, rather than an arbitrary pool of organization-level Neon accounts, projects, branches, and databases discovered dynamically.
2. **Single-key AI and automation bottlenecks**: Services including OpenCode (`scripts/memory/mem.py`), NVIDIA NIM (`NVIDIA_NIM_API_KEY` / `NVIDIA_API_KEY`), OpenRouter (`OPENROUTER_API_KEY`), Google AI Studio (`GEMINI_API_KEY`), Groq, and future providers bind to one environment secret per provider. When a key hits rate limits (`429`), monthly quota exhaustion (`402`/`423`), or upstream stalls, requests cannot transparently rotate to sibling keys for the same provider.
3. **Fragmented per-account configuration**: Switching accounts—especially across Neon organizations—requires not only the secret API key, but also co-located operational parameters such as base endpoint URLs, organization/project/branch identifiers, default and auxiliary database names (`exonovel`, `exoflow`, `exofactory`), role names, allowed model IDs, and custom headers.
4. **Uneven quota utilization**: Static primary-first selection exhausts one key or Free-tier compute quota before distributing load across available sibling credentials.

## Decision

### 1. Single Encrypted Relational Credential Registry (`service_credentials`)

Consolidate multi-account external service keys and their co-located routing metadata into a centralized PostgreSQL table (`public.service_credentials`, replicated across synchronized Neon instances with strict non-owner access restriction):

```sql
CREATE TABLE IF NOT EXISTS public.service_credentials (
    credential_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    provider               TEXT NOT NULL,              -- 'neon', 'opencode', 'nvidia_nim', 'openrouter', 'google_ai_studio', 'groq', future keys
    account_label          TEXT NOT NULL,              -- Human-readable label (never contains secret material)
    key_fingerprint        TEXT NOT NULL,              -- SHA-256 hex digest prefix + masked last-4 identifier for audit/UI display
    encrypted_secret       TEXT NOT NULL,              -- Envelope-encrypted key blob (AES-256-GCM or Vault transit ciphertext)
    key_version            INTEGER NOT NULL DEFAULT 1, -- Master KEK generation for zero-downtime key rotation
    base_url               TEXT,                       -- Optional service root URL / endpoint override
    endpoint_path          TEXT,                       -- Optional path template or API subpath
    org_id                 TEXT,                       -- Provider organization ID (e.g., Neon org_id)
    project_id             TEXT,                       -- Provider project ID (e.g., Neon project_id)
    branch_name            TEXT,                       -- Target branch name (e.g., Neon production/main)
    database_name          TEXT,                       -- Primary target database name
    extra_databases        JSONB NOT NULL DEFAULT '[]'::jsonb, -- Auxiliary databases (e.g., ["exofactory", "exoflow"])
    role_name              TEXT,                       -- Database or service role name
    model_allowlist        JSONB NOT NULL DEFAULT '[]'::jsonb, -- Optional provider model constraints
    config_params          JSONB NOT NULL DEFAULT '{}'::jsonb, -- Extensible per-provider parameters & non-secret headers
    status                 TEXT NOT NULL DEFAULT 'active',     -- 'active' | 'cooling_down' | 'exhausted' | 'recovering' | 'disabled'
    weight                 INTEGER NOT NULL DEFAULT 100,       -- Relative weighted selection bias
    priority_tier          INTEGER NOT NULL DEFAULT 1,         -- Optional tier grouping before cross-tier fallback
    concurrency_limit      INTEGER,                    -- Optional max simultaneous in-flight operations
    in_flight_count        INTEGER NOT NULL DEFAULT 0,
    quota_used_ratio       DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    quota_watermark_ratio  DOUBLE PRECISION NOT NULL DEFAULT 0.95,
    requests_remaining     BIGINT,                     -- Updated from X-RateLimit-Remaining-* response headers
    tokens_remaining       BIGINT,
    rate_limit_reset_at    TIMESTAMPTZ,
    quota_period_end       TIMESTAMPTZ,
    cooldown_until         TIMESTAMPTZ,                -- Circuit-breaker / Retry-After release timestamp
    consecutive_failures   INTEGER NOT NULL DEFAULT 0,
    last_used_at           TIMESTAMPTZ,
    last_success_at        TIMESTAMPTZ,
    last_error             TEXT,
    created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (provider, key_fingerprint)
);
```

- **Atomic Co-Retrieval**: Selecting a credential fetches `encrypted_secret`, `key_version`, `base_url`, `endpoint_path`, `org_id`, `project_id`, `branch_name`, `database_name`, `extra_databases`, `role_name`, `model_allowlist`, and `config_params` in a single query (`SELECT ... FROM public.service_credentials`), guaranteeing that account routing switches all dependent parameters atomically alongside the key.
- **Extensibility Without DDL Changes**: Any new future provider registers cleanly by inserting rows under a distinct `provider` identifier and storing provider-specific metadata in `config_params` (`JSONB`).

### 2. Envelope Encryption, Secret Isolation & Database-Independent Wrapping Key

- **Encrypted at Rest (Zero Plaintext Columns)**: Every `encrypted_secret` is sealed prior to persistence using ExoNovel's existing cryptographic primitives:
  - Optional external KMS / HashiCorp Vault Transit encryption (`VAULT_ADDR`, `VAULT_TOKEN`, `VAULT_TRANSIT_KEY`), matching `crates/server/src/connected_apps.rs`.
  - Built-in authenticated `AES-256-GCM` envelope encryption (`aes-gcm` `0.10`, `nonce.tag.ciphertext` format) bound with Additional Authenticated Data (`provider || ':' || credential_id || ':' || key_version`) so ciphertext cannot be transplanted across rows or providers.
- **Database-Independent Master Key (`EXONOVEL_CREDENTIAL_MASTER_KEY`)**: The master wrapping key (KEK) derives exclusively from a dedicated server-side master secret (`EXONOVEL_CREDENTIAL_MASTER_KEY` or `DID_KEY_ENCRYPTION_SECRET`) and must **never** fall back to `DATABASE_URL`. Decoupling the KEK from individual database connection strings ensures failover or rotation across Neon organizations never invalidates encrypted credential rows.
- **Zero-Downtime KEK Rotation**: Each row tracks `key_version`. Rotations increment `key_version` lazily on update or via a single background re-wrap sweep without service downtime.
- **Strict Read Isolation**: `public.service_credentials` is locked via PostgreSQL `REVOKE ALL ON public.service_credentials FROM PUBLIC` and excluded from end-user `NOBYPASSRLS` application queries (`crates/app`), allowing access solely to privileged backend runtime services and internal tooling bridges. API responses, UI management views, logs, and ADRs expose only `account_label`, masked `key_fingerprint`, health metrics, and non-secret parameters—never plaintext keys.

### 3. Bootstrap Protocol for Multi-Org Neon Discovery

To avoid circular dependency when discovering Neon credentials stored inside PostgreSQL itself:

1. **Cold-Boot Seed Resolution**: Runtime initialization inspects process environment seeds (any configured `NEON_API_KEY*` / `DATABASE_URL*` or an encrypted local emergency seed cache synchronized from prior healthy boots) and executes the two-phase metadata-first selection protocol (`002-007`) to connect to the first healthy, within-budget Neon endpoint without probing exhausted/suspended primaries.
2. **Table Hydration**: Once connected, the coordinator queries `SELECT ... FROM public.service_credentials WHERE provider = 'neon' AND status != 'disabled'` to merge all stored Neon organization keys and co-located project/branch/database rows into the live cluster pool (`2..N` accounts).
3. **Sync Parity**: Credential additions, status updates, and Neon billing-period rollovers replicate across active Neon database instances during Sync Console pulses (`002-007`) so every replica retains an up-to-date copy of the complete `N`-account registry.

### 4. Unified Quota-Aware & Health-Aware Load Balancing Protocol

Requests across every provider draw from a shared selection algorithm that actively balances load across all eligible credentials rather than exhausting a single credential sequentially:

- **Eligibility Filter**: Candidate rows must satisfy `status IN ('active', 'recovering')`, `(cooldown_until IS NULL OR cooldown_until <= NOW())`, `quota_used_ratio < quota_watermark_ratio`, and `(concurrency_limit IS NULL OR in_flight_count < concurrency_limit)`. Recovering rows accept at most `1` canary request at a time after `cooldown_until` expires.
- **Stateless API Key Load Balancing (`opencode`, `nvidia_nim`, `openrouter`, `google_ai_studio`, `groq`, future providers)**:
  - Score eligible candidates using **Least-In-Flight + Remaining-Capacity + Least-Recently-Used Dispersion**: prioritize lowest `(in_flight_count / GREATEST(weight, 1))`, break ties by highest known `requests_remaining` / `tokens_remaining` headroom and lowest `quota_used_ratio`, and rotate across oldest `last_used_at` so traffic spreads evenly across the key pool.
  - Execute real-time header feedback on every response: parse `Retry-After`, `X-RateLimit-Remaining-*`, and `X-RateLimit-Reset-*` headers synchronously to update `requests_remaining`, `tokens_remaining`, and preemptive `cooldown_until` when remaining capacity hits `0`.
- **Stateful Neon Multi-Account Load Balancing (`neon`)**:
  - Maintain strict **single active writer** governance at any instant (`002-007`) to avoid split-brain writes, choosing the lowest `quota_used_ratio` healthy Neon account (with hysteresis/stickiness or scheduled rotation windows across orgs so monthly CU-hours distribute across `N` Neon organizations) and syncing standby Neon databases via pulsed logical replication + sequence alignment (`setval`).
  - Spread idempotent read-only queries (`reader_db()`) across all synchronized, within-budget Neon accounts (`round-robin` weighted by remaining CU headroom), suspending reads toward any node approaching its watermark or resting in Scale-to-Zero when configured for conservation.
- **Classified Failure & Automatic Failover**:
  - `429 Too Many Requests` / `503` / `529`: Transition **only the offending key** to `cooling_down` using `Retry-After` (or exponential backoff with jitter: `30s -> 60s -> 120s -> 300s`), immediately re-dispatching the request to the next highest-scoring eligible key in the same `provider` pool.
  - `401 Unauthorized` / `402 Payment Required` / `403` / `423 Quota Exceeded`: Mark the credential `exhausted` (holding until `quota_period_end` reset or operator renewal) and rotate immediately to the next key.
  - Network timeouts / `5xx`: Increment `consecutive_failures`; after a configurable threshold (e.g., `3` consecutive faults), trip the key-level circuit breaker into `cooling_down` and retry via another credential.
  - `400 Bad Request` / `422 Unprocessable Entity`: Propagate client payload validation errors without penalizing or rotating healthy keys.

### 5. Operational Integration Across Server, Sync Console & CLI Tools

- **Rust Backend (`crates/server`)**: `db.rs` expands `DualNeonRouter` into a dynamic `MultiNeonPool` seeded from env and hydrated from `service_credentials`; `cms.rs` and `memory`/agent handlers query decrypted runtime pools instead of reading single static env vars.
- **Sync Console & DBOS (`sync-console/server/`)**: Provides an internal admin-only credential pool manager (masked fingerprints, labels, weights, Neon branch/db parameters, cooldown reset, and quota telemetry) alongside DBOS operational tracking (`sync_console.memory_op_events`) without exposing secret material to client UI.
- **Agent Subagent Runner (`scripts/memory/mem.py`)**: Acquires a rotated `opencode` (and upstream model provider) key + co-located base URL/config parameters from Sync Console's local bridge before invoking `opencode run`, automatically retrying with an alternate pool key if an OpenCode/model endpoint stalls or rate-limits.

## Consequences

- Multi-account Neon capacity scales horizontally from `2` hardcoded instances to `N` independent Neon organizations without code or workflow schema edits.
- AI and developer automation workloads distribute continuously across all available OpenCode, NVIDIA NIM, OpenRouter, Google AI Studio, and future API keys, preventing single-key saturation while failing over transparently on timeouts, rate limits, or exhausted quotas.
- Keeping secret material envelope-encrypted inside PostgreSQL with database-independent wrapping keys preserves portability across failovers while enforcing strict separation between internal runtime secrets and browser-facing APIs.
- Bootstrap requires at least one valid master wrapping key (`EXONOVEL_CREDENTIAL_MASTER_KEY` or Vault transit configuration) and one initial seed credential or encrypted local bootstrap cache to unlock the database registry on a cold start.
