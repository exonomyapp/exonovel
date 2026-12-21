---
status: accepted
date: 2026-12-16
decision-makers: ExoNovel Architecture
parent: ../014-agent-memory.md
related:
  - ../../002-data/001-neon.md
  - 001-opencode-verifier.md
---

# 014-004. Telemetry Provenance Storage, Uniform Operational UI & Single-Event Decision Reporting

## Context and Problem Statement

Operation telemetry across the Sync Console Memory Tooling workspace records execution history for documentation graph lookups (`ladybug-memory`), structural source symbol indexing (`codebase-memory`), System-1 local classification (`decision-model`), and subagent delegation (`opencode`). Previously, two telemetry problems obscured operational clarity:

1. **Tool identity vs. visual surface coupling**: Persisted event rows in `sync_console.memory_op_events` stored only server identifiers (`decision-model`, `codebase-memory`, `ladybug-memory`, `opencode`) without freezing the active model brand or runtime version (`SupersonicLabs/Julia-1-ONNX`, `ONNX Runtime 1.32.0`, `codebase-memory-mcp 0.13.0`, `OpenCode 2.5.1`) on each historical record. Conversely, expanded event drawers printed verbose vendor and version strings inline next to operational role labels, cluttering inspection layouts while still losing historical version provenance once containers upgraded.
2. **Duplicate decision events and suppressed results**: HTTP `POST /decide` calls logged an uninformative `"http:/decide"` completion row whose target was overwritten with `"1 result(s)"` and whose detail stored only `"local/julia-1-onnx"`. Meanwhile, the `mem.py decide` CLI wrapper recorded a second client-side `"decide"` event milliseconds later with the original question but without the chosen outcome, doubling `Decision Calls` counts and hiding the actual classification answer from telemetry.
3. **Healthy status and read-operation classification drift**: Binary `status === 'ok'` checks colored healthy daemon indexing completions (`status=indexed`) in error-red, lowered computed lookup hit rates, and left symbol-graph `tools/call` operations out of `Reads` operation-intent tallies.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

### 1. Progressive Disclosure UI + Immutable Historical Provenance

- **Database Persistence (`sync_console.memory_op_events`)**: Persist nullable `tool_brand TEXT` and `tool_version TEXT` columns via idempotent `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` migrations (`sync-console/server/neonDb.ts`). `ON CONFLICT (event_key) DO UPDATE` uses `COALESCE(existing, excluded)` so the historical brand and version captured at execution time remain intact across future runtime or model upgrades.
- **Uniform Operational Surface with Historical Hover Tooltips (`sync-console/src/components/MemoryToolingPanel.tsx`)**: All operation rows and expanded detail drawers render timeless, vendor-neutral operational role labels (`Decision Classifier`, `Source Symbol Graph`, `Architecture & Docs Graph`, `Coding Subagent CLI`) via `<OperationalBrandLabel>`. Hovering or focusing any operational label displays the frozen per-event `toolBrand` and `toolVersion` (falling back to live active `MemoryToolVersions` for legacy rows without stored provenance) inside an accessible `role="tooltip"` popover.

### 2. Single-Event Authoritative Decision Telemetry & Result Surfacing

- **Server-Authoritative Decision Recording (`scripts/memory/upstream/decision_mcp.py`)**: HTTP `/decide` requests record under operation `"decide"`, preserve the evaluated question as `target`, attach `toolBrand` and `toolVersion`, and write the chosen answer, calibrated confidence percentage, and per-option probability breakdown into `detail` (`Result: <answer> (<pct>% confidence) · Options: ...`). Tool invocations via MCP (`_handle_call_tool`) likewise surface the formatted result summary in `detail`.
- **No Client-Side Mirror Duplicates (`scripts/memory/mem.py`, `sync-console/server/memoryBridge.ts`)**: `mem.py decide` and `_call_ladybug_tool` record client events strictly on pre-server transport failures (`error`), avoiding duplicate mirror rows when `:3177` or `:3178` already logged authoritative completion telemetry. Legacy client/server mirror pairs already stored in Neon collapse during `getMemoryActivityPayload` deduplication via `collapseLegacyMirrorPairs`.

### 3. Semantic Status Colors & Accurate Telemetry Counts

- **Status Semantics (`isHealthyOpStatus` / `isFailedOpStatus`)**: Healthy completion outcomes (`ok`, `indexed`, `success`, `succeeded`, `ready`, `healthy`, `pass`, `passed`, `completed`, `done`, `cached`) count as successful lookups and render green; only explicit failure statuses (`error`, `fail`, `failed`, `timeout`, etc.) count against `failedCalls` or render error-red.
- **Readable Daemon Logs & Operation Intent Classification**: `codebase-memory` `mcp.request` entries with `method=tools/call` promote the underlying `tool=` attribute (`search_graph`, `trace_call_path`, `query_graph`) to `op`, raw Go structured log lines format into plain-English summaries via `formatCodebaseMemoryDetail`, and `opBreakdown` counts read-oriented graph, trace, impact, list, and doc lookups cleanly under `Reads`.

### Consequences

- Historical operation audits retain exact model, engine, and runtime provenance per event across upgrades without exposing noisy vendor/version strings in default UI layouts.
- Each CLI or UI decision evaluation increments `Decision Calls` by exactly one event displaying both the full prompt and selected decision result.
- Lookup success metrics, latency sparklines, and operation-intent breakdowns accurately distinguish healthy background indexing (`indexed`) and read lookups from genuine tool failures.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
