# Human UX & DB Verification Script (`"The Indelibles"` & `journal8.online` World)

> **Owner Editing Note**: Edit, reorder, or expand steps below in **Sync Console -> Memory Tooling -> Indexed Docs** (`docs/testing/ux-script.md`). Features implemented and verifiable in the current Rust + Leptos codebase are marked `[READY]`; upcoming world-simulation capabilities are queued under `[PLANNED]`.

## Purpose

Every test run walks the 8 protagonists from `docs/testing/world-cast.md`—strictly spanning **only `USA`, `Palestine`, `Israel`, `Ukraine`, `Russia`, `China`, `Iran`, and `Mali` (Gao)** via four reciprocal bedroom swaps (`1 <-> 5`, `2 <-> 3`, `6 <-> 7`, `4 <-> 8`)—from **`"The Indelibles"`** campaign invitation through their **1-week cultural immersion**, daily news/social-media **Co-diary** with **preserved local static source snapshots**, and the **2+2 all-8 group workflow** (2 groups created by **Olena** and 2 by **Tariq**, each pairing a Research/Fact-Verification group with a Consensus-Creation group where **6 act as Collaborators and 2 sit strictly as Readers**) toward launching **`journal8.online`**:
1. **UI Layer**: Visible DOM, Leptos `<Show>`/`<For>` stability across interactions, mobile & desktop stacking, RTL/LTR rendering, fullscreen toggle parity, and zero frozen controls.
2. **Reactive State Layer**: `Owner`-tree scoping (`OwnerScope`, `DebounceTimer`, `AbortController`), `identity_epoch` fencing, active `@Persona` attribution, and root `LiveSyncState` SSE surviving Desk <-> Dear World <-> Profile <-> Preferences <-> Docs switches.
3. **PostgreSQL / Neon & Willow-Ready Layer**: Correct `did:peer:4` row ownership, `NOBYPASSRLS` isolation, `device_sessions`, `user_profiles`, `user_personas`, `scratchpads`, `scratchpad_updates`, `notifications`, `works`, and `groups` structured with deterministic `willow_*` P2P coordinates.

---

## Incremental Test Assignments (Current Mature Features — `[READY]`)

### Step 1 — Multi-Account Device Switching (`MEM-001`: `"The Indelibles"` Swap Anchor & Navigation Resilience)
- **Cast Assigned**: **Maya Vance** (`1`, `USA -> Russia`, Account A), **Tariq Darwish** (`2`, `Palestine -> Israel`, Account B), **Ilya Morozov** (`5`, `Russia -> USA`, Account C).
- **Preconditions**: All three accounts signed in on one browser via **Add Account** (`exo_device_accounts_v2`), representing **Ilya** opening `"The Indelibles"` campaign email and nominating **Maya** (`1 <-> 5`) while **Tariq** coordinates `2 <-> 3` and initiates his two all-8 groups.
- **Scripted Actions**:
  1. On **Desk**, use the Scratchpad workspace switcher dropdown to alternate between `journal8 · Consensus Desk (Tariq)` and a personal Co-diary notebook.
  2. Navigate across **Desk -> Dear World -> Profile -> Preferences -> Docs & ADRs** and back to **Desk**.
  3. Open the top-right Avatar chip menu and switch repeatedly: `Maya -> Tariq -> Ilya -> Maya`.
  4. Immediately reload (`F5`) while active as **Ilya**.
- **Expected Harmony**:
  - **UI**: Remembered-account `<For>` rows preserve DOM identity during click; menu closes cleanly; active checkmark matches selected user; notification bell updates per swapped tenant cleanly; Scratchpad loads active document without collapsing to phantom `0`.
  - **State**: Root `<For each=active_tenant_slot>` disposes the prior tenant `Owner` cleanly, aborting in-flight fetches (`OwnerScope::abort_and_reset`) and bumping `identity_epoch` without disturbing root SSE across Desk <-> Dear World hops.
  - **Neon DB**: `device_sessions` current slot tracks active `did_peer:4`; all authenticated calls carry matching `X-Expected-Did`.

### Step 2 — `@Persona` Distribution (`1×2 + 4×1 + 3×0`) & Attribution Separation (`MEM-002`)
- **Cast Assigned**:
  - **Maya Vance** (`1`, `USA -> Russia` — the **1** writer with **+2 additional personas**: `@Maya Vance` <-> `@Lakefront Dispatch` <-> `@Kazan Kitchen Notes`),
  - **Dara Shirazi** (`7`, `Iran -> China` — one of the **4** writers with **+1 additional persona**: `@Dara S.` <-> `@Lantern Margin`, alongside **Tariq**, **Noam**, and **Olena**),
  - **Moussa Maïga** (`8`, `Mali -> Ukraine` — one of the **3** primary-only writers with **0 additional personas**: `@Moussa M.`, alongside **Ilya** and **Mei-Ling**).
