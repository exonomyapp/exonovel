---
status: accepted
date: 2026-11-28
decision-makers: ExoNovel Architecture
related:
  - 002-data/005-loro.md
  - 007-i18n.md
  - 008-notify.md
  - 009-live-ui.md
  - 011-desk.md
status-note: "Active implementation across PostgreSQL, `loro 1.18.0`, Axum API, and Leptos WASM frontend"
---

# 012. Live Loro Scratchpad, Built-In Collaborator/Reader Groups & Actionable Invites

## Context and Problem Statement

The initial Desk workspace (`011-desk`) exposed a non-collaborative client form for drafting quick ideas that lacked CRDT synchronization, editorial serenity for High School and University writers, and viewport-safe mobile controls. User groups also lacked canonical system categories separating active co-writers from readership audiences, and notification alerts could not accept collaboration invitations directly in place.

HCI and CSCW standards for real-time collaborative writing mandate:
1. Writing surfaces must present clean editorial paper framing (`Craft` / distraction-free prose patterns) with structural labels positioned outside the sheet frame rather than inside dense header toolbars.
2. Status and activity telemetry (such as CRDT synchronization and peer typing awareness) must use quiet, WCAG 1.4.11-compliant non-text indicators with `prefers-reduced-motion` support rather than static status prose or distracting UI banners.
3. Invitation and group-assignment flows must operate via progressive disclosure anchored cleanly within viewport bounds across both landscape desktop and portrait mobile orientations.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

### 1. Standard Loro Collaborative Document Initiated via Scratchpad UI (`crates/app/src/scratchpad.rs`, `crates/server/src/scratchpad.rs`, `style/main.css`)
- **Vocabulary & Architecture Clarification**: **"Scratchpad" is not a distinct document type.** Every collaborative surface opened on the Desk is a **standard Loro collaborative document (`loro::LoroDoc`)**—sharing the exact same underlying document model and document title as ExoNovel's 5 structured work formats (`novel`, `article`, `short`, `screenplay`, `poetry`). **"Scratchpad"** refers solely to the convenient Desk starter UI where writers immediately draft and co-author a document before optionally structured-promoting it via **`Create Work`**.
- **External Structural Eyebrow, Role Title Prefix & Paper Sheet**: Position the **`Scratchpad`** eyebrow label (`.exo-eyebrow`) and document workspace switcher (`ExoSelect`, rendered whenever `!scratchpads.get().is_empty()`) cleanly **above and outside** the `.exo-scratch-sheet` frame (`.exo-scratch-outer-head`), leaving the bordered `var(--surface)` card solely for the borderless serif document title input, generous flowing prose canvas, and CSS Grid bottom utility/participant footer (`.exo-scratch-util-row` / `.exo-scratch-util-right`). When viewing a shared document, format the participant role indicator directly with the document title (`format_document_header_title`): **`Reading {Owner} - {Title}`** when signed in as a read-only **Reader**, and **`Writing w/{Owner} - {Title}`** when signed in as an active **Collaborator** (`owner` or `collaborator`).
- **Reader Read-Only Enforcement**: Any user invited strictly as a **`Reader`** (`ScratchpadStateView::is_read_only == true`, `role = 'reader'`) cannot edit the document title or prose (`readonly` inputs, omitted/disabled CRDT write hooks, `.exo-scratch-readonly` visual cue), and `crates/server/src/scratchpad.rs` rejects `POST /api/scratchpad/loro-sync` writes from non-collaborators (`HTTP 403 Forbidden`).
- **Writing Input Picker & Portrait Flag-Only Mode**: Place the **`Writing Input`** language selector (`ExoSelect`, `menu_direction="up"`, `render_flag_from_value=true`) in the **bottom-left** of the footer. Under `@media (orientation: portrait)`, hide the text label and direction tag inside `.exo-scratch-lang-inline` so the compact trigger shows strictly the crisp SVG country flag (`LocaleFlag`) and caret while the upward listbox displays full native locale names bounded within `calc(100vw - 32px)`.
- **Quiet Synchronizing Status LED (Zero Static Status Prose)**: Immediately beside the bottom-left Writing Input selector, render an accessible circular sync LED (`.exo-sync-led`, `role="status"`, WCAG 1.4.11 >= 3:1 contrast) instead of static `"Loro synced"` text. The LED stays muted neutral gray (`var(--text-muted)` / `var(--border)`) at rest and illuminates green + pulses (`.exo-sync-led-active`, `var(--ok-text)`) **only** when active typing produces confirmed local Loro CRDT delta traffic (`syncing` / `local_typing_active`) or remote peer deltas arrive over SSE (`remote_typing_active`), disabling pulse animation under `@media (prefers-reduced-motion: reduce)`.
- **`loro` (`1.18.0`) Shared State & Zero-Reload Wake-Up Resync**:
  - Back each document with a persistent `loro::LoroDoc` containing `"title"` and `"body"` `LoroText` containers stored as compacted binary snapshots and incremental delta records in PostgreSQL (`scratchpads`, `scratchpad_collaborators`, `scratchpad_updates`), annotated with `willow_*` coordinates (`willow_namespace`, `willow_subspace`, `willow_path`, `willow_timestamp_us`).
  - Client WASM edits apply minimal character/UTF-16 range diffs via `LoroText::delete` + `LoroText::insert` -> `doc.commit()`, export incremental deltas (`ExportMode::updates(&server_vv)`), and synchronize via `POST /api/scratchpad/loro-sync`.
  - Incoming SSE `scratchpad` delta patches (`emit_live_patch` broadcast with `editorDid` attribution) import directly into the active client `LoroDoc` while preserving the local writer's cursor/selection offset, allowing separate `did:peer` accounts across laptop and phone to watch text evolve live without remounting the input DOM or breaking focus.
  - Because `pg_notify` enforces a `< 7500` byte ceiling (`crates/server/src/live.rs`), oversized deltas omit inline bytes and trigger an automatic `GET /api/scratchpad` state resync on the subscriber, and client `live.resync_seq` wake-ups (`visibilitychange`, `online`, `focus`) automatically re-reconcile document state without manual reloads.

