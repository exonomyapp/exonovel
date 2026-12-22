---
status: accepted
date: 2026-12-22
decision-makers: ExoNovel Architecture
parent: ../006-stack.md
related:
  - ../002-data/008-key-pool.md
  - ../002-data/010-peer-pool-sync.md
  - ../014-agent-memory/006-handoff-continuity.md
---

# 006-004. Unified Provider & Credential Pool

## Context and Problem Statement

Applications and development tooling depend on external services whose quotas, availability, and credentials fluctuate independently. Binding services to single static credentials prevents automatic failover when limits are hit and obscures health, capacity, and consumption trends across active peers.

## Decision Drivers

* Maintain one encrypted, auditable registry for all pooled databases and external service credentials.
* Support automatic failover, cooldown recovery, and quota-aware selection without dropping in-flight work.
* Keep raw credentials strictly server-side and out of source control and client responses.
* Present operational metrics in plain, user-oriented language that explains remaining capacity, awake/sleeping state, and risk rather than displaying bare numbers or jargon.
* Respect host memory budgets when monitoring self-hosted peers.

## Considered Options

* **Separate static credentials per service with manual rotation**
* **Unified encrypted pool with automated failover, longevity-aware priority, and plain-language telemetry**

## Decision Outcome

Chosen option: **Unified encrypted pool with automated failover, longevity-aware priority, and plain-language telemetry**.

### 1. Unified Registry & Credential Isolation

* Every database peer and external service credential lives inside one shared encrypted registry carrying service category, provider, health state, priority, failure count, cooldown window, last active use timestamp, and structured metadata.
* Decryption occurs strictly inside trusted server processes; client views receive only masked previews and derived health summaries.

### 2. Automated Failover & Longevity-Aware Priority

* Callers acquire healthy members ordered by selection priority (lower values preferred). Rate-limit, quota, or availability failures place a member into cooldown or quarantine and transparently rotate to the next eligible member.
* Priority adjusts automatically based on end-of-cycle survival forecasts so members trending toward exhaustion step back before failing, then recover gradually once forecasts clear the cycle safely. Operators retain direct manual override and per-member auto-tuning control.

### 3. Human-Oriented Telemetry & Refresh Discipline

* Consumption metadata refreshes for every enabled peer on a configurable, server-persisted cadence that avoids waking sleeping database computes.
* Storage growth forecasts measure organic change between saved size readings over time rather than dividing initial database size by early-cycle elapsed time. Before sufficient readings exist, the UI clearly states that growth tracking is still collecting data rather than displaying vague labels or alarming countdowns.
* Every visible metric, badge, icon, and toolbar control communicates operational meaning in plain English — awake vs. sleeping state appears once per database member, active-use timestamps update during real traffic and remain visible even while sleeping, and self-hosted backup nodes report lightweight host health (memory, disk, database sizes, replication queues) sized safely for constrained servers.

### Consequences

* Good, because workloads survive quota exhaustion and outages automatically with minimal operator intervention.
* Good, because plain-language metrics and adjustable priorities let operators act on risk before exhaustion occurs.
* Bad, because rotating the shared encryption key requires coordinated rollout across participating runtime environments.

### Confirmation

* Verified by confirming encrypted pool parity across peers, metadata-only refresh coverage across every enabled database member, real routing updates to last-active timestamps, priority auto-tune and manual override persistence, and readable plain-language tooltips across all pool controls.

## Current Context Snapshot

* **Registry table**: `sync_console.provider_pool` with audit trail `sync_console.provider_pool_events`, encrypted under shared `EXO_POOL_KEY` (`enc:v1:` AES-256-GCM).
* **Loopback read access**: Coordinator and application hosts read the canonical coordinator registry (`exosystems_pool`) over SSH tunnel `127.0.0.1:5439` using least-privilege role `exo_pool_ro`.
* **Refresh cadence**: Stored in `sync_console.settings` (`poolStatsRefreshMinutes`, default `60`, selectable across `15m`, `30m`, `60m`, `6h`, `Manual`).
* **Self-hosted backup host**: **ExoBackup** operates on ~1.67 GB RAM (~1 GB available beside PostgreSQL 18), so lightweight host telemetry (RAM, disk, database sizes, replication slots) populates `db-pg-alibaba-01` metadata directly; any future dashboard stack should prefer **VictoriaMetrics + Grafana** (~300–500 MB RAM) over traditional **Prometheus + Grafana** (~700 MB–1 GB+ RAM).
* **Related live inventory**: See [docs/ops/pool-operations.md](../../ops/pool-operations.md).
