# 002-009. Selectable Active Writer Cutover & Non-Retiring Peer Operation

Date: 2026-12-18
Status: Superseded by [002-010](010-peer-pool-sync.md)
Parent: [002-data](../002-data.md)
Related: [002-001](001-neon.md), [002-007](007-neon-failover.md), [002-008](008-key-pool.md), [002-010](010-peer-pool-sync.md)

## Context

ExoNovel migrated active production traffic onto the secondary Neon project (`frosty-smoke-40063762`, branch `main`, configured via `NEON_API_KEY_BACKUP`) while `curly-pine-66858617` (`NEON_API_KEY`) approached its monthly Free-plan compute allowance. An initial cutover treated `curly-pine-66858617` as permanently retired and disabled logical replication unconditionally. However, multi-peer deployments require `frosty-smoke-40063762` to serve as the selected active writer without permanently severing peer synchronization or preventing `curly-pine-66858617` and additional managed or self-hosted PostgreSQL instances from participating whenever healthy and within compute budgets.

## Options Considered

1. **Permanent Single-Node Severance**: Lock ExoNovel solely onto `frosty-smoke-40063762` and disable replication permanently, losing cross-peer parity and external write propagation.
2. **Selectable Active Writer With Peer-Pool Sync (`002-010`)**: Keep `frosty-smoke-40063762` as the explicitly selected active writer (`EXONOVEL_ACTIVE_DB_NODE="backup"`, `EXONOVEL_DB_READ_STRATEGY="writer-first"`) so ExoNovel does not idly wake standby Neon computes, while participating peers remain enrolled in data-triggered bidirectional pulsed synchronization (`002-010`) and automatic exhaustion/recovery quarantine.

## Decision

Adopt **Option 2** across `crates/server`, `sync-console`, and `.github/workflows/deploy.yml`:

1. **Selected Active Writer**: `EXONOVEL_ACTIVE_DB_NODE="backup"` directs all application writes, tenant RLS transactions, DBOS workflows, and Neon Managed Auth traffic to `frosty-smoke-40063762` without running idle probes or periodic SQL health checks against `curly-pine-66858617`.
2. **Automatic Exhaustion Quarantine & Reset Rejoin**: When `curly-pine-66858617` (or any managed peer) reaches its compute/egress ceiling or rejects connections (`423`/locked/timeout), the coordinator marks that peer `exhausted` until its provider billing `quota_reset_at` timestamp (for example monthly cycle reset) and excludes it from sync pulses without stalling ExoNovel. Lightweight metadata-only checks detect reset recovery and trigger an automatic catch-up pulse upon return.
3. **Non-Blocking Data-Triggered Peer Sync (`002-010`)**: While both peers are online and within budget, external writes on any peer trigger an ephemeral `dblink` `NOTIFY` wake pulse to run a short catch-up cycle (`origin = 'none'` + sequence `setval` + immediate `DISABLE`), keeping continuous replication connections closed.

## Consequences

- ExoNovel operates without interruption on `frosty-smoke-40063762` even while `curly-pine-66858617` is suspended or exhausted.
- External writes to `curly-pine-66858617` and additional Neon, managed, or self-hosted PostgreSQL peers synchronize cleanly whenever those peers are within budget and responsive.