### 2. Collapsible Members Panel, Separate Collaborators & Avatar-Only Readers, Bottom-Right `Invite...` Trigger & Stacked Role Invites
- **Collapsible `Members` Toggle (`.exo-collab-panel-toggle`)**: Place a collapsible toggle control (`Members` + total participant count + `<ChevronToggleIcon />`, `aria-expanded`, `aria-controls="exo-scratch-collabs-panel"`) in the bottom-right utility row of `.exo-scratch-footer`, using `<UsersIcon />` as its icon. Expanding the panel reveals the structured participant paragraphs alongside the **`Invite...`** candidate dropdown trigger; collapsing it hides both cleanly to maximize editorial breathing room.
- **Separate `Collaborators` and Avatar-Only `Readers` Paragraphs**:
  - Render **Collaborators** (`owner` + `role = 'collaborator'`) in the top paragraph (`.exo-scratch-footer-collabs`), **always displaying their circular `.exo-avatar-inline` picture and display name across both desktop and portrait mobile viewports**.
  - Render **Readers** (`role = 'reader'`, stored in `scratchpad_collaborators.role` and returned separately in `ScratchpadStateView::readers`) in their own distinct paragraph directly **below** Collaborators (`.exo-scratch-footer-readers`), **always showing only their circular `.exo-avatar-inline` avatars** (with accessible `title`/`aria-label` attribution and subtle dashed border for pending invites) across both desktop and portrait mobile viewports. Because Readers stay avatar-only in their own row, Collaborators always retain full display names on mobile without overcrowding.
