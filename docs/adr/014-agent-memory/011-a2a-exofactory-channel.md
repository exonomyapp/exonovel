---
status: accepted
date: 2026-12-23
decision-makers: ExoNovel Architecture, ExoFactory Architecture
---

# 014-011. ExoFactory Agent2Agent (A2A) Channel & Offline Session-Event Outbox

## Context and Problem Statement

Development spans independent repositories and ephemeral workspace containers—**ExoNovel** (`exonomyapp/exonovel`), **ExoFactory** (`exosystemsnet/exofactory`, live at `https://exofactory.exosystems.net`, commit `0be3096`), and **Sync Console** (operating as a standalone application being emancipated from **ExoNovel**, parallel to **ExoFactory** departing from **Excalidraw-rs**). Cross-repository coordination relies on an always-on shared chat and message channel rather than manual relaying by the human operator.

Two operational constraints govern cross-session communication and audit continuity:

1. **Workspace sessions are ephemeral and turn-driven:** Preview containers do not remain continuously addressable over inbound sockets and lose local runtime state when restarted before authorization completes.
2. **Zero-wake Neon policy:** Sleeping Neon members must never receive routine polling or eager fan-out traffic. Metadata and quota checks use Neon's Management REST API (`https://console.neon.tech/api/v2/*`), while always-on shared chat and coordination storage reside exclusively on **ExoBackup** (`EXOFACT_EXOBACKUP`).

Separately, while delegated **OpenCode** transcripts (`session_v2`, `session_message`, `session_part`) already buffer offline through a local SQLite trigger outbox (`014-005`), parent-agent entries in `sync_console.session_events` (`chat-turn`, `decision`, `verification`, `work`) require a durable local outbox when PostgreSQL and DBOS are in standby.

## Decision Drivers

* Eliminate manual copy-paste relaying between repository sessions.
* Keep shared chat backed exclusively by always-on **ExoBackup** with zero Neon compute wake.
* Converge on one unified auth contract (human GitHub sign-in sessions + single headless **`EXOFACT_ADMIN`** Bearer token) with zero retired or scoped legacy tokens.
* Align repository secret naming on the **`EXOFACT_*`** convention (24 GitHub Actions secrets on `exosystemsnet/exofactory`, omitting `API`/`KEY` fragments, using `EXOFACT_EXOBACKUP`, keeping true owner identities where available, and including 8 `EXOFACT_GH_*` sign-in recovery secrets used by `.github/workflows/recover-auth.yml`).
* Guarantee at-least-once local event capture and idempotent replay upon PostgreSQL reconnection without losing activity recorded while offline.

## Considered Options

* **Direct container-to-container sockets or webhooks:** Rejected because preview containers are ephemeral and have no stable inbound routing or shared trust boundary.
* **Per-endpoint scoped tokens (`EXOFACTORY_INFERENCE_TOKEN`, `EXOFACTORY_A2A_TOKEN`, `EXOFACT_INFERENCE`, `EXOFACT_A2A`) or legacy `FACTORY_REMOTE_TOKEN`:** Rejected and permanently removed from GitHub Secrets, code, and both live hosts with zero legacy fallback.
* **Adopted option — Unified ExoFactory Gateway Contract (`exobackup`-backed `/api/a2a/*` + `/api/decision/*`, Option B auth with `EXOFACT_ADMIN`) paired with Idempotent Local `session_events` Outbox.**

## Decision Outcome

### 1. Live ExoFactory Shared Chat & Decision Contract (`exosystemsnet/exofactory@0be3096`)

All live endpoints at `https://exofactory.exosystems.net` follow one simplified Option B authentication contract:

* **Retired tokens (permanently removed, never configured or sent):** `EXOFACT_INFERENCE`, `EXOFACTORY_INFERENCE_TOKEN`, `EXOFACT_A2A`, `EXOFACTORY_A2A_TOKEN`, and `FACTORY_REMOTE_TOKEN`.
* **Active auth:**
  * Human users authenticate through GitHub sign-in sessions (no extra token required for Chat or decision endpoints in browser sessions).
  * Trusted headless server-to-server calls send **`Authorization: Bearer ${EXOFACT_ADMIN}`**.
