# Provider Pool Operations Reference

Live operational notes for the cross-application database and credential pool. Architectural decisions reside in [002-010](../adr/002-data/010-peer-pool-sync.md) and [006-004](../adr/006-stack/004-provider-pool.md).

## Canonical Registry Location

- The backup/coordinator host hosts the canonical PostgreSQL 18 registry inside the pre-existing `exosystems_pool` database (`sync_console.provider_pool`, `sync_console.provider_pool_events`, `sync_console.sibling_accounts`, `sync_console.workspace_device_codes`). The existing database name is retained as-is to avoid disrupting active coordinator and wake-relay services.
- Application and gateway hosts read `exosystems_pool` over an encrypted loopback SSH tunnel (`exosystems-pool-tunnel.service`, local `127.0.0.1:5439`) using the least-privilege read-only role `exo_pool_ro` (`scram-sha-256`, `SELECT` only).

## Shared Master Key Alignment

- All participating runtime environments (coordinator, ExoFactory, ExoNovel production, and GitHub Actions Secrets) share one canonical 64-character `EXO_POOL_KEY` aligned to the coordinator host so every `enc:v1:` row decrypts cleanly across services. Secret values are never committed to Git.

## Current Peer Status Snapshot

- **Healthy / active**: `db-neon-eu-03` (`wild-bird-15214951`), encrypted API key stored in `exosystems_pool.sync_console.provider_pool`.
- **Exhausted / quarantined**: `db-neon-eu-02` (`frosty-smoke-40063762`) — monthly transfer quota reached; remains registered for automatic recovery at billing-cycle reset. Free-tier plan rejects `suspend_timeout_seconds` changes (`HTTP 412`) and uses the fixed `300s` auto-suspend interval.
- **Offline / quarantined**: `db-neon-eu-01` (`curly-pine-66858617`) — compute/quota depleted; remains registered for automatic recovery at billing-cycle reset.
- **Pending credential**: `db-neon-eu-04` (`proud-queen-68375779`) — registered with `secret_ref = 'env:NEON_EU_04'`; no stored Neon API key is currently present on coordinator, gateway, or application hosts.

## Retired Secrets

- Retired legacy aliases (`EXONOVEL_POOL_KEY`, `EXONOVEL_HUB_TOKEN`, `ADMIN_PASSCODE`) are absent from active deployments and CI secrets.
