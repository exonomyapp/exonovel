# 012. Live Loro Scratchpad, Built-In Collaborator/Reader Groups & Actionable Invites

Date: 2026-11-28
Status: Accepted (Active implementation across PostgreSQL, `loro 1.18.0`, Axum API, and Leptos WASM frontend)
Related: [002-005](../002-data/005-loro.md), [007-i18n](007-i18n.md), [008-notify](008-notify.md), [009-live-ui](009-live-ui.md), [011-desk](011-desk.md)

## Context

The initial Desk scaffold (`011-desk`) exposed a non-collaborative client form for drafting quick ideas that lacked CRDT synchronization, editorial serenity for High School and University writers, and viewport-safe mobile controls. User groups also lacked canonical system categories separating active co-writers from readership audiences, and notification alerts could not accept collaboration invitations directly in place.

HCI and CSCW standards for real-time collaborative writing mandate:
1. Writing surfaces must present clean editorial paper framing (`Craft` / distraction-free prose patterns) with structural labels positioned outside the sheet frame rather than inside dense header toolbars.
2. Status and activity telemetry (such as CRDT synchronization and peer typing awareness) must use quiet, WCAG 1.4.11-compliant non-text indicators with `prefers-reduced-motion` support rather than static status prose or distracting UI banners.
3. Invitation and group-assignment flows must operate via progressive disclosure anchored cleanly within viewport bounds across both landscape desktop and portrait mobile orientations.

## Decision

### 1. Student-Centered Loro CRDT Scratchpad & External Framing (`crates/app/src/scratchpad.rs`, `crates/server/src/scratchpad.rs`, `style/main.css`)
- **External Structural Eyebrow & Paper Sheet**: Position the **`Scratchpad`** eyebrow label (`.exo-eyebrow`) and multi-pad workspace switcher (`ExoSelect`) cleanly **above and outside** the `.exo-scratch-sheet` frame (`.exo-scratch-outer-head`), leaving the bordered `var(--surface)` card solely for the borderless serif title input, generous flowing prose canvas, and bottom utility/participant footer.
- **Writing Input Picker & Portrait Flag-Only Mode**: Place the **`Writing Input`** language selector (`ExoSelect`, `menu_direction="up"`, `render_flag_from_value=true`) in the **bottom-left** of the Scratchpad footer. Under `@media (orientation: portrait)`, hide the text label and direction tag inside `.exo-scratch-lang-inline` so the compact trigger shows strictly the crisp SVG country flag (`LocaleFlag`) and caret while the upward listbox displays full native locale names bounded within `calc(100vw - 32px)`.
- **Quiet Synchronizing Status LED (Zero Static Status Prose)**: Immediately beside the bottom-left Writing Input selector, render an accessible circular sync LED (`.exo-sync-led`, `role="status"`, WCAG 1.4.11 >= 3:1 contrast) instead of static `"Loro synced"` text. The LED remains calm at rest and pulses cleanly (`.exo-sync-led-active`) only while local CRDT updates are transmitting (`syncing`) or remote peer deltas are actively arriving (`remote_typing_active`), disabling pulse animation under `@media (prefers-reduced-motion: reduce)`.
- **`loro` (`1.18.0`) Shared State & Zero-Reload Wake-Up Resync**:
  - Back each Scratchpad with a persistent `loro::LoroDoc` containing `"title"` and `"body"` `LoroText` containers stored as compacted binary snapshots and incremental delta records in PostgreSQL (`scratchpads`, `scratchpad_collaborators`, `scratchpad_updates`), annotated with `willow_*` coordinates (`willow_namespace`, `willow_subspace`, `willow_path`, `willow_timestamp_us`).
  - Client WASM edits apply minimal character/UTF-16 range diffs via `LoroText::delete` + `LoroText::insert` -> `doc.commit()`, export incremental deltas (`ExportMode::updates(&server_vv)`), and synchronize via `POST /api/scratchpad/loro-sync`.
  - Incoming SSE `scratchpad` delta patches (`emit_live_patch` broadcast with `editorDid` attribution) import directly into the active client `LoroDoc` while preserving the local writer's cursor/selection offset, allowing separate `did:peer` accounts across laptop and phone to watch text evolve live without remounting the input DOM or breaking focus.
  - Because `pg_notify` enforces a `< 7500` byte ceiling (`crates/server/src/live.rs`), oversized deltas omit inline bytes and trigger an automatic `GET /api/scratchpad` state resync on the subscriber, and client `live.resync_seq` wake-ups (`visibilitychange`, `online`, `focus`) automatically re-reconcile Scratchpad state without manual reloads.

