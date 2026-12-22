---
status: proposed
date: 2026-12-22
decision-makers: ExoNovel Architecture
parent: ../014-agent-memory.md
related:
  - ../005-docs-ui/005-admin-services.md
  - ../006-stack/001-releases.md
  - ../006-stack/002-sync-workflows.md
---

# 014-009. Upgrade OpenCode CLI to 2.6.7

## Context and Problem Statement

Automated upstream release monitoring detected a newer upstream release for **OpenCode CLI** (`opencode`), candidate target `2.6.7` (`prop-opencode-2.6.7`, upstream reference https://github.com/anomalyco/opencode/releases/tag/v2.6.7). The installed runtime baseline must always resolve from live binary inspection rather than cached snapshots.

## Decision Drivers

* Verify memory footprint and startup cache behavior against the 4 GB workspace container ceiling.
* Confirm no background polling loops or unpooled idle locks block Neon compute suspension.
* Keep workspace tooling changes isolated to `sync-console/` and `scripts/memory/` without altering the production Rust/Leptos server.

## Considered Options

* **Remain on the currently installed OpenCode CLI baseline**
* **Evaluate and upgrade OpenCode CLI to `2.6.7` with rollback pinned to the prior binary**

## Decision Outcome

Chosen option: **Proposed evaluation of OpenCode CLI `2.6.7`** (auto-upgrade disabled pending verification). Release notes highlight expanded Persistent mode support on Responses API models and Markdown session export.

### Consequences

* Good, because upgrading remains explicit and auditable with a documented rollback path via `scripts/memory/bootstrap_memory.py`.
* Bad, because release compatibility must be confirmed inside the 4 GB workspace budget prior to activation.

### Confirmation

* Verified by inspecting live `opencode --version`, running a smoke check against `mem.py opencode-run`, and confirming `getToolUpgradeMonitorStatus()` matches the Engine summary header.

## More Information

* Related proposal identifier: `prop-opencode-2.6.7`.
* Upstream release notes: https://github.com/anomalyco/opencode/releases/tag/v2.6.7.
