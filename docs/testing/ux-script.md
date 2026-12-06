# Human UX & DB Verification Script (`journal8.online` Student Exchange World)

> **Owner Editing Note**: Edit, reorder, or expand steps below in **Sync Console -> Memory Tooling -> Indexed Docs** (`docs/testing/ux-script.md`). Features implemented and verifiable in the current Rust + Leptos codebase are marked `[READY]`; upcoming world-simulation capabilities are queued under `[PLANNED]`.

## Purpose

Every test run walks the 8 Student Exchange protagonists from `docs/testing/world-cast.md`—strictly spanning **only `USA`, `Palestine`, `Israel`, `Ukraine`, `Russia`, `China`, `Iran`, and `Nigeria`** via four reciprocal bedroom swaps (`1 <-> 5`, `2 <-> 3`, `6 <-> 7`, `4 <-> 8`)—through ExoNovel's workflow toward launching **`journal8.online`**, verifying 3-way harmony after GitHub Actions green deployment (`https://exonovel.exosystems.net` matching `gitSha == main`):
1. **UI Layer**: Visible DOM, Leptos `<Show>`/`<For>` stability across interactions, mobile & desktop stacking, RTL/LTR rendering, zero frozen controls.
2. **Reactive State Layer**: `Owner`-tree scoping (`OwnerScope`, `DebounceTimer`, `AbortController`), `identity_epoch` fencing, active `@Persona`, and root `LiveSyncState` SSE surviving Desk <-> Dear World <-> Profile <-> Preferences <-> Docs switches.
3. **PostgreSQL / Neon Layer**: Correct `did:peer:4` row ownership, `NOBYPASSRLS` isolation, `device_sessions`, `user_profiles`, `user_personas`, `scratchpads`, `scratchpad_updates`, `notifications`, `works`, and `groups`.

---

## Incremental Test Assignments (Current Mature Features — `[READY]`)

### Step 1 — Multi-Account Device Switching (`MEM-001`: `1 <-> 5` Exchange Anchor & Navigation Resilience)
- **Cast Assigned**: **Maya Vance** (`1`, `USA -> Russia`, Account A), **Tariq Darwish** (`2`, `Palestine -> Israel`, Account B), **Ilya Morozov** (`5`, `Russia -> USA`, Account C).
- **Preconditions**: All three accounts signed in on one browser via **Add Account** (`exo_device_accounts_v2`), representing Maya & Ilya coordinating the `1 <-> 5` Student Exchange invitation alongside Tariq's `2 <-> 3` swap.
- **Scripted Actions**:
  1. On **Desk**, use the Scratchpad workspace switcher dropdown to alternate between `journal8.online · Front Page Dispatch` and a second notebook.
  2. Navigate across **Desk -> Dear World -> Profile -> Preferences -> Docs & ADRs** and back to **Desk**.
  3. Open the top-right Avatar chip menu and switch repeatedly: `Maya -> Tariq -> Ilya -> Maya`.
  4. Immediately reload (`F5`) while active as **Ilya**.
- **Expected Harmony**:
  - **UI**: Remembered-account `<For>` rows preserve DOM identity during click; menu closes cleanly; active checkmark matches selected user; notification bell updates per swapped tenant cleanly; Scratchpad loads active document without collapsing to phantom `0`.
  - **State**: Root `<For each=active_tenant_slot>` disposes the prior tenant `Owner` cleanly, aborting in-flight fetches (`OwnerScope::abort_and_reset`) and bumping `identity_epoch` without disturbing root SSE across Desk <-> Dear World hops.
  - **Neon DB**: `device_sessions` current slot tracks active `did_peer:4`; all authenticated calls carry matching `X-Expected-Did`.

