# Provider Pool Operations & Secret Inventory

Live operational reference for the cross-application database pool, runtime services, and GitHub Actions secret inventory. Architectural decisions reside in [002-010](../adr/002-data/010-peer-pool-sync.md), [006-004](../adr/006-stack/004-provider-pool.md), and [014-006](../adr/014-agent-memory/006-handoff-continuity.md).

## Canonical Registry Location

- The backup/coordinator host hosts the canonical PostgreSQL 18 registry inside the pre-existing `exosystems_pool` database (`sync_console.provider_pool`, `sync_console.provider_pool_events`, `sync_console.sibling_accounts`, `sync_console.workspace_device_codes`). The existing database name is retained as-is to avoid disrupting active coordinator and wake-relay services.
- Application and gateway hosts read `exosystems_pool` over an encrypted loopback SSH tunnel (`exosystems-pool-tunnel.service`, local `127.0.0.1:5439 -> ExoBackup:5432`) using the least-privilege read-only role `exo_pool_ro` (`scram-sha-256` above loopback `trust` in `/var/lib/pgsql/18/data/pg_hba.conf`, `SELECT` only).

## Shared Master Key Alignment

- All participating runtime environments (`/etc/exosystems/coordinator.env`, `/etc/exofactory/env`, `/opt/exonovel/env`, and `exonomyapp/exonovel` GitHub Actions Secrets) share one canonical 64-character `EXO_POOL_KEY` aligned to the coordinator host so every `enc:v1:` row decrypts cleanly across services. Secret values are never committed to Git.

## Current Database Peer Status

- **Verified Neon identities (`console.neon.tech/api/v2/organizations/{org_id}/members`)**:
  - `NEON_EU_01` (`curly-pine-66858617`): `exonomyapp@gmail.com` — project `ExoNovel` (offline/quarantined until billing-cycle reset).
  - `NEON_EU_02` (`frosty-smoke-40063762`): `exosystemsnet@gmail.com` — org `ExoSystems` / project `ExoNovel` (monthly transfer limit reached; free-tier fixed `300s` auto-suspend).
  - `NEON_EU_03` (`wild-bird-15214951`): `tamiroslaw@gmail.com` — org `Tamiroslaw` / project `Exosystems` (healthy/active, one publication and 40 armed `exo_emit_repl_wake` triggers).
  - `NEON_EU_04` (`proud-queen-68375779`): `eurasiansonline@gmail.com` — org `Exosystems` / project `ExoFactory` (healthy/active, PostgreSQL 18, `aws-eu-central-1`, `enable_logical_replication = true`, databases `exonovel`, `exoflow`, `exofactory`, `neondb`, publication `exo_replication_rev`, three burst-mode wake-relay subscriptions, and 81 armed `exo_emit_repl_wake` triggers).
  - **Pending reconciliation**: `exosystems_pool` carries the verified owner emails above; the separate `exonovel` database still holds a stale `tamiroslaw@gmail.com` entry for `db-neon-eu-04` pending update once connected.
- **Zero-wake Neon policy**: Routine metadata and quota checks query Neon Management REST API v2 (`https://console.neon.tech/api/v2/*`). Only **ExoBackup** (`EXOFACT_EXOBACKUP`) remains always-on.

## GitHub Actions Secret Inventory & Distribution Boundary

GitHub Actions Secrets on `exonomyapp/exonovel` are strictly write-only and configure production deployments on `https://exonovel.exosystems.net`. Sibling workspaces receive only the allowlisted runtime subset from **ExoFactory** (`https://exofactory.exosystems.net`).

- **Deployment-Only (never sent to sibling workspaces)**:
  - `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_KEY`: SSH deployment target and scoped key used strictly by GitHub Actions.
