---
status: accepted
date: 2026-12-09
decision-makers: ExoNovel Architecture
parent: ../005-docs-ui.md
status-note: "in implementation"
---

# 005-002. Private Docs Auth Gate & Admin Preferences

## Context and Problem Statement

Architectural specification for **005-002. Private Docs Auth Gate & Admin Preferences**.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

1. **Public Unauthenticated Landing Page, Sign-In Route & Auth Gate (Neon Better Auth)**:
   - Docs are strictly private and belong exclusively to the independent **ExoNovel** app (`https://exonovel.exosystems.net`), never `exosystems.net`; docs endpoints reject unauthenticated or unauthorized requests with `401`/`403`.
   - Unauthenticated visitors and crawlers arriving at `/` immediately receive a server-side-rendered public **ExoNovel** homepage (never behind a login wall or session-loading blocker) explaining the platform's creative writing purpose, five authoring formats, Google Sign-In / optional Drive usage, and explicit Google APIs Terms of Service & anti-AI-NCII compliance, with direct links to `/privacy`, `/terms`, and `/signin`.
   - Clicking **Sign in** (or visiting `/signin` or an `?invite=` URL) opens the Sign-In view supporting Neon Better Auth with branded **Google** and **GitHub** buttons plus Email/Password sign-in/sign-up.
   - Non-allowlisted signed-in users land cleanly on a standard **ExoNovel** Workspace Home card without exposing private documentation controls or unsolicited greeting banners.
   - As soon as an enabled entry in `docs_access_allowlist` (`reader`, `moderator`, or `admin` tier) signs in, **Docs Reader** is visible in ExoNovel's navbar; documentation membership does not grant system administration privileges.
2. **Navbar User Avatar Menu, Profile Hub & Preferences Split**:
   - On desktop, signed-in users see a navbar user chip showing their circular avatar thumbnail and active persona display name; on mobile viewports (`<= 768px`), primary links move inside the top-right **Avatar** menu (no hamburger menu toggle) and navbar dropdown panels open as viewport-wide scrollable sheets (`position: fixed`) above a dismiss backdrop.
   - Dropping down the Avatar menu lets users open their **Profile** page (viewing/editing Account Email via `PUT /api/account/email`, Referrer `referred_by` attribution, Personas, collaboration Groups, group Managers, Invites, and Referrals), switch their active **Current Status** (`013-presence`), switch among their Personas (showing every persona with `.exo-avatar-inline` and marking the active persona `"Current"`—never `"Active"`—plus a `"Personas"` button navigating to **Profile -> Personas**), switch between remembered accounts on the same device ([001-005](../../001-auth/005-device-switch.md)), open **Preferences**, open English-only **Docs & ADRs** (if allowlisted), or Sign out.
   - **Preferences** handles personal account preferences, **Presence Statuses** (`013-presence`), **Connected External Apps** (inspecting SSO login providers vs. optional app permissions like Google Drive, connecting apps, and revoking access cleanly), appearance theme (`system`/`light`/`dark`), and 2 MB avatar uploads (processed server-side into `thumb` 64×64, `medium` 256×256, and `large` <= 1024px WebP/JPEG variants). Page-width toggles are intentionally omitted.
   - On sign-in, the backend captures maximum available metadata from `neon_auth."user"`, `neon_auth.account`, verified JWT claims, and HTTP headers into `user_profiles`, plus profile-backed return navigation (`last_active_tab`, `last_doc_path`), and automatically claims any pending `?invite=` referral/group invitation.
3. **System Admin Allowlist, Docs Allowlist & Multi-Level Account Roles (English-Only Internal UI)**:
   - Verified **ExoNovel Administrators** (`user.is_admin`) see the site-admin panels inside **Preferences -> Admins, Docs & Accounts**: **System Administrator Allowlist** (`system_admin_allowlist`, with last-admin lockout protection), **Documentation Access Allowlist** (`docs_access_allowlist` with multi-level docs tiers: `reader`, `moderator`, `pending`, `suspended`, `admin`), and **Registered Accounts & Roles** (account authorization tier `user` < `moderator` < `admin` and `active`/`restricted`/`suspended` status).
   - Both admin navigation entries and management panels (tables, dropdowns, badges, status messages) are locked strictly to English (`lang="en" dir="ltr"`) without `i18n.tr` lookups per `AGENTS.md` Rule 18.
   - Both admin tables pair every user name with `.exo-avatar-inline` (`20px × 20px` circular, `013-presence`) and identify users primarily by `did:peer` (with toolbar copy icon + hover reveal + bottom toast confirmation), while Registered Accounts supports email-click accordion inspection/editing and click-to-populate `did:peer` selection.
4. **Connected Apps Lifecycle in Preferences (`001-auth` Section 7)**:
   - Every signed-in user sees their **Connected Apps** section in **Preferences** displaying linked SSO identities (`listAccounts()`), active external app grants (starting with **Google Drive**), a **Connect** button (pre-selecting matching Google SSO accounts via `login_hint`), and a confirmed **Disconnect & Revoke** action that revokes the provider grant without terminating their primary ExoNovel login.
5. **ExoNovel Administrator Definition & Privileges (`is_admin`)**:
   - System administration (`user.is_admin`) is strictly decoupled from documentation visibility (`docs_access_allowlist` / `user.authorized`). An **ExoNovel Administrator** requires an account status that is neither `suspended` nor `restricted`, combined with either:
     1. An enabled row matching `did:peer` or lowercase verified account email in the dedicated `system_admin_allowlist` table (`enabled = TRUE`), OR
     2. When no overriding `system_admin_allowlist` record exists for that identity, `user_identities.account_role = 'admin'` with `account_status = 'active'`.
   - No static email (`ADMIN_EMAIL` / `exonomyapp@gmail.com`) retains hardcoded permanent bypass privileges; `ADMIN_EMAIL` acts solely as an empty-table initial bootstrap seed when both `system_admin_allowlist` and `user_identities` hold zero active administrators.
   - Server validation prevents disabling, demoting, suspending, or deleting the final remaining active administrator while enabling promotion of replacement emails and clean removal of prior accounts.
   - An active **ExoNovel Administrator** session authorizes **System Administrator Allowlist** & **Documentation Access Allowlist** management, **Registered Accounts** role moderation, and runtime **Tooling Upgrades** within **ExoNovel**. Cross-app provider pool governance, sibling workspace onboarding, and RFC 8628 device authorization belong strictly to **ExoFactory** (`https://exofactory.exosystems.net`) and **ExoBackup** (`exosystems_pool`), not **ExoNovel**.

### Consequences

* Good, because the decision provides an unambiguous architectural contract for implementation and review.
* Bad, because changes to this boundary require updating dependent specifications and verification checks.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
