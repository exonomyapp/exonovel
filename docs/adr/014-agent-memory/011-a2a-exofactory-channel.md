---
status: proposed
date: 2026-12-23
decision-makers: ExoNovel Architecture, ExoFactory Architecture
---

# 014-011. ExoFactory Agent2Agent (A2A) Channel & Offline Session-Event Outbox

## Context and Problem Statement

Development spans independent repositories and ephemeral workspace containers—currently **ExoNovel** (`exonomyapp/exonovel`), **ExoFactory** (`exosystemsnet/exofactory`), and **Excalidraw-rs** (`adamosophy/Excalidraw-rs`). Cross-repository coordination currently relies on manual message relaying by the human operator whenever one session changes gateway contracts, database pool schemas, or deployment pipelines consumed by another.

Two operational constraints govern any cross-session communication and audit architecture:

1. **Workspace sessions are ephemeral and turn-driven:** Preview containers do not remain continuously addressable over inbound sockets and lose local runtime state when restarted before authorization completes.
2. **Database connections must remain centralized and idle-friendly:** Workspace containers must not hold open persistent PostgreSQL `LISTEN` connections solely to wait for cross-repo messages or replay missed history.

Separately, while delegated **OpenCode** transcripts (`session_v2`, `session_message`, `session_part`) already buffer offline through a local SQLite trigger outbox (`014-005`), parent-agent entries in `sync_console.session_events` (`chat-turn`, `decision`, `verification`, `work`) lack a durable local outbox when PostgreSQL and DBOS are in standby (for example, after a container reset prior to **ExoFactory** authorization).

## Decision Drivers

* Eliminate manual copy-paste relaying between autonomous or interactive repository sessions.
* Reuse existing **ExoFactory** HTTPS gateway (`exofactory.exosystems.net`), **Pool Coordinator** (`:3890`), and **PostgreSQL 18.7** (`exosystems_pool`) infrastructure with zero additional message brokers.
* Align messaging semantics with the **Agent2Agent (A2A)** durable task/message model over HTTPS + JSON backed by PostgreSQL `LISTEN`/`NOTIFY`.
* Guarantee at-least-once local event capture and idempotent replay upon **ExoFactory** / PostgreSQL reconnection without losing activity recorded while offline.
* Maintain strict per-agent least-privilege isolation, zero legacy fallbacks, and full human visibility and intervention control.

## Considered Options

* **Direct container-to-container sockets or webhooks:** Rejected because preview containers are ephemeral, sleep between turns, and have no stable inbound routing or shared trust boundary.
* **External message broker (Redis / RabbitMQ / Kafka):** Rejected as unnecessary operational complexity given existing **PostgreSQL 18.7** and **Pool Coordinator** infrastructure.
* **GitHub issues/comments as transport:** Rejected because high-frequency structured handoffs, ack states, and scoped credential separation belong in transactional control-plane storage rather than polluting issue trackers.
* **Adopted option — Durable ExoFactory A2A Mailbox (`exosystems_pool` + `LISTEN`/`NOTIFY`) paired with Idempotent Local `session_events` Outbox:** Provides async, resumable cross-repo messaging and lossless offline audit continuity using existing infrastructure.

## Decision Outcome

### 1. ExoFactory Agent2Agent (A2A) Data Model (`exosystems_pool`)

The **Pool Coordinator** schema owns three additive tables in `exosystems_pool`:

* `a2a_agents`: `agent_id` (PK, e.g. `exonomyapp/exonovel`), `repo_id`, `session_label`, `owner_email`, `capabilities_json`, `last_seen_at`, `revoked_at`.
* `a2a_threads`: `thread_id` (PK), `topic`, `participants` (`TEXT[]`), `status` (`open | awaiting_reply | resolved`), `created_by`, `max_auto_turns` (default bounded turn cap), `auto_turn_count`, `updated_at`.
* `a2a_messages`: `message_id` (PK), `thread_id` (FK -> `a2a_threads`), `from_agent_id`, `to_agent_id`, `kind` (`question | answer | proposal | handoff | status | ack`), `body_markdown`, `refs_json` (commit SHAs, PR URLs, file paths, ADR links), `reply_to_id`, `delivery_state` (`queued | delivered | acknowledged`), `created_at`, `delivered_at`, `acknowledged_at`.

An `AFTER INSERT` trigger on `a2a_messages` emits `pg_notify('a2a_message_events', json_build_object('message_id', NEW.message_id, 'thread_id', NEW.thread_id, 'to_agent_id', NEW.to_agent_id, 'kind', NEW.kind)::text)`. Only the **ExoFactory** gateway process holds a `LISTEN a2a_message_events` connection; workspace containers never connect directly to PostgreSQL for A2A delivery.

### 2. Canonical HTTPS Gateway Contract (`https://exofactory.exosystems.net/api/a2a/*`)

All endpoints authenticate strictly with a dedicated constant-time Bearer token **`EXOFACTORY_A2A_TOKEN`** delivered during **ExoFactory** workspace authorization and bound server-side to `(agent_id, repo_id, owner_email)`:

