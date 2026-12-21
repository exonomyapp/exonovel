---
status: accepted
date: 2026-11-21
decision-makers: ExoNovel Architecture
status-note: "Brevo active now; GitHub-style Profile vs. Preferences split & Android FCM+UnifiedPush confirmed"
---

# 008. Cross-Platform Notification System (5 Target Platforms, Web & Active Brevo Email)

## Context and Problem Statement

ExoNovel runs on **Web** plus **5 native platforms: Linux, macOS, Windows, Android, and iOS**. Users need timely alerts for social collaboration, **author commercial/paywall revenue events**, security/billing events, and **Maturity Process** updates (when watched libraries announce or release new versions or unblock `on-hold` ADRs). Preferences live in **Neon PostgreSQL** (and relocate identically with `willow25`, zero `localStorage`), and all UI controls follow a clean **GitHub-style Profile vs. Preferences split**.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

### 1. Multi-Platform Delivery Architecture
Notifications are generated once as structured events in Neon PostgreSQL / local Willow stores (`notifications` + `notification_devices` + `notification_preferences`) and routed concurrently across all active channels:

- **In-App Live Feed (All 6 Environments)**:
  - Delivered immediately via **Axum Server-Sent Events (SSE)** (plus unread badge & notification drawer synced to `notifications`), or direct local `iroh` events in Local-Only mode.
- **Web Browsers (`Web Push API`)**:
  - Server signs VAPID requests using Rust **`web-push` (`0.11.0`)** targeting registered Service Worker endpoints (`notification_devices.platform = 'web_push'`).
- **Desktop Native (`Linux`, `macOS`, `Windows` via Tauri v2)**:
  - **Foreground / active**: Native OS system notifications via **`tauri-plugin-notification` (`2.7.0`)**.
  - **Background / closed-app**:
    - **Linux**: **UnifiedPush** HTTP distributor + D-Bus `org.freedesktop.Notifications` bridge (distro-agnostic, Google-free).
    - **macOS**: **APNs** via Rust **`a2`** crate + `UserNotifications`.
    - **Windows**: **WNS** / WinRT Toast notifications.
- **Mobile Native (`Android`, `iOS` via Tauri v2)**:
  - Device token registration via **`tauri-plugin-push-notifications` (`0.1.0`)** or **`tauri-plugin-remote-push` (`1.0.10`)**.
  - **Android (FCM + UnifiedPush, F-Droid First)**:
    - **Why keep FCM alongside UnifiedPush**: Dropping FCM entirely would force mainstream Play Store / Samsung / Xiaomi Android users to manually install and maintain a third-party UnifiedPush distributor app (e.g., *ntfy*, *NextPush*) and fight aggressive OEM battery managers—or fall back to battery-draining background polling. Therefore, ExoNovel uses **Firebase Cloud Messaging HTTP v1** (`fcm_v1` `0.3.0` / `fcm-service` `0.2.3`) as the zero-friction default on Play Services devices **AND** first-class **UnifiedPush** for de-Googled / GrapheneOS / F-Droid builds. For **F-Droid** first-wave live testing, ExoNovel ships a pure **`foss` build flavor** stripping all proprietary Firebase/Google Play Services dependencies (reproducible builds, UnifiedPush-only) before adding the `play` flavor for Google Play.
  - **iOS**: **APNs** via Rust **`a2` (`0.3.x`)** HTTP/2 client using `.p8` Token-Based Authentication.
- **Transactional Email (`Brevo` — Active Now on `exosystems.net`)**:
  - Calls **Brevo Transactional Email API v3** (`POST https://api.brevo.com/v3/smtp/email`) using `BREVO_API_KEY` (subdomain sending path `exonovel.exosystems.net` dropped in favor of verified root `exosystems.net` DNS with SPF, DKIM `brevo1`/`brevo2`, DMARC enforcement `p=quarantine`/`p=reject`, branded custom tracking domain `exomail.exosystems.net`, Google Postmaster Tools v2 spam-rate `< 0.3%` monitoring, and optional BIMI `default._bimi.exosystems.net` SVG Tiny PS + VMC/CMC readiness).
  - **Branded HTML + Plain-Text Transactional Templates (`build_branded_email`)**: Every notification email sends a responsive table-centered ExoNovel-branded HTML payload (`htmlContent`, embedding `https://exonovel.exosystems.net/exonovel-logo.png`, category eyebrow, HTML-escaped title/body, left-bordered quote block for invite notes, primary `#1f6feb` CTA button pointing at deep links such as `/?accept_scratchpad=<id>`, and footer shortcut to `/?tab=preferences&section=notification-channels`) alongside an auto-generated `textContent` fallback.
  - Three functional non-secret sender identities (hardcoded as defaults in `crates/server/src/notify.rs` `BrevoSenderRole::resolve`, auto-seeded into the production server environment on every deploy by `.github/workflows/deploy.yml`, and left commented in `.env.example` as optional overrides only — never required in deployment secrets):
    - **Notifications (`BREVO_SENDER_NOTES_EMAIL` / `BREVO_SENDER_NOTES_NAME`)**: **`notes@exosystems.net`** (`"Notes from ExoNovel"`) — notification-domain alerts, digests, and maturity notices.
    - **General / Non-Notification (`BREVO_SENDER_NOREPLY_EMAIL` / `BREVO_SENDER_NOREPLY_NAME`)**: **`noreply@exosystems.net`** (`"Exosystems"`) — general automated/auth emails outside the notification domain.
    - **User Support (`BREVO_SENDER_SUPPORT_EMAIL` / `BREVO_SENDER_SUPPORT_NAME`)**: **`support@exosystems.net`** (`"ExoSupport"`) — user support inquiries and issue replies.

