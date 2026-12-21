---
status: accepted
date: 2026-11-28
decision-makers: ExoNovel Architecture
parent: ../002-data.md
status-note: "PostgreSQL `user_profiles` + modular collapsible split nav + Sync Console `sync_console.settings`"
---

# 002-004. Database-First Preferences (Eliminating Redundant Browser Storage)

## Context and Problem Statement

ExoNovel authenticates users via Managed Better Auth and stores preferences in **PostgreSQL (`user_profiles`)** (`appearance_mode`, `preferred_format`, `locale`, `timezone`, `active_persona_did`, `last_active_tab`, `last_doc_path`, and notification flags). Writing UI state to browser `localStorage` causes cross-device drift and hides layout adjustments inside browser-local silos.

> **Design requirements**:
> 1. Store all durable user preferences exclusively in **PostgreSQL (`user_profiles`)** rather than duplicating state in browser `localStorage`.
> 2. Persist each shared split-navigation view's independent rail width (`profile_nav_width` for Profile, `preferences_nav_width` for Preferences) and invisible UI settings in PostgreSQL without adding extra form controls beyond the resize separator.
> 3. Provide a zero-width left-rail collapse toggle icon persisted as an invisible preference across **Dear World**, **Profile**, and **Preferences**, cap desktop left-rail width at half the page width (`50%`), and isolate Sync Console settings in dedicated PostgreSQL tables (`sync_console.settings`) without `localStorage`.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

**Persistent user preferences, split-sidebar geometry, and Sync Console workspace UI settings reside in Neon PostgreSQL rather than browser `localStorage` or container-local preference files.**

### 1. Single Source of Truth: PostgreSQL (`user_profiles`)
- Store **all durable user preferences and invisible UI state** exclusively in **PostgreSQL** (`user_profiles`), loaded in the initial `/api/me` session payload and updated via `PUT /api/profile`:
  - `appearance_mode` (`system`, `light`, `dark`)
  - `locale`, `preferred_ui_locales`, `default_input_locale`, `preferred_input_locales`
  - `preferred_format`, `timezone`, `active_persona_did`
  - `last_active_tab`, `last_doc_path`
  - **Invisible UI preferences** (`docs_nav_width`, `docs_nav_collapsed`, `profile_nav_width`, `profile_nav_collapsed`, `preferences_nav_width`, `preferences_nav_collapsed`, `guides_nav_width`, `guides_nav_collapsed`, `scratchpad_collabs_collapsed`, and matching width/collapse columns for any future split-navigation page). Because **Docs & ADRs**, **Dear World**, **Profile**, and **Preferences** present distinct navigation sets, each page persists its own width and collapsed boolean independently rather than sharing a single column.
  - **Presence status preferences** (`presence_status`, `show_presence_status`, `presence_statuses[]`, see [013-presence](../../013-presence.md))
  - Notification flags (`notify_prefs_json`)
- Server-side rendering (`shell()` in `crates/server/src/main.rs`) injects `<html lang="..." dir="..." data-appearance="...">` directly without reading `localStorage`.

### 2. Modular Collapsible & Half-Page-Bounded Split Navigation Architecture (Required)
- **Single Modular Split Component (`crates/app/src/ui.rs`)**:
  - **One shared modular split shell** (`ExoSplitPage`, `ExoSplitAsideShell`, `ExoSplitContentShell`, and `use_split_resize`) powers **Profile**, **Preferences**, **Dear World**, **Docs & ADRs** (`ltr_only=true`), and all upcoming split-navigation pages.
- **Collapse-to-Zero Toggle Icon**:
  - All shared split pages (**Docs & ADRs**, **Dear World**, **Profile**, **Preferences**, and future split pages) **MUST** render a clean collapse/expand icon toggle controlling the left navigation bar.
  - Collapsing sets the left navigation rail width to `0` (`collapsed = true`), letting the content pane reclaim the full layout width while keeping an accessible expand icon visible to restore the rail to its saved width.
  - This toggle operates purely as an **invisible preference** synced automatically to `user_profiles` on pointer/click interaction with zero form inputs in **Preferences**.
- **Half-Page (`50%`) Maximum Width & Viewport Scope**:
  - Desktop/wide split viewports (`> 900px`) replace the fixed `420px` ceiling with a dynamic maximum equal to **half (`50%`) of the active `.exo-gh-layout` page container width** (while retaining a readable minimum expanded width when uncollapsed).
  - Compact/mobile stacked layouts (`<= 900px`) remain explicitly scoped via responsive media rules and never confuse vertical mobile navigation stacking with desktop split-rail collapsing.

### 3. Sync Console Isolated Persistence (`sync_console.settings`)
- **Zero Container-Local Prefs or `localStorage`**: Sync Console workspace settings (`statusPanelExpanded`, `theme`, `collapsedPanels`, `openHelpPanels`, active tabs, and split-pane sizes) persist in the active PostgreSQL pool database (`002-010`) inside a dedicated isolated schema/table space (`sync_console.settings`) rather than `.local/ui-prefs.json` or browser `localStorage`.
- When switching to a new AI Studio container session on `exonomyapp/exonovel`, Sync Console reads and writes `sync_console.settings` via `/api/workspace/ui-prefs` so collapse state, theme, and every visible or invisible preference survive device and session switches identically.

### 4. Strict Pre-Authentication Exceptions
Do **not** store durable preferences in `localStorage`. The only client state permitted before an account session exists is:
1. **Pending Invite Referral Code (`sessionStorage`)**: Temporary handshake value (`exo_pending_invite`) held only across the OAuth redirect from Sign-In back to ExoNovel, then immediately claimed to PostgreSQL (`POST /api/invites/claim`) and deleted.
2. **Pre-Auth Sign-In Language / Theme Choice & Guest Dear World Toggle (Session-Free Memory)**: While unauthenticated, theme, language, and **Dear World** sidebar collapse/resize operate in memory and sync to `user_profiles` once signed in.
3. **Offline Mobile/Desktop Local Store (`willow25`)**: When native mobile/desktop clients gain offline editing (`002-iroh`), durable preferences and invisible UI preferences replicate as **Willow Protocol** entries under `/personas/...` and `/profile`, replacing browser `localStorage` across all platforms.

### Consequences

- **Zero cross-device or cross-session divergence**: Switching language, theme, persona, notification preferences, split-rail widths, collapse state, or Sync Console workspace preferences persists seamlessly across devices and fresh AI Studio containers.
- **Modular extensibility**: Upcoming split-navigation pages inherit collapse-to-zero, half-page max width clamping, WAI-ARIA keyboard resizing, and invisible DB persistence automatically from one shared module.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
