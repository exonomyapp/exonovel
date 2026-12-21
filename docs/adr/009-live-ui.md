---
status: accepted
date: 2026-11-21
decision-makers: ExoNovel Architecture
status-note: "Global architectural rule across all ExoNovel features and pages"
---

# 009. Global App-Wide Live UI Updates & Arrival Motion

## Context and Problem Statement

Whenever new content is written to **Neon PostgreSQL** OR arrives in a local **`willow25` store** (including platform installs on **Linux, macOS, Windows, Android, and iOS** operating locally on the user's device without cloud DB access, when P2P updates sync in from other peers over `iroh`) that belongs in the view a user currently has open, the user must **never have to reload the view or restart the app**. Furthermore, newly arriving rows and updated fields must show **subtle, localized arrival motion** right where the change happens—making it visually clear to the eye that live content just landed. Because this applies identically across web and local device installs and every feature (Docs/ADR CMS, Maturity Proposals, Profile Wallet/Paywalls/Plans/Groups/Personas, Allowlist, Comments, Notifications, Stories), it is engineered once at the **global application shell level**, never per-feature.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

### 1. Storage-Agnostic Live Change Bus (Neon `PgListener` + Local `willow25` Store Watcher)
Both centralized Web mode and zero-Neon native installs emit the exact same typed **`LivePatchEvent`** schema (`entity_kind`, `entity_id`, `scope_key`, `op: insert | update | delete`, `changed_fields`, `payload`, `seq_ms`) into one global client signal bus:

- **Source A — Neon PostgreSQL `LISTEN/NOTIFY` via Unpooled Direct Connection (`DATABASE_URL_UNPOOLED`)**:
  - `crates/server` runs a dedicated resilient `sqlx::postgres::PgListener` worker using **`DATABASE_URL_UNPOOLED`** (required because PgBouncer connection pooling suppresses `LISTEN/NOTIFY` sessions).
  - Database triggers and server mutations emit `LivePatchEvent` notifications fanned out through a `tokio::sync::broadcast` channel to the single authorized **Axum SSE Stream (`/api/events/stream`)**, filtered by the signed-in user's `did:peer`, active persona, groups, and role.
- **Source B — Native `willow25` / `iroh` Store Watcher (Zero-Neon Parity)**:
  - On desktop and mobile platform installs running locally on device or connected via personal sync, an embedded Rust store observer watches every `willow25` namespace/subspace write—whether from another local process or synced silently in the background via **`iroh-docs` / `iroh-blobs`** from collaborators—maps the updated Willow path/entry into the exact same **`LivePatchEvent`**, and dispatches it over Tauri IPC / internal Rust broadcast channel straight into the UI without polling or manual refresh.

### 2. Per-Identity Unbuffered SSE Transport, Client Wake-Up Resync & Keyed Reconciliation (`LiveSyncContext`)
- Mounted once at the root `<App/>` shell so **every page and component** consumes the same live event store.
- Keyed reactive lifecycle: `LiveSyncState` and the SSE connector (`spawn_live_sse_connector`) bind an owner-scoped `OwnerScope`, superseding `DebounceTimer` arrival decay, and `web_sys::AbortController` ticket fetch cancellation keyed on `(did_peer, auth_user_id)`, closing expired `EventSource` streams and aborting in-flight ticket requests immediately on account switch or sign-out while preserving the stream across intra-tenant Persona switches ([001-006](001-auth/006-tenancy.md)).
- **Axum Stream Fan-Out, Backpressure & Reconnect Semantics**:
  - `crates/server` fans out `Arc<LivePatchEvent>` payloads over `tokio::sync::broadcast` wrapped in `tokio_stream::wrappers::BroadcastStream`, avoiding per-subscriber deep clones.
  - Slow or stalled subscribers that fall behind the broadcast ring buffer (`BroadcastStreamRecvError::Lagged(missed)`) never terminate silently: the stream handler logs the lag count and emits a typed resync control frame so clients run an immediate snapshot reconciliation.
  - `axum::response::sse::Sse` enforces periodic `KeepAlive` comment heartbeats (clearing idle proxy timeouts), honors browser/fetch `Last-Event-ID` headers to replay or flag missed sequence windows across reconnects, and returns `X-Accel-Buffering: no` plus `Cache-Control: no-cache, no-transform` so reverse proxies deliver `LivePatchEvent` frames without chunk buffering delays. Multi-instance horizontal fan-out bridges DB `LISTEN/NOTIFY` and cross-node event delivery over shared Pub/Sub channels.
- **Sync Console Workspace SSE Stream (`/api/admin/github/events`)**:
  - Sync Console streams authenticated `fetch` SSE frames (`event: connected`, `event: update`, `event: memory`, `: keepalive` comments every `25s`, polling GitHub `branch`, `pulls`, and `checks` via conditional `If-None-Match` ETags only while at least one browser client is subscribed) to power instant diff/PR/Check-Run refreshes, live index/classifier weight download progress bars, immediate lesson/session-event/tool-upgrade updates, commit-status badge changes, and multi-tab or multi-operator workspace change alerts without manual reloads.
- **Wake-Up Reconciliation (`resync_seq`)**: Because mobile browsers suspend background `EventSource` connections while sleeping or switching apps, `LiveSyncContext` listens to browser `visibilitychange` (on resume), `online`, and window `focus` events, bumping a reactive `resync_seq` signal so open views (notifications feed, active Scratchpad participants, CRDT state) silently re-synchronize missed events with zero manual reload.
- Keyed reactive collections (`use_live_list` / `use_live_record`) match incoming events by primary key (`entity_id`) and apply **surgical, in-place signal updates**:
  - **`insert`**: Prepends or inserts the new row (including incoming `notification` payloads and badge increments) at its deterministic sort position without re-fetching, remounting active text inputs, or resetting scroll position.
  - **`update`**: Patches only the affected record (such as updating an invite from pending envelope state to active participant on accept) and records which exact `changed_fields` changed in the `last_patched_at` signal map.
  - **`delete`**: Smoothly collapses and removes only the deleted row.

### 3. Content- & Notification-Scoped Arrival Motion & Activity Telemetry (CSS Primitives)
While all live state updates synchronize silently over SSE across open views, visible background highlight/arrival animations (`LiveSyncState::should_pulse_entity`) are **strictly gated to new content and notifications**:
- **Eligible Entities**: Visual arrival pulses render exclusively when `entity_kind` is `"notification"`, `"work"`, `"adr"`, or a non-delta, non-cursor `"scratchpad"` structural update (`op` neither `"loro_delta"` nor `"presence_cursor"`)—never flashing when presence status, cursor frames, profile preferences, group/invite/billing/persona rows, admin allowlist/identity rows, tooling catalogs, owner tasks, or routine CRDT delta keystrokes sync in the background.
- **Row Insertion (`.exo-live-insert`)**: Modest vertical slide-and-fade entrance (`translateY(-6px) -> 0`, `opacity 0 -> 1`, ~320ms `cubic-bezier(0.16, 1, 0.3, 1)`) paired with a brief left/border accent glow that gently fades out over ~1.4 seconds.
- **Field Update (`.exo-live-update`)**: Subtle directional highlight sweep + gentle scale/tint cue (~900ms) localized strictly on updated eligible content cells so existing surrounding text never jumps.
- **Synchronization Activity LEDs (`.exo-sync-led` / `.exo-sync-led-active`)**: Real-time CRDT editors replace static `"synced"` prose labels with quiet accessible indicator dots (`role="status"`, WCAG 1.4.11 >= 3:1 contrast) that remain still at rest and blink solely while active deltas are flowing—both in the composer footer (default green) and next to each active collaborator's name (default green for the document owner, and each collaborator's randomly generated distinct cursor color for co-writers).
- **Accessibility**: Respects `@media (prefers-reduced-motion: reduce)` by disabling keyframe blinking and spatial transitions in favor of calm non-moving border/halo indicators.

