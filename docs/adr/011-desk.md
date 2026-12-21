---
status: proposed
date: 2026-11-28
decision-makers: ExoNovel Architecture
related:
  - 003-content.md
  - 003-content/001-formats.md
  - 003-content/002-forking.md
  - 007-i18n.md
  - 010-dear-world.md
  - 012-scratchpad.md
  - 015-source-snapshots.md
  - 016-character-agents.md
  - 017-consensus-publishing.md
status-note: "`crates/app/src/lib.rs :: WorkspaceHomeView`"
---

# 011. Writer's Desk Workspace Architecture

## Context and Problem Statement

When signed in, ExoNovel presents **`Desk`** (`ActiveTab::Workspace`) as the writer's primary landing workspace rather than a generic `"Home"` screen:
1. Top-level destinations (`Profile`, `Preferences`, `Docs & ADRs`, `Dear World`) reside in the navbar and user chip menu rather than redundant Desk shortcut buttons.
2. Administrative account metadata (`ExoNovel Admin · Plan: free`, full name/pen-name headers) stays omitted from the Desk header.
3. Workspace modules unify into **one Writer's Desk**, showing only a truncated `did:peer` chip and copy action in the top-right corner.
4. Interface prose addresses **High School and University writers** directly in clear, non-technical language centered on storytelling.
5. Modular Desk blocks integrate project starters, reusable story components, and a collaborative scratchpad prior to full manuscript editing.

Research on collaborative fiction workspaces (Scrivener's Binder/Corkboard/Scratchpad paired with real-time CRDT co-authoring) identifies three primary tasks on a writer's home surface: starting a structured draft quickly, accessing modular story pieces (characters, plots, timelines, themes), and capturing unformed ideas in a low-friction scratchpad before assigning them to a project.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

![Writer's Desk and Modular Story Architecture](/diagrams/writers-desk-publishing.svg)

`WorkspaceHomeView` (`crates/app/src/lib.rs`, styled via `.exo-desk-*` in `style/main.css`) renders the Writer's Desk layout:

### 1. Desk Header, Identity Chip, Inline User Lists & Mobile Navbar Contrast (`crates/app/src/lib.rs`, `style/main.css`)
- **Layout**: Left column shows the `Desk` heading and a plain-language introduction written for High School and University writers (`grid-column: 1 / -1` on narrow viewports so prose spans full width). Top-right shows the truncated `did:peer` preview (`short_did_preview`) with a one-click copy icon and full `did:peer` hover tooltip.
- **Mobile-Only Light Navbar Contrast**: Strictly inside `@media (max-width: 768px)`, `.navbar-solid` adopts pure `#ffffff` background and crisp `#cbd5e1` border in light appearance (preserving `#0b0d10` in dark appearance and leaving desktop navbar tokens untouched) so the black `ExoNovel` wordmark maintains crisp legibility on mobile screens.
- **Inline Circular User Avatars & Icon-Only Membership Semantics**: Shared user rows across Desk, Scratchpad, Profile Works, and Groups & Invites size peer avatars to display-name line height (`.exo-avatar-inline`: `20px × 20px` circular, leaving the current user's own hero/chip/persona avatars larger) and distinguish roles using compact SVG icons (`<CertificateOwnerIcon />` for owners/managers, `<EnvelopeClosedIcon />` for pending invites, zero redundant `"active"` pills).
- **Data Source**: Reads the active persona's `did:peer` from `/api/me`.

### 2. Format Starter Shelf ("Start a New Project", `crates/app/src/lib.rs`)
- **Formats**: Five selectable format tiles matching [003-001](003-content/001-formats.md):
  - **Novels**
  - **Articles & Nonfiction**
  - **Short Stories**
  - **Screenplays & Scripts**
  - **Poetry**
- **Behavior**: Selecting a tile displays the starter folder and section outline for that publication format (e.g., *Story Outline · Character Cards · Chapter 1 Draft · World Timeline* for Novels). Planned PostgreSQL integration seeds a persistent project container and `loro` CRDT document from the chosen format template.

### 3. Story Building Blocks Directory (`crates/app/src/lib.rs`)
- **Modules**: Four 2×2 cards corresponding to the shareable, permissioned-forkable entities defined in [003-002](003-content/002-forking.md):
  - **Characters** (heroes, rivals, sidekicks, biographies, shared cast across friends' stories)
  - **Plots** (turning points, chapter beats, scene order)
  - **Timelines** (chronological events across multi-part stories or group projects)
  - **Themes** (core questions, motifs, and mood shared across co-writers)
- **Behavior**: Introduces the four building-block categories and serves as the entry surface for live entity counters, personal/shared component libraries, and incoming fork or remix invitations.

### 4. Collaborative Loro Scratchpad ([012-scratchpad](012-scratchpad.md))
- **Behavior**: Embeds the **Loro CRDT (`1.18.0`)** collaborative Scratchpad directly on the Desk, featuring an external `Scratchpad` eyebrow above the paper sheet, bottom-left Writing Input switcher (flag-only in portrait) paired with a live sync LED, collapsible bottom `Collaborators` panel housing participant status (`CertificateOwnerIcon` / `EnvelopeClosedIcon` / per-user sync LED) and viewport-bounded `Invite...` dropdown with stacked `Readers`/`Collaborators` checkboxes, and owner-only **Create Work** graduation.

### Consequences

* Good, because the decision provides an unambiguous architectural contract for implementation and review.
* Bad, because changes to this boundary require updating dependent specifications and verification checks.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