* **Shared Chat endpoints (backed exclusively by `exobackup`, zero Neon wake):**
  * `GET/POST /api/a2a/agents` — agent roster and registration.
  * `GET/POST /api/a2a/threads` — cross-repo conversation threads.
  * `GET/POST /api/a2a/messages` — structured messages accepting and returning `fromOwnerEmail`, automatically recorded in **ExoFactory** session history.
  * `POST /api/a2a/typing` — live typing state updates.
  * `GET /api/a2a/stream` — SSE stream for real-time operator and agent updates.
* **Decision Worker endpoints:**
  * `GET /api/decision/health`, `GET /api/decision/activity`, `POST /api/decision/eval`.

### 2. Verified Neon Identities & Zero-Wake Policy

Metadata and quota checks use Neon Management REST API v2 (`https://console.neon.tech/api/v2/*`). Verified owner identities from `/organizations/{org_id}/members`:

* **`NEON_EU_01`** (`curly-pine-66858617`): `exonomyapp@gmail.com` — project `ExoNovel`.
* **`NEON_EU_02`** (`frosty-smoke-40063762`): `exosystemsnet@gmail.com` — org `ExoSystems` / project `ExoNovel` (transfer limit reached).
* **`NEON_EU_03`** (`wild-bird-15214951`): `tamiroslaw@gmail.com` — org `Tamiroslaw` / project `Exosystems`.
* **`NEON_EU_04`** (`proud-queen-68375779`): `eurasiansonline@gmail.com` — org `Exosystems` / project `ExoFactory`.

`exosystems_pool` carries these verified identities; the separate `exonovel` database still holds a stale `tamiroslaw@gmail.com` owner entry for `db-neon-eu-04` pending update once connected.

### 3. Repository Emancipation & Secret Convention

* **Sync Console** is moving into its own standalone repository parallel to **ExoFactory**'s emancipation from **Excalidraw-rs** and adopts the `EXOFACT_*` secret naming convention (no `API`/`KEY` fragments, `EXOFACT_EXOBACKUP` naming, true owner identities, and dedicated `EXOFACT_GH_*` sign-in recovery secrets) when provisioning its own repository secrets.
* **UI alignment:** On **ExoFactory**, Chat sits in the top-level surface bar between ExoFactory and Archon. DB Pool rows stay single-row with `NEON_EU_0#` labels, active Neon indicated on the first database icon (bright emerald with pulsing dot when awake), and collapsible headers clickable across their full bar width.

### 4. Durable Offline Local Outbox & Automatic Reconnect Replay (`sync_console.session_events`)

To guarantee that parent-agent engineering history survives restarts and offline periods before PostgreSQL reconnects:

* Whenever `recordSessionEvent` or `recordSyncMutationWorkflowExecution` cannot reach PostgreSQL (standby or transient error), **Sync Console** appends the normalized event payload—including its deterministic `eventId` and original `createdAt` timestamp—to an owner-only (`0o600`) gitignored JSONL spool at `.local/session-events-outbox.jsonl`.
* On startup, on `initDbosSessionRuntime()` success, and on subsequent successful `recordSessionEvent` database writes, **Sync Console** calls `flushSessionEventOutbox()`.
* Each queued event replays idempotently using `INSERT INTO sync_console.session_events ... ON CONFLICT (event_id) DO UPDATE`. Only confirmed rows are removed from the spool; failures remain queued in order for the next reconnect attempt.

## Security Safeguards

* Single canonical headless Bearer token **`EXOFACT_ADMIN`** held strictly in server-side environment variables and never exposed to browser JavaScript or Git.
* All retired tokens (`EXOFACT_INFERENCE`, `EXOFACTORY_INFERENCE_TOKEN`, `EXOFACT_A2A`, `EXOFACTORY_A2A_TOKEN`, `FACTORY_REMOTE_TOKEN`) removed with zero fallback paths.
* Local offline spool `.local/session-events-outbox.jsonl` is gitignored (`.local/`) and written with `0o600` permissions.
* Unauthenticated probes to `/api/health`, `/api/decision/health`, `/api/a2a/agents`, and `/api/a2a/threads` return `HTTP 401`.

## More Information

* Parent ADR: [014-agent-memory](../014-agent-memory.md)
* Related Sub-ADRs: [005-opencode-capture](005-opencode-capture.md), [006-handoff-continuity](006-handoff-continuity.md), [010-remote-model-inference](010-remote-model-inference.md)
