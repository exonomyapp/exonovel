# 012. Live Loro Scratchpad, Built-In Collaborator/Reader Groups & Actionable Invites

Date: 2026-11-28
Status: Accepted (Active implementation across PostgreSQL, `loro 1.18.0`, Axum API, and Leptos WASM frontend)
Related: [002-005](../002-data/005-loro.md), [008-notify](008-notify.md), [009-live-ui](009-live-ui.md), [011-desk](011-desk.md)

## Context

The initial Desk scaffold (`011-desk`) shipped a client-only form for the Scratchpad that lacked real-time collaboration, `loro` CRDT backing, and editorial serenity for High School and University writers. Furthermore, user groups lacked standardized system roles distinguishing active writing collaborators from readership audiences, and notification items could not accept collaboration invitations directly in place.

HCI and CSCW research on collaborative writing underscores two requirements:
1. Writing surfaces must prioritize calm, editorial paper clarity over control-heavy form boxes (`Craft` / `Notion` / distraction-free prose patterns).
2. Presence and invitation workflows must use progressive disclosure—anchored to header controls and quiet footers—without interrupting flow state or breaking spatial context.

## Decision

### 1. Student-Centered Loro CRDT Scratchpad (`crates/app/src/scratchpad.rs`, `crates/server/src/scratchpad.rs`)
- **Paper Canvas Design**: Replace boxed form chrome with an editorial writing surface (`var(--surface)` card frame, hairline borders, quiet inline input-language selector chip, borderless serif title, spacious flowing document body, zero instructional clutter).
- **`loro` (`1.18.0`) Shared State**:
  - Back each Scratchpad with a persistent `loro::LoroDoc` containing `"title"` and `"body"` `LoroText` containers stored as compacted binary snapshots and incremental delta records in PostgreSQL (`scratchpads`, `scratchpad_collaborators`, `scratchpad_updates`), annotated with `willow_*` coordinates (`willow_namespace`, `willow_subspace`, `willow_path`, `willow_timestamp_us`).
  - Client WASM edits apply minimal character/UTF-16 range diffs via `LoroText::delete` + `LoroText::insert` -> `doc.commit()`, export incremental deltas (`ExportMode::updates(&server_vv)`), and synchronize via `POST /api/scratchpad/loro-sync`.
  - Incoming SSE `scratchpad` delta patches (`emit_live_patch` broadcast to owner and all active collaborators) import directly into the active client `LoroDoc` while preserving the local writer's cursor/selection offset, allowing two different `did:peer` accounts (for example laptop and phone) to watch document text evolve live without chat-style bubbles or overwrite collisions.
  - Because `pg_notify` enforces a `< 7500` byte ceiling (`crates/server/src/live.rs`), oversized deltas omit inline bytes and trigger an automatic `GET /api/scratchpad` state resync on the subscriber.

### 2. Top-Right Collaborators Chip Dropdown & Inside-Menu Invite Flow
- Anchor a chip-style **`Collaborators`** dropdown trigger in the top-right header of the Scratchpad section.
- Listing candidates displays active peers from the user's `Collaborators` group and registered writers (`did:peer` identities, never private emails/secrets).
- Selecting a collaborator expands the outgoing invite note composer and **`Send Invite`** action **directly inside the opened dropdown panel beneath that selected collaborator**—never below the trigger outside the dropdown.
- Display all current participants in the Scratchpad's own quiet **footer**, including pending invitees marked clearly with status **`invited`** and joined members as **`active`**, alongside subtle live typing awareness and save state.

### 3. Built-In System Groups (`Collaborators` & `Readers`) & Asymmetric Invite Rules (`crates/server/src/db.rs`, `crates/app/src/profile.rs`)
- Auto-provision two permanent personal system groups for every `did:peer` identity (on sign-in sync and idempotently on group/scratchpad reads), sorted ahead of custom groups:
  1. **`Collaborators`** (`group_kind = 'collaborators'`, `context_scope = 'collaboration'`) — surfaced in collaborative editing contexts such as Scratchpad.
  2. **`Readers`** (`group_kind = 'readers'`, `context_scope = 'readership'`) — surfaced in readership and access contexts.
- Enforce asymmetric group invite rules on both invite creation/claim and Scratchpad invitations:
  - **Collaborate -> Readers Auto-Inclusion**: Inviting a writer to **`Collaborators`** (via `Groups & Invites` or Scratchpad invite acceptance) automatically adds them to the inviter's **`Readers`** group as well.
  - **Readers Invite Multi-Group Selection**: Inviting via **`Readers`** in `Groups & Invites` presents checkboxes to optionally include additional groups on the invitation (`invites.extra_group_ids`), with **`Collaborators` pinned at the top** of the checkbox list.

### 4. Actionable Live Invite Notifications (`crates/server/src/notify.rs`, `crates/app/src/lib.rs`)
- Extend `notifications` with `meta_json JSONB NOT NULL DEFAULT '{}'::jsonb` (`NotificationItem::meta_json`) so `kind = 'scratchpad_invite'` carries `{ scratchpadId, inviteId, inviterDid, inviterName, note, inviteStatus }`.
- Render an embedded **`Accept`** button directly inside pending `scratchpad_invite` notification items with modest ADR `009-live-ui` live arrival animation.
- Clicking **`Accept`** invokes `POST /api/scratchpad/accept`, atomically activating collaboration membership, enforcing `Collaborators` + `Readers` group membership, flagging the notification **`is_read = true`** and `inviteStatus = 'accepted'`, broadcasting live SSE updates to both host and invitee, and navigating the invitee directly to their Desk/Scratchpad opened to the live collaborative Loro document.

### 5. Promoting an Agreed Scratchpad to a Shared `Work` Object
- Include an understated action button (**`Create Work`**) inside the Scratchpad footer **exclusively for the inviting user (`owner_did`)** once collaborators agree to turn their draft into a dedicated story work; non-owner collaborators do not see this button, and `POST /api/scratchpad/create-work` enforces `owner_did == caller_did` server-side (`403 Forbidden` otherwise).
- Invoking `POST /api/scratchpad/create-work` snapshots the Scratchpad's live `loro::LoroDoc` (`title`, `body`, compacted Loro binary) into a persistent `works` record linked to all active Scratchpad collaborators via `work_collaborators` (`role`: `'owner'` / `'co-writer'`, carrying `willow_*` paths `/works/{work_id}`).
- Broadcasts live SSE patches (`entity = "scratchpad"` + `entity = "work"`) and notifications to every active participant so the created Work appears immediately in the footer status for all collaborators and under **Profile -> Works**.

### 6. Explicit Mobile Footer Compactness (`style/main.css`)
- Restrict `@media (max-width: 768px)` `.exo-footer` layout into a tight two-row grid (`<= 64px` total height) placing `ExoNovel, from Exosystems` and the compact language trigger on row 1 and legal/contact links cleanly aligned across row 2 without altering desktop footer proportions.

## Consequences

- Two separate `did:peer` accounts (desktop + phone) can collaborate live in a true CRDT Scratchpad within seconds, from picking a collaborator in the top-right chip dropdown to one-click notification acceptance, synchronized real-time drafting, and seamless graduation into a shared **Work**.
- System group semantics remain clear across collaboration vs. readership workflows while honoring `willow_*` portability conventions.

