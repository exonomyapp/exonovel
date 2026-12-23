# Provider Pool Operations & Secret Inventory

Live operational reference for the cross-application database pool, runtime services, and GitHub Actions secret inventory. Architectural decisions reside in [002-010](../adr/002-data/010-peer-pool-sync.md), [006-004](../adr/006-stack/004-provider-pool.md), and [014-006](../adr/014-agent-memory/006-handoff-continuity.md).

## Canonical Registry Location

- The backup/coordinator host hosts the canonical PostgreSQL 18 registry inside the pre-existing `exosystems_pool` database (`sync_console.provider_pool`, `sync_console.provider_pool_events`, `sync_console.sibling_accounts`, `sync_console.workspace_device_codes`). The existing database name is retained as-is to avoid disrupting active coordinator and wake-relay services.
- Application and gateway hosts read `exosystems_pool` over an encrypted loopback SSH tunnel (`exosystems-pool-tunnel.service`, local `127.0.0.1:5439 -> ExoBackup:5432`) using the least-privilege read-only role `exo_pool_ro` (`scram-sha-256` above loopback `trust` in `/var/lib/pgsql/18/data/pg_hba.conf`, `SELECT` only).

## Shared Master Key Alignment

- All participating runtime environments (`/etc/exosystems/coordinator.env`, `/etc/exofactory/env`, `/opt/exonovel/env`, and `exonomyapp/exonovel` GitHub Actions Secrets) share one canonical 64-character `EXO_POOL_KEY` aligned to the coordinator host so every `enc:v1:` row decrypts cleanly across services. Secret values are never committed to Git.

## Current Database Peer Status

- **Healthy / active**: `db-neon-eu-03` (`wild-bird-15214951`) and `db-neon-eu-04` (`proud-queen-68375779`, PostgreSQL 18, `aws-eu-central-1`, `enable_logical_replication = true`, databases `exonovel`, `exoflow`, `exofactory`, `neondb`), both stored as encrypted `enc:v1:` rows under `EXO_POOL_KEY` across `exosystems_pool`, `neon-eu-03`, and `neon-eu-04` so no extra AI Studio secret is required to display or route to either peer. `neon-eu-04` carries publication `exo_replication_rev` (`puballtables = true`), three burst-mode wake-relay subscriptions (`exofactory_from_exobackup_sub`, `exoflow_from_exobackup_sub`, `exonovel_from_exobackup_sub`, paired with ExoBackup slots `eb_exofactory_to_eu04`, `eb_exoflow_to_eu04`, `eb_exonovel_to_eu04`), and 81 armed `exo_emit_repl_wake` triggers. `neon-eu-03` carries one publication and 40 armed `exo_emit_repl_wake` triggers.
- **Exhausted / quarantined**: `db-neon-eu-02` (`frosty-smoke-40063762`) — monthly transfer quota reached; remains registered for automatic recovery at billing-cycle reset. Free-tier plan rejects `suspend_timeout_seconds` changes (`HTTP 412`) and uses the fixed `300s` auto-suspend interval.
- **Offline / quarantined**: `db-neon-eu-01` (`curly-pine-66858617`) — compute/quota depleted; remains registered for automatic recovery at billing-cycle reset.

## GitHub Actions Secret Inventory & Distribution Boundary

GitHub Actions Secrets on `exonomyapp/exonovel` are strictly write-only and configure production deployments on `https://exonovel.exosystems.net`. Sibling workspaces receive only the allowlisted runtime subset from **ExoFactory** (`https://exofactory.exosystems.net`).

- **Deployment-Only (never sent to sibling workspaces)**:
  - `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_KEY`: SSH deployment target and scoped key used strictly by GitHub Actions.