### 2. Collapsible Collaborators Footer Panel, Viewport-Bounded Dropdown & Stacked Role Invites
- **Collapsible Collaborators Panel (`#exo-scratch-collabs-panel`)**: Place a collapsible toggle control (`Collaborators` count + `<ChevronToggleIcon />`, `aria-expanded`, `aria-controls`) in the bottom-right utility row of `.exo-scratch-footer`. Expanding the panel reveals both the participant list AND the **`Collaborators`** candidate dropdown trigger (`.exo-collab-chip-wrap`) side by side; collapsing it hides both cleanly to maximize editorial breathing room.
- **Orientation-Agnostic Menu Containment**: Open `.exo-collab-menu` upward inside `.exo-collab-panel` on desktop viewports (`bottom: calc(100% + 6px); inset-inline-end: 0;`), and on mobile viewports (`@media (max-width: 768px)`) pin the panel inside horizontal viewport margins (`position: fixed; inset-inline: 10px; bottom: calc(64px + env(safe-area-inset-bottom, 0px)); top: auto; width: auto; max-width: none;`) so candidate lists never overflow off-screen in portrait orientation.
- **Inline Invitation Composer & Stacked Group Checkboxes**:
  - Selecting a candidate writer expands the outgoing note `<textarea>` and action row (`.exo-collab-inline-actions`) **directly inside the opened menu beneath that candidate**.
  - Inside `.exo-collab-inline-actions`, pin **`Cancel`** to the far left (`margin-inline-end: auto`), place **`Invite`** (no `"Send"` word) on the right, and render **two vertically stacked checkboxes immediately to the left of `Invite`**: **`Readers`** on top and **`Collaborators`** underneath.
  - Checking **`Collaborators`** automatically selects and locks (disables) **`Readers`** so collaborators always inherit readership access; checking **`Readers`** alone allows read/invite targeting without collaborative write access. `Invite` stays disabled whenever both checkboxes are unchecked.
