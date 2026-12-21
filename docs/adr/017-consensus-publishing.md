---
status: proposed
date: 2026-12-08
decision-makers: ExoNovel Architecture
related:
  - 002-data/002-iroh.md
  - 002-data/006-rls-tenancy.md
  - 003-content.md
  - 004-pay.md
  - 011-desk.md
  - 012-scratchpad.md
  - 015-source-snapshots.md
  - 016-character-agents.md
status-note: "system workflow driven by `\"The Indelibles\"` -> `journal8.online` collaborative publication model in `docs/testing/{world-cast,ux-script}.md`"
---

# 017. Research-to-Consensus (2+2) Groups & Multi-Byline Publishing Workflow

## Context and Problem Statement

Real-world collaborative reporting, anthology editing, and hybrid Co-diary collectives face two recurring failure modes: (1) publishing unverified rumor/propaganda mixed with primary reporting, and (2) editorial paralysis when every dissenting participant holds an individual veto over consensus copy.

In ExoNovel's `"The Indelibles"` scenario (`docs/testing/world-cast.md`), two co-architects (**Olena** and **Tariq**) each run **two parallel all-member groups (`2+2 = 4` groups)**: a **Research & Fact Verification** desk and a paired **Consensus Content Creation** desk feeding into **`journal8.online`**, with **active Collaborators (`6`)** balanced by **read-only Readers (`2`)** per group and deterministic `willow_*` coordinates so groups survive network outages. This verification and publishing pattern operates as a reusable, domain-agnostic system workflow.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

![Paired Research and Consensus Publishing Workflow](/diagrams/consensus-publishing-flow.svg)

### 1. Paired Two-Stage Group Topology (`Research Desk` -> `Consensus Desk`)
- **Stage 1 — Fact Verification Group (`group_role = 'research'`)**:
  - Dedicated workspace (`groups` + `scratchpads`) for auditing primary claims, neighborhood reports, and preserved writer-bound static source snapshots ([015-source-snapshots](015-source-snapshots.md)) against distortion before drafting.
  - Emits structured **Verified Claim / Source Check** links referencing `source_snapshot_id` + `snapshot_sha256` without leaking unverified noise onto the front page.
- **Stage 2 — No-Single-Veto Consensus Group (`group_role = 'consensus'`)**:
  - Explicitly linked (`verified_by_group_id`) to its paired Research group so drafters assemble narrative and nonfiction dispatches directly from verified evidence.
  - **Consensus Sign-Off Rule (Zero Single-Member Veto)**: Publication readiness evaluates configurable group quorum/supermajority sign-off among active `Collaborators` (recorded cleanly via signed `did:peer:4` / persona approvals) rather than blocking indefinitely on one single holdout, while optionally recording concise dissenting margin notes alongside the consensus edition.

### 2. Asymmetric Roles (`Collaborators` vs. `Readers`) & Multi-Persona Safety
- Reuses [012-scratchpad](012-scratchpad.md)'s strict two-role model across groups, chats, and Co-diaries:
  - **`Collaborator`**: Active drafting, Loro CRDT cursor presence, source citation attachment, and consensus voting under the member's selected `@Persona` (`author_persona_did`).
  - **`Reader`**: Enforced read-only observer (`403` on write/sync endpoints + PostgreSQL `NOBYPASSRLS` checks per [002-006](002-data/006-rls-tenancy.md)) providing transparent peer oversight (e.g., 2 rotated `Readers` alongside 6 `Collaborators` inside an 8-member editorial circle) without write mutation authority.

### 3. Willow-Detached P2P Continuity & `Create Work` Multi-Byline Graduation
- Every `groups`, verification note, and consensus Co-diary entry persists deterministic `willow_namespace`, `willow_subspace`, `willow_path`, and `willow_timestamp_us` coordinates ([002-002](002-data/002-iroh.md)) so all research chats, cited snapshots, and consensus drafts detach cleanly into `willow25` + `iroh` offline sync rooms during blackouts.
- Once consensus quorum clears, an authorized Collaborator graduates the verified draft via Desk's **`Create ▾`** flow ([011-desk](011-desk.md)) into a multi-byline `Work` (`works` + `work_collaborators` retaining `source_scratchpad_id` and linked Research `source_snapshot_ids`), ready for serialized periodical publishing (`journal8.online`) and optional group revenue/paywall splits ([004-pay](004-pay.md)).

### Consequences

* Good, because the decision provides an unambiguous architectural contract for implementation and review.
* Bad, because changes to this boundary require updating dependent specifications and verification checks.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
