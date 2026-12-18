# 002-009. Unconditional Cutover to Replacement Neon Database Without Primary Dependency

Date: 2026-12-18
Status: Accepted
Parent: [002-data](../002-data.md)
Related: [002-001](001-neon.md), [002-007](007-neon-failover.md)

## Context

ExoNovel persisted its relational state, Better Auth schema, DBOS workflows, and Sync Console operational history on a legacy Neon instance (`curly-pine-66858617`) while provisioning a replacement Neon instance (`frosty-smoke-40063762`, branch `main`) under `NEON_API_KEY_BACKUP` and `DATABASE_URL_BACKUP`. Retaining any runtime dependency, fallback read balancing, startup API verification, or billing-cycle failover condition on the legacy Primary risks application downtime, stale read inconsistency, and Better Auth disruption whenever access to the legacy Primary expires or terminates.

## Options Considered

1. **Retain Dual-Node Quota Threshold Switching**: Keep Primary as the nominal default and switch only while usage exceeds a percentage cap, leaving production vulnerable to stale-data reversals and outage when Primary access ends.
2. **Unconditional Backup-First Cutover**: Treat Backup Neon (`frosty-smoke-40063762`) as the sole active writer, sole reader, sole DBOS host, and sole Better Auth issuer whenever Backup configuration is present, eliminating all runtime reliance on the legacy Primary and removing percentage-quota gating.

## Decision

Adopt **Option 2** across the ExoNovel application (`crates/server`), Sync Console / DBOS runtime (`sync-console`), and CI/CD deployment configuration (`.github/workflows/deploy.yml`):

1. **Backup as Sole Active Database**: Whenever Backup Neon credentials (`NEON_API_KEY_BACKUP`, `DATABASE_URL_BACKUP`, `DATABASE_URL_BACKUP_UNPOOLED`, `DBOS_SYSTEM_DATABASE_URL_BACKUP`, or `NEON_AUTH_BASE_URL_BACKUP`) are configured and `EXONOVEL_ACTIVE_DB_NODE` is not explicitly pinned to `primary`, Backup serves 100% of writes, reads, schema migrations, `LISTEN`/`NOTIFY` streams, DBOS checkpoints, and Sync Console operations.
2. **Zero Legacy Primary Probes or Read Splits**: While Backup is configured and reachable, startup coordinators, periodic refresh loops, health probes, and read pools neither query the Neon REST API nor open SQL or JWKS connections against the retiring Primary, preventing hangs, spurious errors, or wakeups when legacy Primary keys expire or are removed. Legacy Primary credentials serve only as a cold fallback when Backup is absent or unreachable.
3. **Removal of Percentage Consumption Gating**: Node availability depends strictly on configuration presence, endpoint operational state, and SQL reachability rather than monthly percentage thresholds.
4. **Auth & Deployment Independence**: Startup fallback helpers, session cookie signing defaults, and production deployment manifests prioritize Backup database and Backup Better Auth environment variables (`EXONOVEL_ACTIVE_DB_NODE=backup`, `EXONOVEL_DB_READ_STRATEGY=writer-first`), ensuring uninterrupted operation even if legacy Primary secrets are revoked or deleted.

## Consequences

- Loss of access, suspension, deletion, or billing reset of the legacy Primary Neon instance cannot degrade ExoNovel authentication, web persistence, Sync Console sync, or DBOS shared memory.
- Logical replication subscriptions from the legacy Primary remain disabled so Backup operates cleanly as a standalone authoritative primary database.
