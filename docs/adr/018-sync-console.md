---
status: accepted
date: 2026-12-22
decision-makers: ExoNovel Architecture
related:
  - 002-data/010-peer-pool-sync.md
  - 006-stack/004-provider-pool.md
  - 014-agent-memory/006-handoff-continuity.md
---

# 018. Standalone Repo-Agnostic Console, Three-Tab Separation & Domain-Scoped Erasure

## Context and Problem Statement

Embedding synchronization tooling inside an application repository couples developer tooling to a single product and mixes coding workflows with platform administration. A standalone console should bind cleanly to any single repository, separate developer workflows from operator diagnostics, and erase every trace of a removed repository without affecting shared services or sibling projects.

## Decision Drivers

* Keep product repositories free of duplicated console source code.
* Separate repository development workflows from shared platform administration.
* Prevent cross-repository contamination by enforcing single, immutable bindings.
* Guarantee complete, leak-free deletion of all repository-scoped records and logs.
* Keep onboarding effortless while preserving a clear trust boundary for unknown workspaces.

## Considered Options

* **Keep console tooling embedded inside each application repository with editable remote targets**
* **Standalone repo-agnostic console with three role-aligned tabs, bind-once lifecycle, and logical domain isolation**

## Decision Outcome

Chosen option: **Standalone repo-agnostic console with three role-aligned tabs, bind-once lifecycle, and logical domain isolation**.

### 1. Standalone Console & Phased Extraction

* The console lives in its own dedicated repository so product repositories contain only product code and documentation.
* Extraction proceeds in safe phases: stand up the dedicated repository, verify binding against an active product repository, cut over workspaces, and remove embedded console files only after verification passes.

### 2. Three Role-Aligned Tabs

* **Code**: Manages diffs, conflict resolution, commit drafting, push checks, and deployment verification for the bound repository. When unbound, it requests the target repository URL once; once bound, the input collapses into the clickable top status row beside a delete control.
* **Memory**: Houses developer-facing context only — engine summary, active services, architecture map, documentation reader/editor, lessons, session history, and file leases.
* **Providers**: Houses operator-facing shared services — credential and database pool management, operations history, upstream tool upgrade monitoring, and the live query bench. Installed tool versions derive from one live source so summaries and upgrade inventories always agree, and superseded proposals close automatically.

### 3. Bind-Once Lifecycle & Domain-Scoped Erasure

* A console instance binds to at most one repository at a time and forbids in-place target editing.
* Removing a binding triggers a confirmed purge against that repository's isolated logical domain, cascading deletion across all repository-scoped records, transcripts, logs, and local indexes while preserving shared credentials, global pool telemetry, and appearance preferences.

### 4. Onboarding Flow & Trust Boundary

* Starting from a blank container follows one clear sequence: load the standalone console, enter the target repository URL in **Code**, and — only if the container is not already authorized — complete a single **Approve Workspace** confirmation on the central control plane.
* Pre-authorized workspaces skip confirmation completely. After approval, runtime configuration persists automatically with no manual email or secret entry.

### Consequences

* Good, because product repositories stay lean and developer views remain free of operator noise.
* Good, because logical domain isolation makes complete erasure deterministic and prevents cross-repo leakage.
* Bad, because removing a bound repository permanently erases its console history and logs (leaving the remote repository intact).

### Confirmation

* Verified by confirming consistent single-source tool version reporting, role-separated **Code** / **Memory** / **Providers** views, isolated domain schema presence, and full-width flowing documentation rendering.

## Current Context Snapshot

* **Standalone target repository**: `exosystemsnet/sync-console` (extraction pending cutover; embedded console remains active in `exonomyapp/exonovel` under `sync-console/`).
* **Domain registry**: `sync_console.repo_domains` seeded for `exonomyapp/exonovel` with additive `repo_id` foreign keys (`ON DELETE CASCADE`) on repo-scoped tables.
* **Control-plane onboarding**: **ExoFactory** (`https://exofactory.exosystems.net`) manages single-click workspace approval and encrypted runtime bundle delivery.
