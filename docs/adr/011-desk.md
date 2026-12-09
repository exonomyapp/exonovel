# 011. Writer's Desk Workspace Proposal (Demo Placeholders & Planned Modules)

Date: 2026-11-28
Status: Proposed (interactive demo scaffold in `crates/app/src/lib.rs` :: `WorkspaceHomeView`; awaiting owner review & interview)
Related: [003-content](003-content.md), [003-001](003-content/001-formats.md), [003-002](003-content/002-forking.md), [007-i18n](007-i18n.md), [010-dear-world](010-dear-world.md), [012-scratchpad](012-scratchpad.md), [015-source-snapshots](015-source-snapshots.md), [016-character-agents](016-character-agents.md), [017-consensus-publishing](017-consensus-publishing.md)

## Context

When signed in, ExoNovel replaces the generic `"Home"` label with **`Desk`** (`ActiveTab::Workspace`). Per owner direction:
1. Remove the old four shortcut buttons (`Manage Profile`, `Manage Preferences`, `Open Docs & ADRs`, `Open Dear World`) because those destinations already live in the navbar and user chip menu.
2. Remove the administrative top metadata rows (`ExoNovel Admin · Plan: free`, full name/pen-name line) from the Desk header.
3. Merge the former top welcome card and secondary workspace panels into **one unified Writer's Desk**, displaying only a truncated `did:peer` chip + copy button in the top-right corner.
4. Speak warmly and non-technically to **High School and University writers** about the stories and writing work being done rather than platform internals or sync tiers.
5. Present concrete **workspace placeholders** previewing planned ExoNovel features so the owner can review and shape the Desk before database tables and editors are built.

Research on collaborative fiction workspaces (Scrivener's Binder/Corkboard/Scratchpad paired with real-time CRDT co-authoring) highlights three core needs on a writer's home surface: starting a structured draft quickly, accessing modular story pieces (characters, plots, timelines, themes), and capturing unformed ideas in a low-friction scratchpad before deciding where they belong.

## Proposed Architecture & Current Demo Implementation

![Writer's Desk to Reusable Story Blocks and Published Works](/diagrams/writers-desk-publishing.svg)

The current demo scaffold is implemented in `WorkspaceHomeView` (`crates/app/src/lib.rs`, lines 1125–1322) and styled via `.exo-desk-*` (`style/main.css`, lines 1286–1376). Today it runs purely in client memory (no PostgreSQL project/note tables yet) so the owner can see and test the proposed layout:

### 1. Desk Header, Identity Chip, Inline User Lists & Mobile Navbar Contrast (`crates/app/src/lib.rs`, `style/main.css`)
- **Layout**: Left column shows the `Desk` heading and a plain-language introduction written for High School and University writers (`grid-column: 1 / -1` on narrow viewports so prose spans full width). Top-right shows the truncated `did:peer` preview (`short_did_preview`) with a one-click copy icon and full `did:peer` hover tooltip.
- **Mobile-Only Light Navbar Contrast**: Strictly inside `@media (max-width: 768px)`, `.navbar-solid` adopts pure `#ffffff` background and crisp `#cbd5e1` border in light appearance (preserving `#0b0d10` in dark appearance and leaving desktop navbar tokens untouched) so the black `ExoNovel` wordmark maintains crisp legibility on mobile screens.
- **Inline Circular User Avatars & Icon-Only Membership Semantics**: Shared user rows across Desk, Scratchpad, Profile Works, and Groups & Invites size peer avatars to display-name line height (`.exo-avatar-inline`: `20px × 20px` circular, leaving the current user's own hero/chip/persona avatars larger) and distinguish roles using compact SVG icons (`<CertificateOwnerIcon />` for owners/managers, `<EnvelopeClosedIcon />` for pending invites, zero redundant `"active"` pills).
- **Status**: Functional (reads the active persona's `did:peer` from `/api/me`).

### 2. Placeholder Block A — Format Starter Shelf ("Start a New Project", `lib.rs` lines 1196–1231)
- **What it is**: Five selectable format tiles matching [003-001](003-content/001-formats.md):
  - **Novels**
  - **Articles & Nonfiction**
  - **Short Stories**
  - **Screenplays & Scripts**
  - **Poetry**
- **What the demo does today**: Clicking any tile highlights it and updates a preview bar underneath showing the starter folders/sections that format will open with (e.g., *Story Outline · Character Cards · Chapter 1 Draft · World Timeline* for Novels).
- **Planned backend wiring**: Selecting a format and clicking a future **Create Project** action creates a project container in PostgreSQL seeded with that format's planning structure and `loro` CRDT document.

### 3. Placeholder Block B — Story Building Blocks Shelf ("Your Shelf of Story Pieces", `lib.rs` lines 1233–1254)
- **What it is**: Four cards corresponding directly to the modular, reusable, permissioned-forkable entities defined in [003-002](003-content/002-forking.md):
  - **Characters** (heroes, rivals, sidekicks, biographies, shared cast across friends' stories)
  - **Plots** (turning points, chapter beats, scene order)
  - **Timelines** (chronological events across multi-part stories or group projects)
  - **Themes** (core questions, motifs, and mood shared across co-writers)
- **What the demo does today**: Static 2x2 descriptive cards introducing the four building-block categories.
- **Planned backend wiring**: Live counters and direct launchers into each writer's personal and shared entity libraries (plus incoming fork/remix invitations).

### 4. Live Collaborative Loro Scratchpad (Accepted Architecture in [012-scratchpad](012-scratchpad.md))
- **Status Update**: Replaced the former in-memory form placeholder with the calm, student-centered **Loro CRDT (`1.18.0`)** collaborative Scratchpad specified in [012-scratchpad](012-scratchpad.md), featuring the external `Scratchpad` eyebrow above the paper sheet, bottom-left Writing Input switcher (flag-only in portrait) paired with a live sync LED, collapsible bottom `Collaborators` panel housing participant status (`CertificateOwnerIcon` / `EnvelopeClosedIcon` / per-user sync LED) and the viewport-bounded `Collaborators` invite dropdown with stacked `Readers`/`Collaborators` checkboxes, and owner-only **Create Work** graduation.


## Open Interview Questions for Owner Approval

Before turning these placeholders into PostgreSQL tables and active workflows, the owner must confirm:
1. **Keep, Trim, or Reorder Blocks**: Do all three sections (*5-Format Starter Shelf*, *4 Story Building Blocks*, *Quick Idea Scratchpad*) match your vision for the Desk, or should any block be removed, renamed, or replaced (for example, adding a *Recent Stories & Co-Writer Invites* list above the starters)?
2. **Format Starter Behavior**: When a writer clicks one of the 5 formats, should it immediately open a "New Project" title prompt, or should the Desk keep a compact list of existing drafts first and tuck "New Project" behind a button?
3. **Scratchpad Persistence**: Should **Pin Idea on Desk** save a list of sticky notes in PostgreSQL (`desk_notes`) across devices, or should the Desk instead open directly into a real mini-editor / recent draft?
4. **Building Blocks Visibility on Desk**: Should **Characters, Plots, Timelines, Themes** live as top-level cards on the Desk, or inside each individual story project's Binder?