### 2. Modular Split Layout Across Profile, Preferences & Shared Pages (Strict Ownership Boundary)
ExoNovel standardizes **Profile**, **Preferences**, **Dear World**, and upcoming split-navigation views on a **single modular collapsible/resizable left-rail shell** (`crates/app/src/ui.rs` + `002-004` invisible DB preferences, with collapse-to-zero icon and `50%` half-page desktop maximum rail width), while enforcing a strict boundary between identity/commerce (**Profile**) and technical/account configuration (**Preferences**):

- **Profile Page (Identity, Collaboration & ALL Commercial / Wallet Activity)**:
  - *Sections*: `Overview`, `Works`, `Groups & Invites`, `Personas`, **`Wallet`**, **`Paywalls`**, **`Plans`**, `Languages & Notifications`.
  - **Everything financial belongs here**, divided cleanly by concept:
    - **`Wallet`**: Payment rails (`Stripe Connect`, `dLocal`, `Razorpay`, `Flutterwave`, `Airwallex`, `TON`, `Lightning`, `Reown AppKit` / `USDC`) and full financial transaction ledger.
    - **`Paywalls`**: Author paywall pricing, collaborator attribution splits, and reader purchase receipts for unlocked works.
    - **`Plans`**: Free Web, Free Device, and Free Team Collaboration Sync overview plus optional **Personal Device Sync** subscription (`$9/month` or `$90/year` local-currency equivalent for keeping the user's own device drafts aligned with their own web profile).
    - **Profile Notification Checkboxes**:
      - `notify_author_earnings` — **Author Paywall Earnings & Payouts** (when readers purchase an author's works or payouts settle)
      - `notify_reader_purchases` — **Reader Purchases & Sync Plan Billing** (receipts when unlocking an author's work or renewing ExoNovel Personal Sync)
      - `notify_group_invites` — Invitations to join a creative group
      - `notify_referral_signups` — New user signed up via a referral invite link
      - `notify_moderator_comments` — Moderator feedback on an author's creative objects
      - `notify_collaborator_comments` — Collaborator & reader comments/replies
      - `notify_mentions_and_forks` — `@mentions`, persona messages, and story architecture forks
- **Preferences Page (Strictly Technical Preferences, Languages, Web/Device Sync Overview & Admin Maturity)**:
  - *Sidebar sections*: `Account & Sovereign Identity` (including custom `Presence Statuses` roster and Profile visibility toggle, see [013-presence](013-presence.md)), `Connected Apps & Google Docs`, `Appearance & Languages (30)` (App Language & Writing Input defaults filtered by the user's shortlist, direct multi-select shortlist chip clusters for Output UI and Composer Input languages, and offline `.ftl` pack info), `Web, Device & Collaboration Sync` (informational overview of free web, free device, free cross-device collaboration sync, and optional paid personal sync handled in Profile → Plans), `Notification Channels` (Web Push, Desktop/Mobile Push, transactional email & digest cadence, paired devices), and *(Admin only)* `Docs Allowlist & Accounts`.
  - **Preferences Notification Checkboxes**:
    - `notify_security_signins` — New device login, `did:peer` key linkage, or password/session events
    - `notify_group_invites` — Transactional email opt-in governing outgoing **Collaborator & Reader Alerts** (`email_enabled && email_digest_mode != "off" && notify_group_invites`) so inviting users control whether invited peers receive immediate Brevo email notices in addition to in-app live SSE alerts (`docs/adr/012-scratchpad.md`)
    - `notify_maturity_releases` *(Admin)* — Watched dependency announces an upcoming feature or ships a new release
    - `notify_maturity_unblocked` *(Admin)* — An `on-hold` ADR has its blocking tool requirement satisfied (`ready-to-build`) or a new capability proposal (`maturity_proposal_notes`) is ready for evaluation

### 3. Actionable In-App Collaboration Notifications, Immediate SSE & Neon/Willow Parity
- `notifications` carries a structured `meta_json JSONB` payload (`NotificationItem::meta_json`) alongside `willow_*` coordinates so **Collaborator & Reader Alerts** (`kind = 'scratchpad_invite'` and `'reader_invite'`) render an embedded **`Accept`** button directly inside the notification item. Accepting activates the collaboration or readership membership, enforces `Collaborators`/`Readers` group assignment, updates unread counts, and marks the notification read in one server transaction (`docs/adr/012-scratchpad.md`).
- `/api/events/stream` enforces reverse-proxy bypass headers (`X-Accel-Buffering: no`, `Cache-Control: no-cache, no-transform`) and emits full notification payloads on insert/update so receiving devices increment their bell badge and render new items immediately without reloading (`docs/adr/009-live-ui.md`).
- `notification_preferences`, `notification_devices`, and `notifications` follow the same `willow_*` coordinate conventions (`willow_namespace`, `willow_subspace`, `willow_path`, `willow_timestamp_us`) so device-local native installs without Neon maintain full notification preferences and history cleanly.

### Consequences

* Good, because the decision provides an unambiguous architectural contract for implementation and review.
* Bad, because changes to this boundary require updating dependent specifications and verification checks.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