### Step 2 — `@Persona` Pen-Name Switching & Attribution Separation (`MEM-005`)
- **Cast Assigned**: **Dara Shirazi** (`7`, `Iran -> China`, `@Dara S.` <-> `@Lantern Margin`), **Maya Vance** (`1`, `USA -> Russia`, `@Maya Vance` <-> `@Lakefront Dispatch`).
- **Scripted Actions**:
  1. Open **Profile -> Personas** and confirm separate `did:peer:4` persona identifiers, handles, and avatars under the same `owner_did`.
  2. From the brand-adjacent top-left `@Persona` menu, switch `@Dara S.` -> `@Lantern Margin`.
  3. Switch back from **Profile -> Personas -> Use** without leaving or reloading the session.
- **Expected Harmony**:
  - **UI**: Top-left chip displays `@Lantern Margin`; top-right Avatar chip retains primary owner identity (`Dara Shirazi`).
  - **State**: `user.active_persona` updates reactively inside `<For>` without tearing down `ScratchpadEditor` or `LiveSyncState`.
  - **Neon DB**: `user_profiles.active_persona_did` updates to `@Lantern Margin`; `exo_prevent_persona_owner_change` trigger protects `owner_did`.

### Step 3 — Live `journal8.online` Loro CRDT Co-Authoring & RTL/LTR Dual Cursors (`MEM-002`)
- **Cast Assigned**: **Maya Vance** (`1`, `USA -> Russia`, Owner), **Tariq Darwish** (`2`, `Palestine -> Israel`, Collaborator writing `ar`), **Noam Shalev** (`3`, `Israel -> Palestine`, Collaborator writing `en`/`he`).
- **Scripted Actions**:
  1. **Maya** opens `journal8.online · Front Page Dispatch` on **Desk**, clicks **Members -> Invite...**, selects **Tariq** and **Noam** with both `Readers` and `Collaborators` checked, adds note `"Swap homes check: Kazan, Haifa, Ramallah — date everything."`, and sends.
  2. **Tariq** and **Noam** accept via Bell Notification **Accept** or **Profile -> Groups & Invites -> Accept & Open**.
  3. In concurrent windows, **Tariq** picks `ar` (`RTL`) in the bottom-left Writing Input picker and enters Sitti Salma & Yael Shalev rooftop notes from Haifa; **Noam** enters Ramallah cistern notes simultaneously in LTR `en`.
- **Expected Harmony**:
  - **UI**: Owner holds `#047857` green cursor/LED while Tariq and Noam hold distinct non-green colors; typing pills decay smoothly after pause; RTL paragraphs format cleanly inside the sheet.
  - **State**: `DebounceTimer` + `OwnerScope` timers cancel cleanly on document switch or account swap (`close_and_clear`), leaving zero dangling presence cursors.
  - **Neon DB**: `scratchpad_collaborators` stores `role='collaborator', status='active'`; `scratchpad_updates` attributes `author_did` and `author_persona_did`.

### Step 4 — `Reader` Proofing Enforcement & RLS Isolation (`MEM-003`: Swap `4 <-> 8` vs `5`)
- **Cast Assigned**: **Olena Kovalenko** (`4`, `Ukraine -> Nigeria`, Owner), **Chidi Okafor** (`8`, `Nigeria -> Ukraine`, Collaborator), **Ilya Morozov** (`5`, `Russia -> USA`, `Reader` only), **Noam Shalev** (`3`, uninvited outsider).
- **Scripted Actions**:
  1. **Olena** creates `"journal8.online · Grid & Fuel Ledger"`, adds **Chidi** as `Collaborator`, and invites **Ilya** with **`Readers` checked** and **`Collaborators` unchecked**.
  2. **Ilya** accepts via **Profile -> Groups & Invites -> Accept & Open** and opens the draft on **Desk**.
- **Expected Harmony**:
  - **UI**: Title shows `"Reading Olena Kovalenko - journal8.online · Grid & Fuel Ledger"` with `Read-only` badge, locked inputs, and hidden **Invite...** / **Create Work** actions.
  - **State**: Local keystrokes never dispatch `POST /api/scratchpad/loro-sync`.
  - **Neon DB**: `exo_can_edit_scratchpad` returns `false` for **Ilya** (`403` on forged sync), and `exo_can_view_scratchpad` returns `false` for uninvited **Noam** (`NOBYPASSRLS` role `exonovel_app`).

