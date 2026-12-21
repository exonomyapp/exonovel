---
status: accepted
date: 2026-12-09
decision-makers: ExoNovel Architecture
parent: ../002-data.md
related:
  - 007-neon-failover.md
  - ../014-agent-memory.md
  - ../014-agent-memory/005-opencode-capture.md
---

# 002-001. Neon PostgreSQL, Better Auth & Object Storage

## Context and Problem Statement

ExoNovel standardizes its cloud persistence, authentication backend, and file storage on **Neon** (`org-still-credit-09220145`, project `curly-pine-66858617`, branch `production`).

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

1. **Configuration (`neon.ts`)**:
   - Declare `auth: true` (Managed Better Auth) and `buckets: { assets: { access: "private" } }` (Object Storage).
   - Pull credentials (`DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `NEON_AUTH_BASE_URL`, `NEON_AUTH_JWKS_URL`, `AWS_*` S3 vars) via `neon deploy`.
2. **Database Driver, Connections, Scale-to-Zero Idle Discipline & RLS Pooling**:
   - Use **pooled** `DATABASE_URL` (`-pooler`, Neon PgBouncer in **transaction pooling** mode) for runtime application queries via a dedicated non-owner, `NOBYPASSRLS` PostgreSQL application role (`002-006`). Never execute session-wide `SET` for tenant context on pooled connections; wrap tenant queries inside an explicit transaction issuing `SELECT set_config('app.current_did_peer', $1, true)`.
   - Configure runtime `PgPool` pools across `crates/server/src/db.rs` (`DualNeonRouter` and `connect_pool`) with `min_connections(0)` and `idle_timeout(30s)` (and Sync Console `pg` pools with `idleTimeoutMillis: 30_000`) so idle connections release well inside Neon Free Plan's immutable 5-minute (`300s`) scale-to-zero window.
   - Keep `GET /api/health` (`crates/server/src/main.rs`) **passive by default** (evaluating cached connectivity and `!pool.is_closed()` with zero Neon SQL queries) so frequent external or container HTTP liveness polls do not continuously wake Neon compute; reserve active `SELECT 1` probing strictly for explicit opt-in deep checks (`GET /api/health?db=1`). Keep SSE `PgListener` sessions on `DATABASE_URL_UNPOOLED` gated strictly on active browser SSE subscribers.
   - Use **direct** `DATABASE_URL_UNPOOLED` (or `DBOS_SYSTEM_DATABASE_URL`) for schema migrations, `FORCE ROW LEVEL SECURITY` DDL, long-lived `LISTEN/NOTIFY` (`PgListener`) sessions, and DBOS system schemas.
3. **Object Storage**:
   - Use S3-compatible client with `forcePathStyle: true` (or `files-sdk/neon`) pointing at `AWS_ENDPOINT_URL_S3`, storing only object keys in Postgres and issuing short-lived presigned URLs on authorized reads.
4. **Managed Better Auth**:
   - Use `@neon/auth` client wrapper (`VITE_NEON_AUTH_URL`) for React UI and verify JWTs against `NEON_AUTH_JWKS_URL` on Express `/api/*` routes.
   - Register `https://exonovel.exosystems.net` as the production trusted origin (plus active preview origin when developing) and sync custom OAuth provider credentials (`GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET`, `GITHUB_OAUTH_CLIENT_ID` / `GITHUB_OAUTH_CLIENT_SECRET`) from server environment secrets to Neon Auth.
   - Configure Neon Auth email delivery using **Brevo** custom SMTP (`smtp-relay.brevo.com:587`) sending from **`noreply@exosystems.net`** (`"Exosystems"` — general/auth emails outside the notification domain), resolving relay credentials via `BREVO_API_KEY`, `BREVO_SMTP_KEY`, and `BREVO_SENDER_NOREPLY_*` environment variables.
5. **Sync Console & DBOS Shared Schemas (`sync_console.*` + `dbos.*`)**:
   - Store Sync Console workspace preferences, sync state, shared memory lessons, tool upgrade feeds, and multi-session DBOS logs inside isolated `sync_console` and `dbos` PostgreSQL schemas rather than browser `localStorage` or ephemeral container files alone:
     - **Pooled Application Tables (`sync_console`)**:
       - `sync_console.settings` — workspace UI preferences (`status_panel_expanded`, `theme`, `settings_json` including `activeTab`, `Indexed Docs` layout state, `memQuery*` bench state, and persistently saved collapsible panel/help-drawer state maps `collapsedPanels` and `openHelpPanels`).
       - `sync_console.baselines` — composite `(workspace_id, rel_path)` common-ancestor blob baselines isolating concurrent workspaces.
       - `sync_console.workspace_heads` — per-workspace synchronized base-branch commit SHA and file count.
       - `sync_console.memory_lessons` — cross-account engineering lessons synced bi-directionally with `docs/memory-lessons.json` and local `LadybugDB :3177`.
       - `sync_console.memory_op_events` — durable memory, codebase-graph, decision-model, and OpenCode operation telemetry records shared across sessions.
       - `sync_console.file_leases` — temporary DBOS-coordinated concurrent edit locks (`file_path`, `owner_email`, `expires_at`, `workflow_id`) preventing multi-account workspace overwrite collisions.
       - `sync_console.opencode_sessions`, `sync_console.opencode_messages`, `sync_console.opencode_parts` — append-only composite-keyed (`author_email`, `session_id`, …) OpenCode `v2.5.1` SQLite outbox captures synced from `/root/.local/share/opencode/opencode.db` (`014-005`).
       - `sync_console.tool_upgrades` & `sync_console.tool_upgrade_proposals` — monitored runtime/tool installed vs. latest release versions, release news snapshots, and `open`/`accepted`/`dismissed` upgrade proposals (`@dbos-inc/dbos-sdk`, `ladybug`, `codebase-memory-mcp`, `opencode`, `pg`, `excalidraw-rs`), including `adr_path` linking each proposal directly to its governing `docs/adr/014-agent-memory/` ADR.
     - **Unpooled Durable Orchestration Schema (`dbos.*` + `sync_console.session_events`)**:
       - `dbos.*` — `@dbos-inc/dbos-sdk` (`v5.7.0`) checkpointing tables managed strictly over unpooled Neon PostgreSQL (`DATABASE_URL_UNPOOLED` / `DBOS_SYSTEM_DATABASE_URL`, hostname without `-pooler.`).
       - `sync_console.session_events` & `sync_console.session_events_view` — clean indexed cross-session event stream storing full, untruncated `summary` (`TEXT`) and structured JSONB `metadata` (`author_email`, `session_id`, `action_type` including `chat-turn`/`decision`/`discussion`/`work`, `files_text`, `status`, `workflow_id`, and a generated `search_tsv` GIN index bounded via `left(..., 250000)` to respect PostgreSQL's `1 MB` `tsvector` ceiling without truncating stored content) joined with `dbos.workflow_status` and exposed via parameterized filters and `BEGIN READ ONLY` 200-row server-paginated SQL queries.

### Consequences

* Good, because the decision provides an unambiguous architectural contract for implementation and review.
* Bad, because changes to this boundary require updating dependent specifications and verification checks.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
