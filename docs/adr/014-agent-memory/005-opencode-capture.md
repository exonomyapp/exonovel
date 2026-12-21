---
status: accepted
date: 2026-12-17
decision-makers: ExoNovel Architecture
parent: ../014-agent-memory.md
related:
  - ../../002-data/001-neon.md
  - ../../002-data/007-neon-failover.md
  - 001-opencode-verifier.md
  - 004-telemetry-provenance.md
---

# 014-005. Append-Only OpenCode Session Capture & Cross-Account Archive

## Context and Problem Statement

ExoNovel delegates scoped read-only research, codebase verification, and auxiliary tasks to standalone **OpenCode** subagents running inside ephemeral AI Studio preview containers. OpenCode stores session metadata, turns, and tool invocations locally inside an embedded container SQLite database. Relying on clean wrapper exits or manual agent discipline to copy sessions out creates three architectural gaps:

1. **Container ephemerality**: Workspace container rebuilds discard local SQLite storage, erasing subagent reasoning chains, tool invocations, token costs, and partial failure context.
2. **Abrupt termination & visibility blind spots**: Process timeouts, signals, or suppressed/archived run modes prevent post-exit wrapper hooks from capturing in-flight work.
3. **Multi-account isolation vs. Neon Scale-to-Zero**: Multiple contributor accounts share one **Neon PostgreSQL** database and require append-only cross-account visibility without allowing one account to overwrite another's history, leaking database secrets into subagent shells, or introducing background polling timers that wake idle Neon computes.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

1. **Post-run CLI wrapper export**: Simple to invoke after normal completion, but misses crashed/timed-out runs, direct CLI sessions, and mid-turn subagent messages.
2. **Continuous storage streaming (Litestream -> S3)**: Preserves raw SQLite snapshots at container host level, but stores opaque per-container binary WAL files that cannot be merged or queried relationally across concurrent contributor accounts inside PostgreSQL.
3. **Database-level SQLite outbox triggers + event-driven plugin -> authenticated bridge -> append-only Neon archive**: Enqueues every session, message, and part mutation atomically inside SQLite regardless of how the run started or ended, flushes via an authenticated host-local bridge, and keeps transcripts relationally queryable across accounts.

## Decision Outcome

Adopt **Option 3** (event-driven plugin + SQLite outbox triggers + append-only Neon archive) governed by four architectural invariants:

1. **Database-level capture guarantee**: Local SQLite mutation triggers atomically record session, message, and tool-part inserts/updates into a durable local outbox queue, paired with an OpenCode event plugin for immediate step and terminal flushing. Capture does not depend on clean child exit or agent memory.
2. **Trust-boundary credential isolation**: OpenCode subagents never receive PostgreSQL credentials. Outbox draining routes through Sync Console's loopback-restricted local bridge, retaining unacknowledged records locally until Neon persistence confirms success.
3. **Append-only per-account partitioning**: Shared Neon archive tables partition sessions, messages, and parts using composite primary keys scoped by `author_email` with monotonic update-timestamp guards and zero remote deletion paths, allowing read-only cross-account visibility without cross-account mutation risk.
4. **Zero idle compute wakeups**: Flushing triggers strictly on OpenCode lifecycle events, CLI completion, and Sync Console startup recovery—introducing zero background polling loops against Neon Free-tier computes (`002-001`, `002-007`).

### Consequences

- **Resilience across container resets and crashes**: Delegated parent runs and nested child subagent transcripts survive container recycling and abrupt termination cleanly.
- **Cross-account observability without credential exposure**: Collaborators inspect historical subagent transcripts and tool usage directly from shared Neon storage while subagent processes remain isolated from database secrets.
- **Dual-Neon compatibility**: Append-only writes honor single-writer failover routing (`002-007`) and remain quiescent when idle so Scale-to-Zero behavior stays intact.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