- **Bottom-Right `Invite...` Trigger & Orientation-Agnostic Menu Containment**:
  - Lay out `#exo-scratch-collabs-panel` with CSS Grid so the **`Invite...`** candidate dropdown trigger (`.exo-collab-chip-wrap`) is anchored cleanly in the **bottom-right corner** across both desktop and `<= 768px` mobile viewports.
  - Display the transparent-background ExoNovel symbol graphic (`/exonovel-symbol.png`, `16px × 16px`) inside the `Invite...` button alongside the localized **`Invite...`** label (`scratchpad-invite-trigger`) and candidate count badge—no status light in the invite button.
  - Open `.exo-collab-menu` upward inside `.exo-collab-panel` on desktop viewports (`bottom: calc(100% + 6px); inset-inline-end: 0;`), and on mobile viewports (`@media (max-width: 768px)`) pin the panel inside horizontal viewport margins (`position: fixed; inset-inline: 10px; bottom: calc(64px + env(safe-area-inset-bottom, 0px)); top: auto; width: auto; max-width: none;`) so candidate lists never overflow off-screen in portrait orientation.
- **Inline Invitation Composer & Stacked Group Checkboxes**:
  - Selecting a candidate writer expands the outgoing note `<textarea>` and action row (`.exo-collab-inline-actions`) **directly inside the opened menu directly beneath that candidate**.
  - Inside `.exo-collab-inline-actions`, pin **`Cancel`** to the far left (`margin-inline-end: auto`), place **`Invite`** (no `"Send"` word) on the right, and render **two vertically stacked checkboxes immediately to the left of `Invite`**: **`Readers`** on top and **`Collaborators`** underneath.
  - Checking **`Collaborators`** automatically selects and locks (disables) **`Readers`** so collaborators always inherit readership access; checking **`Readers`** alone allows read/follow access (`role = 'reader'`, enforced server-side on `POST /api/scratchpad/loro-sync` and `POST /api/scratchpad/invite`) without collaborative write permission. `Invite` stays disabled whenever both checkboxes are unchecked.
