---
status: proposed
date: 2026-11-19
decision-makers: ExoNovel Architecture
parent: ../003-content.md
---

# 003-001. Top 5 Publication Formats & Natural Structures

## Context and Problem Statement

Architectural specification for **003-001. Top 5 Publication Formats & Natural Structures**.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

Support five foundational publication formats, each with a dedicated **Planning/Authoring Workspace** and **Published Output Structure** (detailed in [scope.md](../../scope.md)):

1. **Novels**: Story bible (characters, worldbuilding, outlines) + `Parts -> Chapters -> Scenes & Sequels` -> published front matter, sequenced chapters, back matter.
2. **Articles & Creative Nonfiction**: Angle/thesis, hook/lead, pivot, subheaded sections, research notes -> published headline, deck, byline, sections, citations.
3. **Short Stories & Flash Fiction**: Single-conflict anchor, *in media res* hook, iceberg backstory, escalation, flashpoint, resonance -> standalone piece or anthology entry.
4. **Screenplays & Scripts**: Logline, treatment, beat sheet/index cards -> sluglines, action lines, character cues, dialogue, parentheticals in 12pt Courier (1 page ≈ 1 min).
5. **Poetry**: Lines/line breaks, stanzas, meter/rhythm notes, collection sequencing (micro-chapbook, chapbook, full collection) -> line-accurate publication.

### Consequences

* Good, because the decision provides an unambiguous architectural contract for implementation and review.
* Bad, because changes to this boundary require updating dependent specifications and verification checks.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
