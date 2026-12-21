---
status: proposed
date: 2026-11-19
decision-makers: ExoNovel Architecture
related:
  - 011-desk.md
  - 015-source-snapshots.md
  - 016-character-agents.md
  - 017-consensus-publishing.md
---

# 003. Content Models & Story Architecture Sharing

## Context and Problem Statement

Writers organize their thoughts differently depending on the publication format, yet collaborative creative writing in ExoNovel also centers on modular story building blocks that authors can expose, share, co-edit, and reuse across projects without losing authorship—including **hybrid AI/organic authoring** where persistent AI character agents, human `@Persona` contributors, and verified cited source snapshots converge inside shared works.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

1. **Format-Native Authoring**: Support the top five publication formats (**Novels**, **Articles & Creative Nonfiction**, **Short Stories & Flash Fiction**, **Screenplays & Scripts**, **Poetry**), distinguishing each format's **planning/authoring structure** from its **published output structure**.
2. **Modular Story Architecture**: Treat **Characters** (optionally backed by persistent AI character agent memory per [016-character-agents](016-character-agents.md)), **Plots**, **Timelines / Threads**, **Themes**, and writer-bound **Cited Source Snapshots** ([015-source-snapshots](015-source-snapshots.md)) as first-class, individually shareable entities owned by a `did:peer`.
3. **Permissioned Forking & Consensus Graduation**: Any author with explicit permission from the owning `did:peer` can **fork** a shared character, plot, timeline/thread, or theme into their own project under a new `owner_did` preserving origin provenance, while collaborative groups can graduate verified drafts through the Research-to-Consensus workflow ([017-consensus-publishing](017-consensus-publishing.md)).

### Consequences

* Good, because the decision provides an unambiguous architectural contract for implementation and review.
* Bad, because changes to this boundary require updating dependent specifications and verification checks.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.

## More Information

### Sub-ADRs

- [001-formats](003-content/001-formats.md) — Top 5 publication formats & planning vs. published structures
- [002-forking](003-content/002-forking.md) — Story architecture parts (characters, plots, timelines, themes) & permissioned forking