- **Inviter-Preference-Gated Email Delivery**: `POST /api/scratchpad/invite` checks the **inviting user's** email notification preferences (`notify_group_invites && email_enabled && email_digest_mode != "off"` configured under **Preferences -> Notification Channels**) and delivers an immediate Brevo transactional invite email alongside the live SSE `notification` push when permitted.
- **Icon-Only Participant Semantics, Color-Matched Activity LEDs & Display-Name-Height Inline Avatars**:
  - Render user-list avatars across Scratchpad, Desk invites, Works, and Groups using `.exo-avatar-inline` (**`20px × 20px` circular avatars** matching display-name line height) so member rows remain tight and proportional (while retaining larger `.exo-avatar` / `.exo-avatar-sm` cards strictly for the signed-in user's own profile identity surfaces).
  - Omit `"active"` text tags on joined participants; active non-invited collaborators simply show their avatar + name without clutter.
  - Render `<CertificateOwnerIcon />` immediately to the right of **owner / group manager** names, and `<EnvelopeClosedIcon />` immediately to the right of **`invited`** collaborator names (both in the participant list and candidate dropdown) with accessible localized `title`/`aria-label` descriptions.
  - Inside the expanded `#exo-scratch-collabs-panel`, render a matching `.exo-sync-led` indicator to the right of each non-invited collaborator's name (and owner icon if owner). Every chip indicator remains **muted gray at rest** and illuminates **only when typing and live CRDT delta traffic are detected** for that exact `did_peer` (`remote_typing_did` / typing presence or `self_did == c.did_peer && (syncing || local_typing_active)`). The **Scratchpad owner** uses the **default green** (`#047857` / `var(--ok-text)`), whereas each **collaborator** lights up in their own **randomly generated distinct color**—matching their live in-document cursor color identically.

### 3. Built-In System Groups (`Collaborators` & `Readers`) & Asymmetric Invite Rules (`crates/server/src/db.rs`, `crates/app/src/profile.rs`)
- Auto-provision two permanent personal system groups for every `did:peer` identity (on sign-in sync and idempotently on group/scratchpad reads), sorted ahead of custom groups:
  1. **`Collaborators`** (`group_kind = 'collaborators'`, `context_scope = 'collaboration'`) — surfaced in collaborative editing contexts such as Scratchpad.
  2. **`Readers`** (`group_kind = 'readers'`, `context_scope = 'readership'`) — surfaced in readership and access contexts.
- Enforce asymmetric group invite rules on both invite creation/claim and Scratchpad invitations:
  - **Collaborators -> Readers Auto-Inclusion**: Inviting a writer to **`Collaborators`** (via `Groups & Invites` or Scratchpad invite acceptance) automatically adds them to the inviter's **`Readers`** group as well.
  - **Readers Invite Multi-Group Selection**: Inviting via **`Readers`** in `Groups & Invites` presents checkboxes to optionally include additional groups on the invitation (`invites.extra_group_ids`), with **`Collaborators` pinned at the top** of the checkbox list.

### 4. Three-Channel Actionable Invites: In-App Notifications, Email Deep Links & Profile Groups UI (`crates/server/src/{notify,scratchpad,db,main}.rs`, `crates/app/src/{lib,profile}.rs`)
- Extend `notifications` with `meta_json JSONB NOT NULL DEFAULT '{}'::jsonb` (`NotificationItem::meta_json`) so `kind = 'scratchpad_invite'` and `'reader_invite'` carry `{ scratchpadId, inviteId, inviterDid, inviterName, note, inviteStatus }`, targeting `action_url = "/?accept_scratchpad=<scratchpadId>"`.
- Emit immediate SSE `"notification"` (`op: "insert"` / `"update"`), `"invite"` (`op: "insert"`), and `"scratchpad"` (`op: "collaborator_invited"` / `"collaborator_accepted"`) patches over an unbuffered stream (`X-Accel-Buffering: no`, `Cache-Control: no-cache, no-transform`), coupled with optimistic client unread-badge / feed insertion and `live.resync_seq` wake-up reconciliation so receiving devices never need a manual reload to see new invitations and sending devices immediately clear envelope icons upon acceptance.
- **Channel 1 — Notification Bell Menu**: Render an embedded **`Accept`** button directly inside pending invite notification items with subtle ADR `009-live-ui` live arrival motion.
- **Channel 2 — Branded Email Deep Link (`/?accept_scratchpad=<id>`)**: Transactional Brevo invite emails link directly to `https://exonovel.exosystems.net/?accept_scratchpad=<scratchpadId>`. Client boot/URL handling persists pending `exo_pending_scratchpad` in `sessionStorage` across authentication redirects (`SignInView`) and auto-executes `POST /api/scratchpad/accept` once authenticated, opening Workspace directly on the joined Scratchpad.
- **Channel 3 — Profile -> Groups & Invites (`GET /api/invites`)**: `list_received_scratchpad_invites` includes `scratchpadInvites` in `GET /api/invites`. **Profile -> Overview** surfaces a summary banner when pending alerts exist, and **Profile -> Groups & Invites** renders **Collaborator & Reader Alerts** (inviter `.exo-avatar-inline` avatar, document title, role badge, optional note, and **`Accept & Open`** button invoking `POST /api/scratchpad/accept` and navigating directly into the live shared document).
- Clicking any accept trigger atomically activates collaboration/readership membership, updates `Collaborators`/`Readers` groups per the accepted invite flags (`asCollaborator`, `asReader`), flags matching notifications **`is_read = true`** and `inviteStatus = 'accepted'`, broadcasts live SSE updates to both host and invitee, and navigates the invitee directly to their Desk opened to the live collaborative Loro document.

### 5. Promoting an Agreed Scratchpad to a Shared `Work` Object (Split `Create ▾` Button)
- Include a GitHub-style **Split `Create ▾` Button** (`.exo-split-btn-wrap`, WAI-ARIA `role="group"`) inside the Scratchpad footer's right CSS Grid utility cluster **exclusively for the inviting user (`owner_did`)** once collaborators agree to turn their draft into a dedicated story work; non-owner collaborators do not see this control, and `POST /api/scratchpad/create-work` enforces `owner_did == caller_did` server-side (`403 Forbidden` otherwise).
  - Clicking **`Create`** (`.exo-split-main`) creates a Work immediately using the user's currently selected Desk starter format.
  - Clicking the adjacent **`▾`** menu trigger (`.exo-split-caret`, `aria-haspopup="menu"`, `aria-controls="exo-scratch-create-menu"`, `Escape` to dismiss) opens an upward menu (`.exo-split-menu`) offering direct one-click promotion in any of the 5 canonical formats (`novel`, `article`, `short`, `screenplay`, `poetry`).
- Invoking `POST /api/scratchpad/create-work` snapshots the Scratchpad's live `loro::LoroDoc` (`title`, `body`, compacted Loro binary) into a persistent `works` record linked to all active Scratchpad collaborators via `work_collaborators` (`role`: `'owner'` / `'co-writer'`, carrying `willow_*` paths `/works/{work_id}`).
- Broadcasts live SSE patches (`entity = "scratchpad"` + `entity = "work"`) and notifications to every active participant so the created Work appears immediately in the footer status for all collaborators and under **Profile -> Works**.

### 6. Explicit Mobile Footer Compactness & Light-Mode Viewport Tuning (`style/main.css`, `crates/app/src/lib.rs`)
- Restrict `@media (max-width: 920px), (max-height: 520px) and (orientation: landscape)` `.exo-footer` layout into a rigid 3-column × 2-row CSS Grid (`~40–52px` height): `ExoNovel, from Exosystems` stacked above `support@exosystems.net` on the left, the centered upward language switcher spanning both rows, and `Privacy Policy` stacked above `Terms of Service` on the right with `clamp(9.5px, 2.55vw, 11.5px)` typography, leaving the desktop footer untouched.
- Scope lighter mobile light-mode surface tokens (`@media (max-width: 768px)` `--bg: #ece9e3`, `--surface-muted: #f9f8f5`, `--border: #e3e7ee`, `--nav-bg: #ffffff`) strictly to mobile light mode while preserving desktop light mode and all dark-mode surfaces.

### 7. Google Docs-Style Live Collaborator Presence, Distinct Colors & Typing-Only Cursor Labels
To match Google Docs' shared awareness inside Scratchpad without bloating CRDT storage (`002-005`):
- **Document Occupancy Bar**: Display an overlapping compact `.exo-avatar-inline` roster ("currently in document") ringed in each participant's cursor/activity color with localized hover tooltips showing `<Persona Name>` and active field (`Title` / `Body`), reserving `aria-live="polite"` announcements strictly for discrete collaborator join/leave events.
- **Owner Green Default & Distinct Random Collaborator Colors**:
  - **Scratchpad Owner**: Always uses the **default green** (`#047857` / `var(--ok-text)`), kept exclusively for the owner's cursor and activity indicator LED.
  - **Engaged Collaborators**: Each non-owner collaborator working in the Scratchpad receives a **randomly generated high-contrast non-green color** chosen from the unused pool (with vivid non-green HSL fallback if all palette slots are engaged) so every currently engaged collaborator is visually distinct, just like Google Docs.
  - **Single Color Per Collaborator**: The exact same assigned color paints that collaborator's live cursor caret, selection highlight, typing name pill, occupancy ring, and activity indicator LED inside `#exo-scratch-collabs-panel`.
- **Stable Loro Cursor Anchors (`LoroText::get_cursor` + `LoroDoc::get_cursor_pos`)**:
  - On every local `input` / `keyup` / `mouseup` / `select` / `focus` event inside the Scratchpad title or body (preserving `local_typing_active` state across `keyup` so typing telemetry never clears prematurely), convert DOM UTF-16 selection `start`/`end` offsets into Loro `Cursor` tokens (`CursorStickSide::Right` for forward typing affinity) on the active `LoroText` container, carrying bounded character fallbacks.
  - Whenever remote CRDT deltas arrive and merge into `LoroDoc`, resolve every remote collaborator's serialized `Cursor` back to its updated absolute offset via `doc.get_cursor_pos(&cursor)` so carets and selections move smoothly alongside concurrent insertions/deletions.
- **Mirror-Layout Caret Overlay & Typing-Only Floating Display Name (`Title` & `Body`)**:
  - Render a zero-pointer (`pointer-events: none`), screen-reader-hidden (`aria-hidden="true"`) overlay layer (`overflow: visible` vertically so line-1 name pills never clip) directly aligned with both the Scratchpad **Title** `<input>` and **Body** `<textarea>` via synchronized invisible mirror measurement containers (matching exact typography, width, padding, wrapping, and `scrollTop`/`scrollLeft`).
  - Paint translucent selection highlights and a crisp `2px` vertical caret in each active remote collaborator's assigned color. Render the floating **`<Persona Display Name>`** pill cleanly **above their cursor strictly while they are actively typing** (`is_typing == true`, decaying automatically ~1.8s after their last keystroke while retaining their colored caret while they stay focused/open in the document).
- **Dual Ephemeral Wire Channel (`WebSocket + LiveBus SSE Relay` / `iroh-gossip`)**:
  - Sync `EphemeralStore` cursor frames over `/api/scratchpad/{id}/presence` WebSocket (bridged cleanly to `iroh-gossip` topics on native apps) **and** seamlessly fall back to throttled (~85ms) `POST /api/scratchpad/presence` + SSE `"presence_cursor"` frames plus `"cursor"` attachments inside `POST /api/scratchpad/loro-sync` `"loro_delta"` patches via in-memory `LiveBus`—guaranteeing real-time cursors even behind reverse proxies that strip WebSocket `Upgrade` headers, while never persisting cursor coordinates in PostgreSQL `scratchpad_updates`.

### 8. Account-Switch Resilience, `X-Expected-Did` / `expectedDid` Fencing & In-Place Persona Attribution
- **Idiomatic Leptos `Owner`-Tree Cleanup & `AbortController` Cancellation (`006-stack`, `001-005`)**: `ScratchpadEditor` sits inside the `<For each=active_tenant_slot>` per-tenant `Owner` boundary directly without a redundant `desk_render_key` closure wrapper, allocates zero reactive primitives (`RwSignal` / `StoredValue`) inside `Effect::new(...)`, consumes reactive `Signal<...>` document/DID/persona/theme props, resets editor buffers cleanly when `did:peer` changes, and updates live persona context cleanly without unmounting on `@Persona` swaps. Component-level `use_owner_scope()` + child `OwnerScope` instances tie JS `DebounceTimer` timers (160ms Loro debounce flush, local typing indicator timeout, remote typing decay timeout, presence throttle timer) and `web_sys::AbortController` HTTP requests (`GET /api/scratchpad`, `POST /api/scratchpad/loro-sync`, etc.) deterministically to `Owner::on_cleanup`, while `.try_*` reactive calls sit strictly at already-queued WASM `spawn_local` microtask resume boundaries so switching accounts (`A <-> B`) aborts stale network work and zero late writes survive disposal.
- **Cross-Tenant Fencing (`X-Expected-Did` + `expectedDid`)**: All authenticated client calls inside `ScratchpadEditor` execute via `authed_*` (`X-Expected-Did`), and every `POST /api/scratchpad/loro-sync` payload carries `expectedDid` matching the active tenant `did:peer` loaded in `ScratchpadEditor`. `crates/server/src/{auth,scratchpad}.rs` validate `did_peer` before reading or writing CRDT updates and return **`HTTP 409 Conflict` (`code: "tenant_mismatch"`)** if an in-flight flush crosses an account switch (`001-006`).
- **Dual Attribution (`author_did` + `author_persona_did`)**: `scratchpad_updates` and SSE delta payloads record `author_persona_did` alongside `author_did`, letting co-authors see which `@Persona` produced each change while PostgreSQL RLS (`002-006`) and ownership stay anchored on `did:peer`.

### Consequences

- Two separate `did:peer` accounts (desktop + portrait mobile) receive real-time invitation alerts, accept in place, collaborate seamlessly in a clean paper Scratchpad with live Google Docs-style collaborator cursors, bounded responsive menus, per-collaborator blinking CRDT sync LEDs, icon-only role status (`CertificateOwnerIcon` / `EnvelopeClosedIcon`), and graduate drafts into shared **Works** without a single page reload or WASM crash on account switch.
- System group semantics, inviter email gating, optimistic `expectedDid` tenant fencing, and accessibility contrast/reduced-motion rules remain consistent across Web and native targets.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
