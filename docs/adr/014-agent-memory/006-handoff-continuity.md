# 014-006. Two-Level Document-First Checkpointing & Cross-Account Handoff Continuity

Date: 2026-12-18
Status: Accepted
Parent: [014-agent-memory](../014-agent-memory.md)
Related: [002-007](../../002-data/007-neon-failover.md), [014-001](001-opencode-verifier.md), [014-005](005-opencode-capture.md)

## Context

ExoNovel contributors switch across multiple AI Studio accounts sharing one centralized **Neon PostgreSQL** database (under active Primary/Backup failover routing defined in `002-007`), **DBOS** durable workflow history, **GitHub** remote state, and local **OpenCode** subagent delegation (`014-001`, `014-005`). When an AI Studio session hits usage or rate limits mid-task, two operational blind spots prevent seamless continuation from a sibling account:

1. **Orchestration-level post-completion logging**: Recording DBOS session events and updating architectural documentation only after implementation completes leaves interrupted in-flight work invisible to recovery snapshots (`session-context`), forcing a sibling session to reconstruct active intent from partial workspace files.
2. **Execution-level subagent opacity & Primary credential coupling**: Launching standalone **OpenCode** subagents without a pre-execution DBOS checkpoint leaves interrupted runs unrecorded until exit, while host readiness checks that inspect only Primary PostgreSQL environment variables fail to reflect Backup availability during failover.

## Options Considered

1. **End-of-turn summary synchronization**: Low overhead, but discards mid-task orchestration state and interrupted subagent execution trails whenever a session terminates unexpectedly.
2. **Two-level pre-execution DBOS checkpointing paired with real-time OpenCode step flushing and Backup-aware readiness**: Persists orchestration intent, documentation, and subagent execution state prior to and continuously during execution using shared DBOS tables and the append-only OpenCode outbox (`014-005`).

## Decision

Adopt **Option 2** across both the orchestration layer and the subagent execution layer:

1. **Orchestration-Level Document-First Checkpointing**: Before editing repository files, the parent session acquires temporary file-edit leases in `sync_console.file_leases`, writes a pre-execution `in_progress` checkpoint to `sync_console.session_events` with explicit author attribution, and updates governing ADRs before source changes proceed. Completion or failure updates that same `event_id` idempotently rather than creating orphaned work records.
2. **Handoff-Complete Compaction & Recovery Snapshots (`session-context`)**: Session recovery endpoints aggregate recent `chat-turn`/`decision`/`discussion` entries together with currently open `in_progress` or `blocked` work items, active file-edit leases across all contributor accounts, and recent captured OpenCode subagent sessions so any sibling account resumes with complete continuity.
3. **Execution-Level Subagent Step Tracking**: Subagent delegation writes an `in_progress` DBOS checkpoint prior to process launch, flushes SQLite `_exonovel_sync_outbox` changes via the OpenCode plugin across session creation, tool execution boundaries, compaction, status changes, errors, and idle transitions (`014-005`), and reconciles the parent checkpoint cleanly upon exit.
4. **Backup-Only Operational Self-Sufficiency**: Workspace authentication and persistence availability gates treat Primary and Backup Neon configuration variables symmetrically, keeping local tooling functional exclusively against Backup Neon without issuing SQL queries to a suspended or budget-exhausted Primary instance (`002-007`).
5. **Single-Secret Sibling Account Auto-Onboarding Hub (`exonovel.exosystems.net`)**: Newly introduced sibling accounts start in clean preview workspaces without copying dozens of manual environment secrets. Production serves an authenticated hub bootstrap endpoint (`POST /api/cms/sibling-bootstrap` on `https://exonovel.exosystems.net`) verified in constant time against an administrator session, `EXONOVEL_HUB_TOKEN`, or `ADMIN_PASSCODE`. With that single bootstrap credential, `scripts/memory/mem.py onboard --author <email>` fetches active writer/peer DB URLs, pool encryption key, GitHub sync token, healthy inference keys, and email credentials from production and `sync_console.provider_pool`, writes mode-`0600` gitignored `.env.local`, configures OpenCode and local MCP bridges, registers the contributor in `sync_console.sibling_accounts`, records an onboarding entry in `sync_console.session_events`, and immediately hydrates cross-account leases and `in_progress` checkpoints.

## Consequences

- Sibling accounts inspecting `session-context` immediately observe interrupted `in_progress` parent tasks, active edit locks, updated architectural decisions, and partial OpenCode tool/message transcripts stored in Backup Neon.
- Dual-Neon failover continuity extends across workspace authentication checks without introducing polling timers or Primary wakeups.
- Onboarding an additional sibling account requires only a single shared bootstrap secret rather than manual secret-by-secret duplication across containers, while zero secrets are stored in Git.
