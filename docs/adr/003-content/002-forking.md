---
status: proposed
date: 2026-11-19
decision-makers: ExoNovel Architecture
parent: ../003-content.md
related:
  - ../015-source-snapshots.md
  - ../016-character-agents.md
  - ../017-consensus-publishing.md
---

# 003-002. Story Architecture Parts & Permissioned Forking

## Context and Problem Statement

Sharing in ExoNovel centers on discrete dimensions of a story's architecture so other authors can discover them—for example, taking interest in a character's biography—and include or adapt them in their own works.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

1. **First-Class Shareable Parts**:
   - **Characters**: Biographies, traits, arcs, relationship graphs.
   - **Plots**: Beat sequences, plotlines, structural outlines.
   - **Timelines / Threads**: Chronological events, narrative threads, continuity timelines.
   - **Themes**: Core motifs, thematic statements, symbolic arcs.
2. **Google Docs-Style Sharing & Live Co-Editing**:
   - Standard sharing controls (invite collaborators, link access, role-based view/comment/edit) plus live simultaneous co-editing.
3. **Permissioned Forking to a New Owner**:
   - Each shareable part carries an explicit `allow_fork` / fork-permission policy set by its `owner_did`.
   - When permitted, another author may **fork** the part into their own project:
     - A new independent copy is created with `owner_did` set to the forking author's `did:peer`.
     - `forked_from_id` and `origin_owner_did` remain recorded for provenance/attribution.

### Consequences

* Good, because the decision provides an unambiguous architectural contract for implementation and review.
* Bad, because changes to this boundary require updating dependent specifications and verification checks.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
