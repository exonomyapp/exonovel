# 013. User Presence Statuses & Profile Pictures Beside Names

Date: 2026-11-30
Status: Proposed (implemented in `crates/app/src/{lib,profile,preferences,scratchpad}.rs`, `crates/server/src/{db,main}.rs`, and `style/main.css`; awaiting formal ADR sign-off)
Related: [002-004](002-data/004-db-prefs.md), [005-002](005-docs-ui/002-gate.md), [008-notify](008-notify.md), [012-scratchpad](012-scratchpad.md)

## Context

As ExoNovel expanded across Scratchpad collaborators, Referrals, Groups, Admin Allowlist tables, Registered Accounts, Personas, and remembered Device Accounts, repetitive `"Active"` labels began appearing beside user names while other user lists lacked circular avatars—creating visual noise and conflating Persona selection with personal availability. Users need consistent visual identity anchors beside every name alongside an expressive, user-controlled Presence status (`Active`, `Working`, `Away`, or custom statuses) governed cleanly from Preferences.

## Decision

1. **Avatar-Beside-Every-Name Rule (`.exo-avatar-inline`)**:
   - User names must never render bare without their avatar across the application.
   - Every shared list, table, banner, and menu displaying a user or Persona—including Profile `referred_by` referrer banner, Joined Referrals, Groups & Invites, Works, Scratchpad participants and invite dropdown, Preferences Admin Allowlist, Preferences Registered Accounts, Persona switcher items, and remembered Device Accounts—renders a `20px × 20px` circular `.exo-avatar-inline` thumbnail paired cleanly with the display name.
   - Larger hero avatars (`.exo-avatar`, `.exo-avatar-sm`) stay reserved strictly for the signed-in user's own Profile card and navbar identity trigger.
2. **Profile-Only Opt-In Presence Badge & Removal of Inline `"Active"` Noise**:
   - Never display `"Active"` status badges next to anyone's name in lists, collaboration bars, or tables; active Personas in the Persona switcher use **`"Current"`** (`persona-current-badge`) rather than `"Active"`.
   - Personal availability (**Presence Status**) appears **once and only once**—beside the signed-in user's Profile hero heading—and only when `user_profiles.show_presence_status` is enabled (`TRUE`).
3. **Preferences-Driven Custom Status List & Quick User-Menu Switcher**:
   - Users manage their Presence visibility (`show_presence_status`), selected status (`presence_status`), and reusable custom status list (`presence_statuses[]`, defaulting to `["Active", "Working", "Away"]`) in **Preferences -> Account** (`user_profiles` in Neon PostgreSQL, portable to `willow25` with zero `localStorage`).
   - The navbar **Avatar** dropdown includes a reactive **Current Status** `<ExoSelect>` bound directly to the user's configured `presence_statuses` list so switching between `"Active"`, `"Working"`, `"Away"`, or custom statuses updates immediately via `PUT /api/profile` and live SSE.

## Consequences

- Every user name across ExoNovel carries immediate visual recognition via `.exo-avatar-inline` without cluttering lists or tables with redundant `"Active"` pills.
- Writers retain complete control over whether their availability status is shown and which custom statuses appear in their quick menu.
