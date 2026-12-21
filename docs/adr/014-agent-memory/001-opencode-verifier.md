---
status: proposed
date: 2026-12-08
decision-makers: ExoNovel Architecture
parent: ../014-agent-memory.md
related:
  - ../005-docs-ui/004-inference.md
  - ../006-stack.md
status-note: "extends [014-agent-memory](../014-agent-memory.md) `opencode-run` and dual-memory architecture"
---

# 014-001. OpenCode Independent-Verifier Checkout & Escalation Workflow

## Context and Problem Statement

Under [014-agent-memory](../014-agent-memory.md), `scripts/memory/mem.py opencode-run --tier L|M|S|D` delegates focused coding sub-tasks to verified free OpenCode models wired to `ladybug-memory` (`:3177`), `codebase-memory-mcp`, and `Julia-1-ONNX` (`:3178`). However, having the same active editing context verify its own changes risks confirmation bias, dirty-tree interference inside `/app/applet`, and unverified assumptions slipping into pushes or ADRs.

A dedicated **independent-verifier workflow** isolates verification from active implementation so ExoNovel changes are audited against ADR invariants, static Rust gates, and test suites inside an uncontaminated checkout before release or escalation.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

### 1. Isolated Verifier Checkout (Non-Mutating Mirror)
- **Clean Mirror / Worktree Outside `/app/applet`**: Verification runs against a dedicated read-only staging snapshot (e.g., `/root/.exonovel-memory/verifier-checkout`) synchronized from the candidate workspace delta or target commit SHA—never mutating the primary working tree or polluting `/app/applet` with `target/` build artifacts.
- **Zero-Schedule Event Trigger**: Invoked on demand before major pushes, multi-crate refactors, or PR merges—never via background polling timers.

### 2. Dual-Memory + Decision-Engine Verification Pass
- **Tiered Selection (`S` -> `M` -> `L` & `D`)**:
  - Runs `D` (`Julia-1-ONNX` `:3178`) for fast binary/score triage (e.g., selecting whether a change touches Rust AST, RLS SQL policies, `.ftl` parity, or ADRs).
  - Runs OpenCode independent verifier (`opencode run --standalone --auto --format json`) pinned to read-only inspection prompts with live MCP access to:
    1. **Docs & ADR Graph (`:3177`)**: Checks `GOVERNS` edges to ensure modified modules still satisfy Accepted ADR invariants (`001-005`, `001-006`, `002-006`, `009`, `012`, `013`).
    2. **Source Symbol Graph (`codebase-memory-mcp`)**: Traces cross-crate call paths (`search_graph`, `trace_call_path`) for stale callers or missing cleanup guards.
- **Deterministic Local Gates**: Executes `.agents/skills/exonovel-rust-audit/scripts/audit.py`, `npm run test:sync`, Sync Console `tsc` / `vite build`, and checks public GitHub Actions Check Runs (`Build & Package ExoNovel (Leptos 0.8)` & `Deploy Finished ExoNovel Package to Production`).

### 3. Structured Verdicts & Escalation Ladder
Every verifier run emits a structured, evidence-only verdict (without speculative language):
- **`PASS`**: All deterministic checks and ADR traceability invariants verified; cited commit SHA / test counts attached.
- **`ESCALATE_TIER`**: Small/Medium verifier detects ambiguous cross-crate ownership, RLS policy interaction, or Fluent mismatch -> escalates context bundle once to `L` (`tiers.large.model`) for deeper static reasoning.
- **`BLOCK_AND_ESCALATE`**: Deterministic audit, build diagnostic, or ADR violation fails -> blocks release advancement and returns exact file/line evidence plus failing invariant to the primary coding session (or records a verified defect lesson in `docs/memory-lessons.json` + Neon `sync_console.memory_lessons`).
- **Scope Boundary**: The independent verifier never auto-commits, pushes directly to `main`, or rewrites user code; it acts solely as an audited verification and escalation gate.

### Consequences

* Good, because the decision provides an unambiguous architectural contract for implementation and review.
* Bad, because changes to this boundary require updating dependent specifications and verification checks.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