- **Scripted Actions**:
  1. Open **Profile -> Personas** for **Maya**, **Dara**, and **Moussa**, confirming exact persona counts (`3`, `2`, `1` total active handles respectively) with distinct `did:peer:4` keys under each `owner_did`.
  2. From the brand-adjacent top-left `@Persona` menu, switch **Maya** from `@Maya Vance` -> `@Kazan Kitchen Notes` (1-week Kazan immersion entries) and **Dara** from `@Dara S.` -> `@Lantern Margin`.
  3. Switch back via **Profile -> Personas -> Use** without leaving or reloading the session.
- **Expected Harmony**:
  - **UI**: Top-left chip updates to the selected `@Persona`; top-right Avatar chip retains primary owner identity (`Maya Vance` / `Dara Shirazi`).
  - **State**: `user.active_persona` updates reactively inside `<For>` without tearing down `ScratchpadEditor` or `LiveSyncState`.
  - **Neon DB**: `user_profiles.active_persona_did` updates cleanly; `exo_prevent_persona_owner_change` trigger protects `owner_did`.

### Step 3 — Tariq's Consensus Group Live Co-Authoring & RTL/LTR Dual Cursors (`MEM-003`: `2+2` Group 4)
- **Cast Assigned**: **Tariq Darwish** (`2`, `Palestine -> Israel`, Group Owner writing `ar`), **Maya Vance** (`1`, `USA -> Russia`, Collaborator writing `en`), **Noam Shalev** (`3`, `Israel -> Palestine`, Collaborator writing `en`/`he`), **Moussa Maïga** (`8`, `Mali -> Ukraine`, scoped strictly as one of the **2 Readers** alongside **Ilya** (`5`)).
- **Scripted Actions**:
  1. **Tariq** opens `journal8 · Consensus Desk (Tariq)` on **Desk**, clicks **Members -> Invite...**, includes the 6 active **Collaborators** (`Maya`, `Tariq`, `Noam`, `Olena`, `Mei-Ling`, `Dara`) with `Collaborators` checked and invites the 2 **Readers** (`Ilya`, `Moussa`) with `Readers` checked and `Collaborators` unchecked, adding the note `"1-week immersion done -> Consensus Co-diary (no single veto), cite preserved news snapshots."`.
  2. **Maya**, **Noam**, and **Moussa** accept via Bell Notification **Accept** or **Profile -> Groups & Invites -> Accept & Open**.
  3. In concurrent windows, **Tariq** picks `ar` (`RTL`) in the bottom-left Writing Input picker and enters verified Haifa/Ramallah Co-diary notes; **Maya** and **Noam** co-edit simultaneously in `LTR` `en`/`he` while **Moussa** observes from Kharkiv as one of the group's 2 Readers.
- **Expected Harmony**:
  - **UI**: Group Owner **Tariq** holds `#047857` green cursor/LED while **Maya** and **Noam** hold distinct non-green colors; **Moussa** sees live updates in read-only Reader mode; typing pills decay smoothly after pause; RTL paragraphs format cleanly inside the sheet.
  - **State**: `DebounceTimer` + `OwnerScope` timers cancel cleanly on document switch or account swap (`close_and_clear`), leaving zero dangling presence cursors.
  - **Neon DB**: `scratchpad_collaborators` stores `role='collaborator'` for active writers and `role='reader'` for `Ilya`/`Moussa`; `scratchpad_updates` attributes `author_did` and `author_persona_did`.

### Step 4 — Olena's Research Verification Group, `Reader` Enforcement & RLS Isolation (`MEM-004`: `2+2` Group 1, Swap `4 <-> 8`)
- **Cast Assigned**: **Olena Kovalenko** (`4`, `Ukraine -> Mali`, Group Owner), **Moussa Maïga** (`8`, `Mali -> Ukraine`, active Collaborator writing `fr`/`en`), **Maya Vance** (`1`, `USA -> Russia`, scoped strictly as one of the **2 Readers** alongside **Dara (`7`)**). Also test an isolated private workspace unseen by uninvited accounts.
- **Scripted Actions**:
  1. **Olena** creates `"Indelibles · Research Desk (Olena)"` for fact verification against propaganda, adds **Moussa** (and the other 5 Research Collaborators) as `Collaborators`, and invites **Maya** and **Dara** strictly as the 2 **`Readers`** (`Readers` checked, `Collaborators` unchecked).
  2. **Maya** accepts via **Profile -> Groups & Invites -> Accept & Open** and opens the Research Desk on **Desk**.
  3. Meanwhile, verify an uninvited personal Co-diary draft owned by **Olena** (`"Gao Riverbend Solar & Grin Notes"`) cannot be fetched by uninvited account **Noam (`3`)**.