### 4. Navbar `"Live"` Placement & Three-State Connection / Content Semantics
- **Explicit Platform Viewport Placement**:
  - **Mobile menu (`<= 768px`)**: Render the `"Live"` indicator directly **to the right of the `"Desk"` menu item** (`grid-auto-flow: column` inline beside `"Desk"`), never stacked above `"Desk"`.
  - **Desktop navbar**: Keep `.exo-desktop-live` in its desktop header position without altering desktop spacing.
- **Three-State `"Live"` Indicator Light (`.exo-live-dot`)**:
  - **State 1 — Backend Disconnected (`!live.connected`)**: Display **orange** (`var(--warn-text)` / `#d97706`, >= 3:1 contrast, `exo-live-dot-warn`) without misleading users into believing the stream is active when `/api/events/stream` disconnects or fails to reconnect.
  - **State 2 — Connected & Idle (`live.connected && !live.content_arriving`)**: Render a **calm, non-blinking steady indicator** rather than continuously pulsing green simply because PostgreSQL/SSE is connected.
  - **State 3 — Community Content Arriving (`live.connected && live.content_arriving`)**: Illuminate **bright green with a modest pulse** (`exo-live-dot-pulse`) **strictly when eligible community/collaborative content is actively flowing in** (new notifications, collaborative works, shared scratchpad updates, or live ADR updates), decaying automatically back to steady idle after a brief window (~1.8s) and collapsing motion to a steady highlight under `prefers-reduced-motion: reduce`.

### 5. Cross-Browser Web Fullscreen Mode (Ubuntu, Android & Desktop Browsers)
- **Unified Fullscreen Control (`crates/app/src/{models,lib}.rs`, `style/main.css`, `sync-console/src/App.tsx`)**:
  - Both **ExoNovel** (unauthenticated and authenticated header `.gadget-row` bars, localized across all 6 Fluent packs `en`, `pl`, `de`, `ru`, `uk`, `fa`) and the **Sync Console** sticky header render a clean Fullscreen toggle directly adjacent to the Light/Dark theme switch.
  - Uses the standard browser Fullscreen API (`Element.requestFullscreen` / `Document.exitFullscreen`) with `webkit*` prefix fallbacks so Ubuntu desktop browsers, Android Chrome/WebView, and macOS/iOS browsers hide chrome cleanly without extra Chrome PWA wrappers or desktop app forks.
  - Subscribes to `fullscreenchange`, `webkitfullscreenchange`, and `fullscreenerror` events registered under explicit `OwnerScope` teardown so listener lifecycles never leak across account switches or unmounts.
  - If an embedded preview iframe disallows fullscreen via sandbox/Permissions Policy, surfaces a clear localized message advising the direct preview window rather than silently ignoring user clicks.

### Consequences

- Zero manual page refreshes across Web and native UIs, even across sleeping tabs or multi-account switches.
- The navbar `"Live"` dot communicates true user-facing signal value: calm at rest, orange on backend disconnect, and pulsing bright green strictly when collaborative community content lands.
- Background UI noise stays eliminated because status and preference changes sync silently while content and notification arrivals retain clear visual feedback.
- Cross-browser fullscreen gives mobile and desktop web writers distraction-free screen real estate immediately alongside dark/light controls.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
