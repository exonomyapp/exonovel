---
status: accepted
date: 2026-12-22
decision-makers: ExoNovel Architecture
related:
  - 002-data/010-peer-pool-sync.md
  - 006-stack/004-provider-pool.md
  - 014-agent-memory/006-handoff-continuity.md
---

# 018. Standalone Repo-Agnostic Sync Console, Three-Tab Separation & Domain-Scoped Erasure

## Context and Problem Statement

Embedding synchronization tooling inside an application repository couples developer tooling to a single product and mixes developer workflows with platform-operator diagnostics. A standalone console should bind cleanly to any single repository, separate coding workflows from infrastructure administration, and erase every trace of a removed repository without affecting shared services or sibling projects.

## Decision Drivers

* Keep application repositories free of duplicated developer-console source code.
* Separate repository development views from shared platform-operator diagnostics.
* Prevent cross-repository contamination by enforcing single, immutable bindings.
* Guarantee complete, leak-free deletion of all repository-scoped records and logs.
* Minimize onboarding friction while preserving an explicit trust boundary for unknown workspaces.

## Considered Options

* **Keep console tooling embedded inside each application repository with editable remote targets**
* **Standalone repo-agnostic console with three role-aligned tabs, bind-once lifecycle, and logical domain isolation**

## Decision Outcome

Chosen option: **Standalone repo-agnostic console with three role-aligned tabs, bind-once lifecycle, and logical domain isolation**.

### 1. Standalone Console & Phased Extraction

* The console lives in its own dedicated repository (`exosystemsnet/sync-console`) so product repositories contain only product code and documentation.
* Extraction proceeds in phases: seed the standalone repository, verify live binding against an active product repository, cut over active workspaces, and only then remove embedded console files from product repositories.

### 2. Three Role-Aligned Tabs

* **Code**: Manages diff review, conflict resolution, commit drafting, push checks, and deployment verification for the bound repository. When unbound, it presents a single repository URL input; once bound, the input collapses into the clickable top status row beside a **Delete** control.
* **Memory**: Houses developer-facing context only — engine summary, active services, architecture map, documentation reader/editor, lessons, session history, and file leases.
* **Providers**: Houses operator-facing and shared platform views — credential and database pool management, operations history, upstream tool upgrade monitoring, and the live query bench. Installed tool versions resolve from a single live inspection source so header summaries and upgrade inventories never drift, and superseded proposals close automatically.

### 3. Bind-Once Lifecycle & Domain-Scoped Erasure

* A console instance binds to at most one repository URL at a time and forbids in-place target editing.
* Removing a binding triggers a confirmed **Delete & Purge** operation against that repository's isolated logical domain, cascading deletion across all repository-scoped records, transcripts, operational logs, and local indexes while preserving global credentials, shared pool telemetry, and appearance preferences.

### 4. Onboarding Trust Boundary

* Pre-authorized workspaces connect automatically with zero prompts.
* Brand-new untrusted workspaces display a single confirmation card with one **Approve Workspace** action that opens the central control plane, authorizes the workspace once, delivers runtime configuration securely, and clears the card permanently with no manual secret or email entry.

### Consequences

* Good, because product repositories stay lean and developer views remain free of operator noise.
* Good, because logical domain isolation makes complete erasure deterministic and prevents cross-repo leakage.
* Bad, because removing a bound repository permanently erases its console history and logs (leaving the remote repository intact).

### Confirmation

* Verified through consistent single-source tool version reporting, role-separated **Code** / **Memory** / **Providers** navigation, isolated domain schema checks, and complete post-purge verification across synthetic domains.