- **Shared Sync & Memory Runtime (delivered via ExoFactory)**:
  - `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `DATABASE_URL_BACKUP`, `DATABASE_URL_BACKUP_UNPOOLED`: Pooled and direct PostgreSQL 18 connection strings for DBOS checkpoints, `file_leases`, `session_events`, `sync_console.settings`, and `sync_console.provider_pool`.
  - `EXO_POOL_KEY`: Shared 64-character encryption key for `enc:v1:` provider pool rows.
  - `EXONOVEL_GITHUB_PAT` (exported to runtime as `GITHUB_PAT`): Shared repository credential enabling sibling pushes and CI inspection on `exonomyapp/exonovel`.
  - `EXOFACT_ADMIN`: Single canonical headless Bearer token for trusted server-to-server calls against `https://exofactory.exosystems.net` (`/api/decision/{health,activity,eval}` and `/api/a2a/*`). Human browser sessions authenticate via GitHub sign-in with no extra token required.
  - `NEON_API_KEY`, `NEON_API_KEY_BACKUP`, `NEON_EU_03`, `NEON_EU_04`: Neon management API keys for metadata-only quota checks and peer provisioning.
  - `BREVO_SMTP_KEY`, `BREVO_API_KEY`: Transactional/auth email relay credentials.
  - `GOOGLE_OAUTH_CLIENT_SECRET`: Google OAuth 2.0 web client secret for connected-app sign-in.
  - `GEMINI_API_KEY`: Optional server-side model API key when configured.
- **Control-Plane / Host-Only (never sent to sibling workspaces)**:
  - `EXO_POOL_DB_URL`: Server-local loopback URI over `exosystems-pool-tunnel.service` (`127.0.0.1:5439`).
  - `EXOFACTORY_SERVICE_TOKEN`, `POOL_COORDINATOR_TOKEN`, `DECISION_UPSTREAM_URL`: Gateway/coordinator service tokens and upstream tunnel endpoint stored strictly on host env files.
  - `EXOFACT_EXOBACKUP` (replacing host-brand naming) and `EXOFACT_ROOT`: Host administration secrets reserved strictly outside CI and sibling workspaces.
- **Retired Secrets (permanently removed from GitHub Secrets, code, and live hosts)**:
  - `EXOFACT_INFERENCE`, `EXOFACTORY_INFERENCE_TOKEN`, `EXOFACT_A2A`, `EXOFACTORY_A2A_TOKEN`, `FACTORY_REMOTE_TOKEN`, `EXONOVEL_POOL_KEY`, `EXONOVEL_HUB_TOKEN`, `ADMIN_PASSCODE`.
- **ExoFactory Secret Naming Convention (`exosystemsnet/exofactory`, 24 secrets at commit `0be3096`)**:
  - Uses `EXOFACT_*` prefix omitting `API`/`KEY` fragments, `EXOFACT_EXOBACKUP`, `EXOFACT_ADMIN`, true owner identities where available, and 8 `EXOFACT_GH_*` sign-in recovery secrets used by `.github/workflows/recover-auth.yml`. **Sync Console** adopts this convention when emancipated into its own repository.

## AI Studio Secrets Audit & Popup Prevention

- **Already backed in GitHub Actions Secrets (`exonomyapp/exonovel`, 15 secrets)**: `GITHUB_PAT` (`EXONOVEL_GITHUB_PAT`), `NEON_API_KEY`, `GOOGLE_OAUTH_CLIENT_SECRET`, `BREVO_SMTP_KEY` (`BREVO_SMTP_LOGIN` is a non-secret sender username stored in `email:brevo:smtp-main` metadata; `GOOGLE_OAUTH_CLIENT_ID` is a public client ID stored in `oauth:google:main` metadata).
- **Already encrypted inside `sync_console.provider_pool`**: `NEON_EURASIANSONLINE_KEY` (`db-neon-eu-04`), `BREVO_API_KEY` (`email:brevo:api-main`), `NEON_EU_03` (`db-neon-eu-03`).
- **Not stored in `exonomyapp/exonovel` GitHub Actions Secrets (by security boundary)**: `ALIBABA_PEM` and `EXOFACTORY_ROOT` (root host-administration SSH keys kept strictly outside repo CI) and `EXOSYSTEMSNET_PAT` (belongs on the `exosystemsnet` account / ExoFactory rather than `exonomyapp/exonovel`). `GEMINI_API_KEY` is currently unset in AI Studio and unused unless server-side Gemini features are enabled.
- **Preventing `EXO_POOL_KEY` popups**: Runtime keys delivered by ExoFactory (including `EXO_POOL_KEY`) remain commented in `.env.example` so AI Studio does not prompt owners to re-enter them manually when launching workspaces.