- **Inviter-Preference-Gated Email Delivery**: `POST /api/scratchpad/invite` checks the **inviting user's** email notification preferences (`notify_group_invites && email_enabled && email_digest_mode != "off"` configured under **Preferences -> Notification Channels**) and delivers an immediate Brevo transactional invite email alongside the live SSE `notification` push when permitted.
- **Icon-Only Participant Semantics & Display-Name-Height Inline Avatars**:
  - Render user-list avatars across Scratchpad, Desk invites, Works, and Groups using `.exo-avatar-inline` (**`20px × 20px` circular avatars** matching display-name line height) so member rows remain tight and proportional (while retaining larger `.exo-avatar` / `.exo-avatar-sm` cards strictly for the signed-in user's own profile identity surfaces).
  - Omit `"active"` text tags on joined participants; active non-invited participants simply show their name without clutter.
  - Render `<CertificateOwnerIcon />` immediately to the right of **owner / group manager** names, and `<EnvelopeClosedIcon />` immediately to the right of **`invited`** user names (both in the participant list and candidate dropdown) with accessible localized `title`/`aria-label` descriptions.
  - Inside the expanded `#exo-scratch-collabs-panel`, render a matching `.exo-sync-led` indicator to the right of each non-invited collaborator's name (and owner icon if owner), blinking dynamically whenever that exact `did_peer` is transmitting or streaming a live CRDT delta (`remote_typing_did == Some(c.did_peer)` or `self_did == c.did_peer && syncing`).

### 3. Built-In System Groups (`Collaborators` & `Readers`) & Asymmetric Invite Rules (`crates/server/src/db.rs`, `crates/app/src/profile.rs`)
- Auto-provision two permanent personal system groups for every `did:peer` identity (on sign-in sync and idempotently on group/scratchpad reads), sorted ahead of custom groups:
  1. **`Collaborators`** (`group_kind = 'collaborators'`, `context_scope = 'collaboration'`) — surfaced in collaborative editing contexts such as Scratchpad.
  2. **`Readers`** (`group_kind = 'readers'`, `context_scope = 'readership'`) — surfaced in readership and access contexts.
- Enforce asymmetric group invite rules on both invite creation/claim and Scratchpad invitations:
  - **Collaborators -> Readers Auto-Inclusion**: Inviting a writer to **`Collaborators`** (via `Groups & Invites` or Scratchpad invite acceptance) automatically adds them to the inviter's **`Readers`** group as well.
  - **Readers Invite Multi-Group Selection**: Inviting via **`Readers`** in `Groups & Invites` presents checkboxes to optionally include additional groups on the invitation (`invites.extra_group_ids`), with **`Collaborators` pinned at the top** of the checkbox list.

### 4. Actionable Live Invite Notifications (`crates/server/src/notify.rs`, `crates/server/src/scratchpad.rs`, `crates/app/src/lib.rs`)
- Extend `notifications` with `meta_json JSONB NOT NULL DEFAULT '{}'::jsonb` (`NotificationItem::meta_json`) so `kind = 'scratchpad_invite'` and `'reader_invite'` carry `{ scratchpadId, inviteId, inviterDid, inviterName, note, inviteStatus }`.
- Emit immediate SSE `"notification"` (`op: "insert"` / `"update"`) and `"scratchpad"` (`op: "collaborator_invited"` / `"collaborator_accepted"`) patches over an unbuffered stream (`X-Accel-Buffering: no`, `Cache-Control: no-cache, no-transform`), coupled with optimistic client unread-badge / feed insertion and `live.resync_seq` wake-up reconciliation so receiving devices never need a manual reload to see new invitations and sending devices immediately clear envelope icons upon acceptance.
- Render an embedded **`Accept`** button directly inside pending invite notification items with subtle ADR `009-live-ui` live arrival motion.
- Clicking **`Accept`** invokes `POST /api/scratchpad/accept`, atomically activating collaboration/readership membership, updating `Collaborators`/`Readers` groups per the accepted invite flags (`asCollaborator`, `asReader`), flagging the notification **`is_read = true`** and `inviteStatus = 'accepted'`, broadcasting live SSE updates to both host and invitee, and navigating the invitee directly to their Desk/Scratchpad opened to the live collaborative Loro document.

### 5. Promoting an Agreed Scratchpad to a Shared `Work` Object
- Include an understated action button (**`Create Work`**) inside the Scratchpad footer's right utility cluster **exclusively for the inviting user (`owner_did`)** once collaborators agree to turn their draft into a dedicated story work; non-owner collaborators do not see this button, and `POST /api/scratchpad/create-work` enforces `owner_did == caller_did` server-side (`403 Forbidden` otherwise).
- Invoking `POST /api/scratchpad/create-work` snapshots the Scratchpad's live `loro::LoroDoc` (`title`, `body`, compacted Loro binary) into a persistent `works` record linked to all active Scratchpad collaborators via `work_collaborators` (`role`: `'owner'` / `'co-writer'`, carrying `willow_*` paths `/works/{work_id}`).
- Broadcasts live SSE patches (`entity = "scratchpad"` + `entity = "work"`) and notifications to every active participant so the created Work appears immediately in the footer status for all collaborators and under **Profile -> Works**.

### 6. Explicit Mobile Footer Compactness (`style/main.css`, `crates/app/src/lib.rs`)
- Restrict `@media (max-width: 920px), (max-height: 520px) and (orientation: landscape)` `.exo-footer` layout into a rigid 3-column × 2-row CSS Grid (`~40–52px` height): `ExoNovel, from Exosystems` stacked above `support@exosystems.net` on the left, the centered upward language switcher spanning both rows, and `Privacy Policy` stacked above `Terms of Service` on the right with `clamp(9.5px, 2.55vw, 11.5px)` typography, leaving the desktop footer untouched.

## Consequences

- Two separate `did:peer` accounts (desktop + portrait mobile) receive real-time invitation alerts, accept in place, collaborate seamlessly in a clean paper Scratchpad with bounded responsive menus, per-collaborator blinking CRDT sync LEDs, icon-only role status (`CertificateOwnerIcon` / `EnvelopeClosedIcon`), and graduate drafts into shared **Works** without a single page reload.
- System group semantics, inviter email gating, and accessibility contrast/reduced-motion rules remain consistent across Web and native targets.