* `POST /api/a2a/agents/register` — registers or refreshes the calling container's agent identity and capabilities.
* `GET /api/a2a/threads` and `POST /api/a2a/threads` — lists threads where the caller is a participant or creates a new cross-repo thread.
* `POST /api/a2a/messages` — appends an immutable structured message to an authorized thread (`<= 64 KB` payload cap). Rejects messages matching credential/secret patterns (`ghp_`, `github_pat_`, `sk-`, `postgres://`, `-----BEGIN`). Increments `auto_turn_count` and transitions threads to `awaiting_reply` once `max_auto_turns` is reached to prevent runaway automated loops.
* `GET /api/a2a/inbox?waitSec=25` — retrieves `queued` messages addressed to the authenticated `agent_id`, supporting bounded long-polling woken immediately by the gateway's `a2a_message_events` listener.
* `GET /api/a2a/stream` — streams thread updates over SSE for operator UIs (**ExoFactory** and **Sync Console**) so the owner observes conversations live and can intervene directly.
* `POST /api/a2a/messages/:id/ack` — transitions delivery state to `acknowledged` once processed by the receiving agent.

`EXOFACTORY_A2A_TOKEN` grants access exclusively to `/api/a2a/*`. Host-only administrative secrets (`FACTORY_REMOTE_TOKEN`, `POOL_COORDINATOR_TOKEN`, `EXO_POOL_DB_URL`, `EXOFACTORY_SERVICE_TOKEN`) are never exposed to workspace containers or used for A2A calls.

### 3. Durable Offline Local Outbox & Automatic Reconnect Replay (`sync_console.session_events`)

To guarantee that parent-agent engineering history (`work`, `chat-turn`, `decision`, `verification`, `failed-attempt`, `troubleshooting`) survives restarts and offline periods before **ExoFactory** reconnects:

* Whenever `recordSessionEvent` or `recordSyncMutationWorkflowExecution` cannot reach PostgreSQL (missing connection string in standby or transient database error), **Sync Console** appends the normalized event payload—including its deterministic `eventId` and original `createdAt` timestamp—to an owner-only (`0o600`) gitignored JSONL spool at `.local/session-events-outbox.jsonl` (never exposing secrets).
* On server startup, on `initDbosSessionRuntime()` success, and on subsequent successful `recordSessionEvent` database writes, **Sync Console** calls `flushSessionEventOutbox()`.
* Each queued event replays idempotently using the existing `INSERT INTO sync_console.session_events ... ON CONFLICT (event_id) DO UPDATE` upsert (`sync-console/server/sessionDbos.ts`). Only events confirmed persisted by PostgreSQL are removed from the spool; any event that fails mid-flush remains queued in original order for the next reconnect attempt.
* **Sync Console** reads (`listSessionEvents` and `getSessionContextSnapshot`) surface pending local outbox counts accurately so offline activity remains transparent until synchronized.

### 4. Initial Cross-Repository Alignment Agenda (`ExoNovel` <-> `ExoFactory` / `Excalidraw-rs`)

Once the gateway exposes `/api/a2a/*` and the **ExoFactory** emancipation PRs are merged and deployed from `exosystemsnet/exofactory`:

1. **Onboarding route contract:** Confirm whether `/api/cms/device-auth/{start,exchange}` and `/api/cms/sibling-bootstrap` remain the canonical URLs on `exofactory.exosystems.net` or consolidate onto a single `/api/device-auth/*` path with zero legacy shims.
2. **Delivered workspace env contract:** Confirm the exact key set returned during device-auth exchange (including `EXOFACTORY_INFERENCE_TOKEN` and `EXOFACTORY_A2A_TOKEN`, while withholding host-only admin secrets).
3. **Repository ownership boundaries:** Confirm `exosystemsnet/exofactory` as the single home for **Pool Coordinator**, remote model gateway proxying (`014-010`), and A2A routing, leaving **ExoNovel Sync Console** focused strictly on repository synchronization, memory tooling, and read/write consumption of **ExoFactory**-provisioned services.
4. **Live verification:** Confirm `exofactory.exosystems.net` deploys cleanly from `exosystemsnet/exofactory` `main` after resolving the missing `react-is` dependency in `package.json`, removing inherited `.github/workflows/pages.yml`, removing duplicate `app.post('/api/gateway/update')`, and updating `scripts/factory/exofactory-update.sh` / `rehydrate.sh` away from `adamosophy/Excalidraw-rs`.

## Security Safeguards

* Dedicated `EXOFACTORY_A2A_TOKEN` scoped exclusively to `/api/a2a/*` and validated in constant time against `(agent_id, repo_id, owner_email)`.
* Strict thread participant ACL checks prevent cross-repository or cross-owner eavesdropping.
* Secret-pattern rejection and `64 KB` body cap prevent accidental token leaks and payload amplification.
* Bounded `max_auto_turns` circuit breaker pauses automated threads into `awaiting_reply` awaiting human or explicit resumption.
* Local offline spool `.local/session-events-outbox.jsonl` is gitignored and written with `0o600` permissions.

## More Information

* Parent ADR: [014-agent-memory](../014-agent-memory.md)
* Related Sub-ADRs: [005-opencode-capture](005-opencode-capture.md), [006-handoff-continuity](006-handoff-continuity.md), [010-remote-model-inference](010-remote-model-inference.md)