- **Expected Harmony**:
  - **UI**: Maya's Reader view displays `"Reading Olena Kovalenko - Indelibles · Research Desk (Olena)"` with `Read-only` badge, locked inputs, and hidden **Invite...** / **Create Work** actions; avatar-only Reader paragraph lists both `Readers` cleanly below Collaborators.
  - **State**: Local keystrokes from Maya or Dara never dispatch `POST /api/scratchpad/loro-sync`.
  - **Neon DB**: `exo_can_edit_scratchpad` returns `false` for **Maya** (`403` on forged sync), and `exo_can_view_scratchpad` returns `false` for **Noam** on Olena's private draft (`NOBYPASSRLS` role `exonovel_app`).

### Step 5 — Graduating Verified Consensus Dispatches to `journal8.online` & Willow-Ready Groups (`MEM-005`)
- **Cast Assigned**: **Mei-Ling Chen** (`6`, `China -> Iran`, `zh-Hans` / `en`, primary-only persona), **Dara Shirazi** (`7`, `Iran -> China`, `fa` / `en`, `@Lantern Margin`), **Olena Kovalenko** (`4`, `Ukraine -> Mali`).
- **Scripted Actions**:
  1. **Mei-Ling** sets UI language to `en` and Writing Input to `zh-Hans` in **Preferences -> Appearance & Languages**, pinning both.
  2. On **Desk**, **Dara** opens a verified consensus draft inside `journal8 · Consensus Desk (Tariq)` (`"Airspace & Night Shift"`) and clicks **Create ▾ -> Articles & Nonfiction**.
  3. **Olena** inspects both custom groups (`Indelibles · Research Desk (Olena)` and `journal8 · Consensus Desk (Olena)`) under **Profile -> Groups & Invites**, verifying deterministic `willow_*` path structures and invite links across all 8 members (6 Collaborators + 2 Readers).
- **Expected Harmony**:
  - **UI**: Split **Create ▾** promotes cleanly to `"Work: Airspace & Night Shift"` badge without profile refetch storms; invite preview renders owner's inline avatar and custom group tag.
  - **State**: `PreferencesView` and `ProfileView` `last_tenant_did` `Effect` guards avoid redundant GET bursts on single-field profile patches.
  - **Neon DB**: `works` + `work_collaborators` persist `source_scratchpad_id`; `groups` + `extra_group_ids` retain deterministic `willow_*` P2P coordinates.

### Step 6 — Account Email Locks, Root `Dear World` Cache, Fullscreen & Mobile Parity (`MEM-006`)
- **Cast Assigned**: **Dara Shirazi** (`7`, `Iran -> China`, credential account) vs. **Maya Vance** (`1`, `USA -> Russia`, Google SSO account), verified on Desktop (`1280x800`) and Mobile (`390x844`).
- **Scripted Actions**:
  1. Open **Profile / Preferences** email controls for **Maya** (SSO) vs. **Dara** (credential).
  2. Switch between **Maya** and **Dara** while reading **Dear World** chapters, verify header Fullscreen toggle beside Light/Dark appearance, and verify mobile navbar dropdown stacking above `.exo-footer` on `390x844`.
- **Expected Harmony**:
  - **UI**: Email field is locked read-only for Google SSO **Maya** and editable for credential **Dara**; **Live** dot sits inline right of **Desk** inside mobile navigation; menus paint cleanly above footer.
  - **State**: Root `DearWorldCache` keeps chapters mounted cleanly across tenant switches without refetching unconditionally.
  - **Neon DB**: Server `compute_email_editable` blocks forged SSO email updates (`403 Forbidden`).

---

## Upcoming World & Publication Capabilities (`[PLANNED]`)

Add incrementally above once backend schemas and UI views land:
1. **Preserved Local Static Source Snapshots (`cited_sources` / Content Provenance)**: Automatic capture and `did:peer:4`-bound archival of cited news articles and social media posts inside Co-diary entries so Research Desk fact verification never breaks on deleted or paywalled external URLs.
2. **AI Character Agents & Persistent World/NPC Memory (`ADR 003-002`, `ADR 011`)**: First-class PostgreSQL entities for `Characters`, `Plots`, `Timelines`, `Themes`, and origin/host household state (`Marina`, `Caleb`, `Yael`, `Sitti Salma`, `Parisa`, `Uncle Chen`, `Mariam Maïga`, `Bohdan Kovalenko`) powering AI character agents that act consistently from lived 1-week immersion and Co-diary history.
3. **2+2 Research -> Consensus Sign-Off & `journal8.online` Issue Assembly (`ADR 004`)**: Formal consensus workflow moving verified Group 1/3 findings through Group 2/4 no-veto consensus publishing into multi-byline `journal8.online` editions and Tier 1 reader support (`Stripe Connect`, `dLocal`, `Reown AppKit`).
4. **Willow-Detached Offline `willow25` + `iroh` Group Rooms (`ADR 002-002`)**: Direct export/sync of all four all-8 groups (`Indelibles` Research + `journal8` Consensus chats and Co-diary rooms) onto peer-to-peer `willow25` + `iroh` storage during blackouts or censorship events.