- **Shared Sync & Memory Runtime (delivered via ExoFactory)**:
  - `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `DATABASE_URL_BACKUP`, `DATABASE_URL_BACKUP_UNPOOLED`: Pooled and direct PostgreSQL 18 connection strings for DBOS checkpoints, `file_leases`, `session_events`, `sync_console.settings`, and `sync_console.provider_pool`.
  - `EXO_POOL_KEY`: Shared 64-character encryption key for `enc:v1:` provider pool rows.
  - `EXONOVEL_GITHUB_PAT` (exported to runtime as `GITHUB_PAT`): Shared repository credential enabling sibling pushes and CI inspection on `exonomyapp/exonovel`.
  - `EXOFACTORY_INFERENCE_TOKEN`: Scoped bearer token delivered to authorized sibling workspaces strictly for remote Decision Classifier endpoints (`/api/decision/health`, `/api/decision/activity`, `/api/decision/eval`) backed by `exosystems-decision.service` (`127.0.0.1:3178` on the coordinator/model worker host behind the gateway SSH tunnel).
  - `NEON_API_KEY`, `NEON_API_KEY_BACKUP`, `NEON_EU_03`, `NEON_EU_04`: Neon management API keys for metadata-only quota checks and peer provisioning.
  - `BREVO_SMTP_KEY`, `BREVO_API_KEY`: Transactional/auth email relay credentials.
  - `GOOGLE_OAUTH_CLIENT_SECRET`: Google OAuth 2.0 web client secret for connected-app sign-in.
  - `GEMINI_API_KEY`: Optional server-side model API key when configured.
- **Control-Plane / Host-Only (never sent to sibling workspaces)**:
  - `EXO_POOL_DB_URL`: Server-local loopback URI over `exosystems-pool-tunnel.service` (`127.0.0.1:5439`).
  - `EXOFACTORY_SERVICE_TOKEN`, `FACTORY_REMOTE_TOKEN`, `POOL_COORDINATOR_TOKEN`, `DECISION_UPSTREAM_URL`: Gateway/coordinator service tokens and upstream tunnel endpoint stored strictly on host env files.
  - `ALIBABA_PEM`, `EXOFACTORY_ROOT`: Root SSH keys reserved strictly for host administration outside CI and sibling workspaces.
- **Retired Secrets (removed from deployments and CI)**:
  - `EXONOVEL_POOL_KEY`, `EXONOVEL_HUB_TOKEN`, `ADMIN_PASSCODE`.

## AI Studio Secrets Audit & Popup Prevention

- **Already backed in GitHub Actions Secrets (`exonomyapp/exonovel`, 15 secrets)**: `GITHUB_PAT` (`EXONOVEL_GITHUB_PAT`), `NEON_API_KEY`, `GOOGLE_OAUTH_CLIENT_SECRET`, `BREVO_SMTP_KEY` (`BREVO_SMTP_LOGIN` is a non-secret sender username stored in `email:brevo:smtp-main` metadata; `GOOGLE_OAUTH_CLIENT_ID` is a public client ID stored in `oauth:google:main` metadata).
- **Already encrypted inside `sync_console.provider_pool`**: `NEON_EURASIANSONLINE_KEY` (`db-neon-eu-04`), `BREVO_API_KEY` (`email:brevo:api-main`), `NEON_EU_03` (`db-neon-eu-03`).
- **Not stored in `exonomyapp/exonovel` GitHub Actions Secrets (by security boundary)**: `ALIBABA_PEM` and `EXOFACTORY_ROOT` (root host-administration SSH keys kept strictly outside repo CI) and `EXOSYSTEMSNET_PAT` (belongs on the `exosystemsnet` account / ExoFactory rather than `exonomyapp/exonovel`). `GEMINI_API_KEY` is currently unset in AI Studio and unused unless server-side Gemini features are enabled.
- **Preventing `EXO_POOL_KEY` popups**: Runtime keys delivered by ExoFactory (including `EXO_POOL_KEY`) remain commented in `.env.example` so AI Studio does not prompt owners to re-enter them manually when launching workspaces.

