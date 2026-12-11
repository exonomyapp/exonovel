# 002-001. Neon PostgreSQL, Better Auth & Object Storage

Date: 2026-12-09
Status: Accepted
Parent: [002-data](../002-data.md)

## Context

ExoNovel standardizes its cloud persistence, authentication backend, and file storage on **Neon** (`org-still-credit-09220145`, project `curly-pine-66858617`, branch `production`).

## Decision

1. **Configuration (`neon.ts`)**:
   - Declare `auth: true` (Managed Better Auth) and `buckets: { assets: { access: "private" } }` (Object Storage).
   - Pull credentials (`DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `NEON_AUTH_BASE_URL`, `NEON_AUTH_JWKS_URL`, `AWS_*` S3 vars) via `neon deploy`.
2. **Database Driver, Connections & RLS Pooling Discipline**:
   - Use **pooled** `DATABASE_URL` (`-pooler`, Neon PgBouncer in **transaction pooling** mode) for runtime application queries via a dedicated non-owner, `NOBYPASSRLS` PostgreSQL application role (`002-006`). Never execute session-wide `SET` for tenant context on pooled connections; wrap tenant queries inside an explicit transaction issuing `SELECT set_config('app.current_did_peer', $1, true)`.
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
       - `sync_console.tool_upgrades` & `sync_console.tool_upgrade_proposals` — monitored runtime/tool installed vs. latest release versions, release news snapshots, and `open`/`accepted`/`dismissed` upgrade proposals (`@dbos-inc/dbos-sdk`, `ladybug`, `codebase-memory-mcp`, `opencode`, `pg`, `excalidraw-rs`).
     - **Unpooled Durable Orchestration Schema (`dbos.*` + `sync_console.session_events`)**:
       - `dbos.*` — `@dbos-inc/dbos-sdk` (`v5.7.0`) checkpointing tables managed strictly over unpooled Neon PostgreSQL (`DATABASE_URL_UNPOOLED` / `DBOS_SYSTEM_DATABASE_URL`, hostname without `-pooler.`).
       - `sync_console.session_events` & `sync_console.session_events_view` — clean indexed cross-session event stream storing full, untruncated `summary` (`TEXT`) and structured JSONB `metadata` (`author_email`, `session_id`, `action_type` including `chat-turn`/`decision`/`discussion`/`work`, `files_text`, `status`, `workflow_id`, and a generated `search_tsv` GIN index bounded via `left(..., 250000)` to respect PostgreSQL's `1 MB` `tsvector` ceiling without truncating stored content) joined with `dbos.workflow_status` and exposed via parameterized filters and `BEGIN READ ONLY` 200-row server-paginated SQL queries.