### Step 5 — Graduating Dispatches into `journal8.online` Works & Exchange Groups (`MEM-004`)
- **Cast Assigned**: **Mei-Ling Chen** (`6`, `China -> Iran`, `zh-Hans` / `en`), **Dara Shirazi** (`7`, `Iran -> China`, `fa` / `en`).
- **Scripted Actions**:
  1. **Mei-Ling** sets UI language to `en` and Writing Input to `zh-Hans` in **Preferences -> Appearance & Languages**, pinning both.
  2. On **Desk**, **Mei-Ling** opens `"Airspace & Night Shift"` (co-written with Dara in Shiraz/Chengdu) and clicks **Create ▾ -> Articles & Nonfiction**.
  3. **Dara** creates custom circle group `"Chengdu-Shiraz Exchange"` under **Profile -> Groups & Invites**, includes `"Collaborators"` via **Readers -> Invite to Readers**, and generates an invite link preview.
- **Expected Harmony**:
  - **UI**: Split **Create ▾** promotes to `"Work: Airspace & Night Shift"` badge without profile refetch storms; invite preview renders Dara's inline avatar and custom group tag.
  - **State**: `PreferencesView` and `ProfileView` `last_tenant_did` `Effect` guards avoid redundant GET bursts on single-field profile patches.
  - **Neon DB**: `works` + `work_collaborators` persist `source_scratchpad_id`; `groups.extra_group_ids` stores deterministic `willow_*` paths.

### Step 6 — Account Email Locks, Root `Dear World` Cache & Mobile Viewport Parity (`MEM-006`)
- **Cast Assigned**: **Dara Shirazi** (`7`, `Iran -> China`, credential account) vs. **Maya Vance** (`1`, `USA -> Russia`, Google SSO account), verified on Desktop (`1280x800`) and Mobile (`390x844`).
- **Scripted Actions**:
  1. Open **Profile / Preferences** email controls for **Maya** (SSO) vs. **Dara** (credential).
  2. Switch between **Maya** and **Dara** while reading **Dear World** chapters, and verify top navbar dropdown stacking above `.exo-footer` on mobile `390x844`.
- **Expected Harmony**:
  - **UI**: Email field is locked read-only for Google SSO **Maya** and editable for credential **Dara**; **Live** dot sits inline right of **Desk** inside mobile navigation; menus paint cleanly above footer.
  - **State**: Root `DearWorldCache` keeps chapters mounted cleanly across tenant switches without refetching unconditionally.
  - **Neon DB**: Server `compute_email_editable` blocks forged SSO email updates (`403 Forbidden`).

---

## Upcoming World & Publication Capabilities (`[PLANNED]`)

Add incrementally above once backend schemas and UI views land:
1. **Persistent Sims-Like Household & Memory Tables (`ADR 003-002`, `ADR 011`)**: First-class PostgreSQL entities for `Characters`, `Plots`, `Timelines`, `Themes`, and NPC household state (`MEM-001..MEM-006`) across all 8 exchange homes.
2. **In-Character Exchange Letters & Persistent Dialogue History**: Threaded conversations linking exchange teens with host families (`Marina`, `Caleb`, `Yael`, `Sitti Salma`, `Parisa`, `Uncle Chen`, `Amaka`, `Bohdan`) persisted in PostgreSQL so characters remember promises and contradictions.
3. **`journal8.online` Public Family Newspaper Edition & Paywalls (`ADR 004`)**: Multi-byline newspaper assembly, issue archiving, and Tier 1 reader support (`Stripe Connect`, `dLocal`, `Reown AppKit`).
4. **Resilient Offline `willow25` + `iroh` Sync (`ADR 002-002`)**: Native desktop and mobile P2P draft reconciliation when home-country blackouts interrupt connectivity.
