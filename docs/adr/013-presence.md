---
status: accepted
date: 2026-11-30
decision-makers: ExoNovel Architecture
related:
  - 002-data/004-db-prefs.md
  - 005-docs-ui/002-gate.md
  - 008-notify.md
  - 009-live-ui.md
  - 012-scratchpad.md
status-note: "implemented in `crates/app/src/{lib,profile,preferences,scratchpad}.rs`, `crates/server/src/{db,main}.rs`, and `style/main.css`"
---

# 013. User Presence Statuses & Profile Pictures Beside Names

## Context and Problem Statement

As ExoNovel expanded across Scratchpad collaborators, Referrals, Groups, Admin Allowlist tables, Registered Accounts, Personas, and remembered Device Accounts, repetitive `"Active"` labels began appearing beside user names while other user lists lacked circular avatars—creating visual noise and conflating Persona selection with personal availability. Users need consistent visual identity anchors beside every name alongside an expressive, user-controlled Presence status (`Active`, `Working`, `Away`, or custom statuses) governed cleanly from Preferences, plus compact DID presentation with one-click copy in Profile referrer attribution and Preferences account tables.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

1. **Avatar-Beside-Every-Name Rule (`.exo-avatar-inline`) & Compact DID Attribution**:
   - User names must never render bare without their avatar across the application.
   - Every shared list, table, banner, and menu displaying a user or Persona—including Profile `referred_by` referrer banner, Joined Referrals, Groups & Invites, Works, Scratchpad participants and invite dropdown, Preferences Admin Allowlist, Preferences Registered Accounts, Persona switcher items, and remembered Device Accounts—renders a `20px × 20px` circular `.exo-avatar-inline` thumbnail paired cleanly with the display name.
   - Profile's `referred_by` banner pairs the inviter's avatar and display name with a short `did:peer` preview (`({short_did})`), full `did:peer` `title` tooltips on hover, and an inline `<CopyIcon />` button before `as {email}`.
   - Larger hero avatars (`.exo-avatar`, `.exo-avatar-sm`) stay reserved strictly for the signed-in user's own Profile card and navbar identity trigger.
2. **Profile-Only Opt-In Presence Badge & Removal of Inline `"Active"` Noise**:
   - Never display `"Active"` status badges next to anyone's name in lists, collaboration bars, or tables; active Personas in the Persona switcher use **`"Current"`** (`persona-current-badge`) rather than `"Active"`, and **Preferences -> Registered Accounts & Roles** omits redundant `(Active)` suffixes in the Role cell when `account_status == "active"`, truncating long `did:peer` identifiers on a single line (`.exo-did-trunc`) with full-ID `title` tooltips.
   - Remembered device-account rows in the navbar **Avatar** menu stay mounted across switches under `<For each=device_accounts key=|a| a.slot_id.clone()>` with per-row reactive `✓` checkmark (`is_current`) and derived label state (`[001-005](001-auth/005-device-switch.md)`), preventing button unmounts mid-click and reflecting account switches cleanly everywhere without reloads.
   - Personal availability (**Presence Status**) appears **once and only once**—beside the signed-in user's Profile hero heading—and only when `user_profiles.show_presence_status` is enabled (`TRUE`).
3. **Preferences-Driven Custom Status List, Quick Avatar-Menu Switcher & `@Persona` Separation**:
   - Users manage their Presence visibility (`show_presence_status`), selected status (`presence_status`), and reusable custom status list (`presence_statuses[]`, defaulting to `["Active", "Working", "Away"]`) in **Preferences -> Account** (`user_profiles` in Neon PostgreSQL, portable to `willow25` with zero `localStorage`).
   - The navbar **Avatar** dropdown retains the reactive **Current Status** `<ExoSelect>` bound to `presence_statuses` (keeping the dropdown open during adjustment and syncing silently without triggering distracting background arrival pulses per [009-live-ui](009-live-ui.md)), while **Persona switching and Persona management** move to the dedicated **`@<active persona display name>`** dropdown positioned immediately to the right of ExoNovel branding ([001-005](001-auth/005-device-switch.md)).
   - Live in-document collaborator cursor presence inside shared Scratchpad canvases (`LoroText::get_cursor` + `EphemeralStore` via `PresenceClientHandle` bound to parent/room `OwnerScope`, `DebounceTimer`, and `AbortController` teardown) is specified separately in [012-scratchpad](012-scratchpad.md) and never blurs into Profile availability status.

### Consequences

- Every user name across ExoNovel carries immediate visual recognition via `.exo-avatar-inline` without cluttering lists or tables with redundant `"Active"` pills.
- Writers retain complete control over whether their availability status is shown and which custom statuses appear in their quick menu, with personal status clearly separated from `@<Persona>` attribution and in-document editing cursors.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
