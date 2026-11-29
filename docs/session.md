# ExoNovel — Active Development & Open Work (`session.md`)

> **Shared Multi-Author Coordination Notice (`exonomyapp/exonovel`)**:
> - Multiple AI Studio accounts and author sessions sync with `exonomyapp/exonovel@main` (`crates/`, `style/`, `assets/`, `.github/`, `docs/`, and the shared `Sync Console`).
> - **Author Session Attribution**: Because `docs/session.md` is shared across collaborators, every session must track its active changes and notes inside a clearly attributed section identified by the account's email address (e.g., `exonomyapp@gmail.com`, `thalperi@gmail.com`, `tamiroslaw@gmail.com`). Collaborators from other accounts should add or update their own `<email>` subsection rather than overwriting another session's work in progress.
> - **Retention Policy (`AGENTS.md` Rule #4)**: Never delete or cycle out documented history from `docs/session.md` even after work is complete—only the owner may authorize removing history.

---

## 1. Shared Architectural & Build Boundaries (`exonomyapp/exonovel`)

- **Target Application (`crates/server` + `crates/app` WASM)**: Production (`https://exonovel.exosystems.net`) runs solely as the compiled Rust + Leptos WebAssembly application (`006-stack.md`). Preview verification runs against the deployed live system rather than any prototype server.
- **Author Sovereignty & Willow Parity**: Author `did:peer` identities, multiple Personas, comments, and paywalled entitlements stay owned by their creator, with PostgreSQL `willow_*` coordinates aligned to `willow25` + `iroh` portability (`002-data/002-iroh.md`).
- **4 GB Preview Container Boundary**: Perform static Rust/Fluent/CSS audits locally without running `rustc` or `cargo` locally; full `cargo check`, `cargo test`, and `cargo leptos build --release` run in GitHub Actions after push (`AGENTS.md` Rule 12).

---

## 2. Recent Verified Commits on `exonomyapp/exonovel@main`

- **`e47c10fa` (2026-11-28)** — `feat(app,docs): add Dear World guides, Desk proposal, in-app pickers, unified Profile/Preferences split nav, and Sync Console parity`: Pushed cleanly via Sync Console; GitHub Actions `Build & Package ExoNovel (Leptos 0.8)` failed on `crates/app` `E0507` (`cur` moved into `move ||` inside `.map(|g| ...)` in `DearWorldGuidesView`).
- **`f4eb01a4` (2026-11-28)** — `feat(sync-console): segregate into sync-console/ with live SSE, health check, inline logs & line diffs`: Segregated the Sync Console into `sync-console/`, added live website health checks, ETag SSE updates, inline CI logs, scrypt passcode hardening, line-by-line diff viewer, `Cargo.lock` protection, multi-line commit box, and Standard Merge.
- **`7ce158d4` (2026-11-27)** — `chore: update 14 file(s) and remove 56 file(s)`: Removed the superseded root TypeScript docs prototype and 56 obsolete assets/files in favor of the Sync Console workspace.
- **`60f3f167` (2026-11-27)** — `fix(deploy): package Leptos hash.txt and verify SSR root route`: Fixed `.github/workflows/deploy.yml` to locate `hash.txt` beside the compiled server binary, require non-empty `deploy/hash.txt`, and verify HTTP `200` on `/` SSR output after deploy.
- **`28ec5cf1` (2026-11-26)** — `fix(ui,build): enable asset file hashing, themed mobile card dropdown & hero scaling`: Enabled `hash-files = true`, `<HashedStylesheet>`, HTML `no-cache` headers, custom themed mobile card dropdown in `crates/app/src/lib.rs`, and hero font scaling in `style/main.css`.
- **`b69ce5cf` (2026-11-26)** — `feat(home): refine hero layout, 4 educational cards, 3 sync modes & mobile logo`: Updated homepage copy, 4 educational panels, 3 sync modes (`Free` / `Monthly` / `Annual`), 3-row hero structure, and `45px` mobile logo height.
- **`a39b9949` (2026-11-26)** — `fix(style): restore mobile navbar logo size to 30px`: Scoped mobile navbar logo sizing inside `@media (max-width: 768px)` back to `30px` while keeping desktop `.navbar-logo` at 2x (`clamp(64px, 7.2vw, 80px)`).
- **`bf21f6f0` (2026-11-26)** — `feat(home): refine homepage copy, remove nav links, and double navbar logo`: Removed `Overview` and `Formats` links from the unauthenticated navbar, doubled desktop navbar logo size, and synced EN/DE/PL copy.
- **`91ebb436` (2026-11-26)** — `fix(app): clone chip_name before view! move in user chip`: Resolved Leptos closure move ownership compile error in the authenticated user chip.
- **`b760907b` (2026-11-26)** — `docs: rename Settings to Preferences in ADRs`: Aligned ADR terminology with `Preferences`.
- **`e057269c` & `1b35a5aa` (2026-11-26)** — CI diagnostic logging and Google Drive auth/session alignment.

---

## 3. Active Work & Staged Changes by Author Session

### Author Session: `exonomyapp@gmail.com` (AI Studio Workspace)
*Scope: Core ExoNovel Rust/Leptos product work (`crates/`, `style/`, `docs/`, `AGENTS.md`) plus pulling and configuring the segregated `Sync Console` in this workspace.*

1. **"Dear World" Beginner User Guides (`010-dear-world`, `/dear-world`, `GET /api/guides`, `GET /api/guides/{slug}`)**:
   - Added 4 warm, seasoned-author starter chapters across English (`docs/guides/`), German (`docs/i18n/de/guides/`), and Polish (`docs/i18n/pl/guides/`) tailored for High School and University writers learning how to use ExoNovel.
   - Stored guides in PostgreSQL (`dear_world_guides` and `dear_world_guide_translations`) seeded automatically on server startup (`crates/server/src/guides.rs`) with `willow_*` coordinates ready for future `willow25` synchronization while `willow25` remains deferred.
   - Made **Dear World** publicly readable without sign-in and accessible from a single top-navbar entry point on desktop and mobile (removed duplicate links from Desk and footer).
2. **Navbar, Writer's "Desk", Fixed Footer & Language Switcher (`crates/app/src/lib.rs`, `style/main.css`)**:
   - Removed all `"Home"` buttons across unauthenticated and authenticated headers; signed-in writers see **`Desk`** and **`Dear World`**, moved **`Live`** to the right of the user chip, and placed admin **`Docs & ADRs`** inside the user chip dropdown (desktop and mobile).
   - Merged the signed-in workspace into one cohesive Writer's **`Desk`** (`WorkspaceHomeView`) with a top-right truncated `did:peer` + copy button, 5 format starters, 4 Story Building Blocks cards, and an interactive session-only Quick Idea Scratchpad (`InputLocaleBar`).
   - Pinned `PublicFooter` cleanly to the bottom across scrolling pages showing **`ExoNovel, from Exosystems`** (with stealth hover button to `https://exosystems.net`), legal links, and an upward 29-language switcher removed from the top bar.
3. **In-App Custom Pickers (`ExoSelect`, `ExoFileButton`) (`crates/app/src/ui.rs`, `crates/app/src/{preferences,profile,connected_apps_ui,cms}.rs`)**:
   - Replaced all native OS `<select>` menus across `crates/` with theme-matched in-app `ExoSelect` dropdowns and `ExoFileButton` image triggers so browser/OS native pickers never interrupt the ExoNovel UI.
4. **Preferences Cleanup, Sync Clarification & 3-Tab Profile Commercial Split (`crates/app/src/{preferences,profile}.rs`, `crates/server/src/i18n.rs`, `docs/adr/`)**:
   - Removed `"Theme Appearance"` and `"Enable Mode 3..."` / `"Current tier:"` controls from Preferences; eliminated `"mode"` / `"modes"` / `"option"` wording across UI, EN/DE/PL `.ftl` packs, and EN/DE/PL ADRs (`002-data`, `002-002`, `004-pay`, `008-notify`, `009-live-ui`, `006-001`), clarifying that Web authoring, Device authoring, and automatic collaboration sync between co-writers across Web ↔ Device are free everywhere while only personal Web ↔ Device sync carries a fee.
   - Split the combined Profile tab into distinct **`Wallet`**, **`Paywalls`**, and **`Plans`** sections.
5. **Unified Non-Floating Resizable Navigation Across Profile & Preferences (`crates/app/src/{ui,profile,preferences,connected_apps_ui,models}.rs`, `crates/server/src/{db,main,i18n}.rs`, `style/main.css`, `Cargo.toml`, `002-data/004-db-prefs.md`)**:
   - Replaced Profile's horizontal underline tabs and Preferences' floating left sidebar card with one shared flush, non-floating GitHub-Settings-style layout (`ExoSettingsPage`, `ExoSettingsSplit`, `SettingsResizeCtl`) featuring grouped navigation, 16×16 stroke icons, quiet group headings, hairline dividers, active accent bar, and hairline-underlined right-pane section headings.
   - Added an interactive WAI-ARIA `role="separator"` vertical splitter supporting pointer drag and keyboard resize (`200px–420px`, RTL-aware), persisted per page with zero `localStorage` and zero legacy shared column (`settings_nav_width` dropped): `user_profiles.profile_nav_width` (`profileNavWidth`) for **Profile** and `user_profiles.preferences_nav_width` (`preferencesNavWidth`) for **Preferences**, synchronized in ADR `002-004` (EN/DE/PL) and EN/DE/PL Fluent packs.
6. **Proposed Writer's Desk ADR (`011-desk.md` EN/DE/PL)**:
   - Documented the Writer's Desk demo scaffold (`WorkspaceHomeView`)—covering the 5-format starter shelf, 4 Story Building Blocks cards (`Characters`, `Plots`, `Timelines`, `Themes`), and session-only Quick Idea Scratchpad (`InputLocaleBar`)—alongside open design interview questions awaiting owner review before PostgreSQL persistence or editors are added.
7. **Workspace Sync Console Migration & Multi-Author Reconciliation (`sync-console/`, `server.ts`, `index.html`, `vite.config.ts`, `tsconfig.json`, `workspace.md`, `.env.example`, `package.json`, `AGENTS.md`, `docs/session.md`, `.local/pending-commit.json`)**:
   - Pulled the segregated `Sync Console` from `exonomyapp/exonovel@main` (`f4eb01a4`), installed `ignore` and `node-diff3`, removed obsolete prototype directories/files (`server/`, `src/`, `neon.ts`, `firebase-applet-config.json`, `public/assets/exonovel-google-logo.png`) while preserving `public/assets/aistudio/`, seeded 141 `.aistudio/sync-base/` baseline snapshots against `main` (including `Cargo.toml`), pre-filled `.local/pending-commit.json`, reconciled `AGENTS.md` (EN/DE/PL) preserving both GitHub's Rules 9/19/20–22 and the owner's Rule 4 retention policy, merged `docs/session.md` cleanly across all collaborator sessions, and verified build, typecheck, and live `/api/health` in `sync-console` mode with both GitHub and passcode secrets active.
8. **CI Build Fix (`crates/app/src/lib.rs`), Project Skills System & English-Only Internal Docs Policy (`AGENTS.md`, `workspace.md`, `sync-console/server/githubSync.ts`, `.agents/skills/`)**:
   - Fixed `DearWorldGuidesView` closure capture ownership (`is_active` evaluated per chapter iteration before rendering).
   - Removed all 7 stale third-party Neon skills and `skills-lock.json` so external service work relies solely on live online documentation (`AGENTS.md` Rule 2).
   - Updated `AGENTS.md` Rule 18 so only the UI (`.ftl`) and publicly facing end-user documentation (including **Dear World** guides) are translated, keeping `AGENTS.md`, ADRs, skills, and all internal docs strictly in English, and removed translated `docs/i18n/{de,pl}/AGENTS.md`.
   - Added concise Rule 23 to `AGENTS.md` establishing the 3-tier Agent Skills documentation standard under `.agents/skills/`, standardized `.agents/skills/exonovel-rust-audit/SKILL.md`, and updated `workspace.md` and `sync-console/server/githubSync.ts` so `.agents/skills/` syncs cleanly across collaborator workspaces while keeping other `.agents/` internals and Python bytecode local.
   - Replaced the 4-quadrant status grid above `Latest GitHub Actions on main` in Sync Console with a single collapsible 4-row status panel (`Authenticated Account`, `Target Branch`, `Branch Protection`, `Live Website`) showing the vital TLDR bar when collapsed, persisted silently server-side via `/api/admin/github/ui-prefs` (`.local/ui-prefs.json`), fixed `Removed here` labeling for baseline-tracked deleted files, halved Sync Console perimeter padding, vertical spacing between stacked sections, and table row heights, kept the `Filter` checkbox active on `Select All`, and replaced native browser checkboxes with theme-matched custom checkboxes.
   - **Owner Retention Decision Noted**: Historical commit summaries in Section 2 remain retained in `docs/session.md` per owner direction.
   - **Open Checkpoint Awaiting Owner Reply**: Review Proposed ADR `011-desk.md` and the Desk demo implementation to decide which placeholder blocks to keep, simplify, or redesign before PostgreSQL wiring.

### Author Session: `tamiroslaw@gmail.com` (AI Studio Workspace)
*Scope: Sync Console clean segregation into `sync-console/` and feature/security upgrades prepared in that container.*

1. **Clean Segregation into `sync-console/` (`sync-console/`, `server.ts`, `index.html`, `vite.config.ts`, `workspace.md`)**:
   - Segregated the Sync Console backend (`sync-console/server/`) and frontend (`sync-console/src/`) out of the repository root so ExoNovel's Rust codebase (`crates/`, `style/`, `assets/`) remains untouched and unmixed, while keeping root `server.ts` as a 1-line launcher into `sync-console/server/index.ts`.
   - Classified legacy root `server/` and `src/` files as `Superseded on main` so they can be cleanly reviewed and removed when ready.
2. **AI-Studio-Only Restriction, Passcode Hardening & 7-Day Persistence (`sync-console/server/workspaceAuth.ts`, `sync-console/src/App.tsx`)**:
   - Restricted Sync Console web and API access strictly to AI Studio preview and loopback hosts (`requireAiStudioEnvironment`), returning HTTP `403` on external public hosts.
   - Added `scrypt` verification for `ADMIN_PASSCODE`, 5-attempt lockout rate limiting, persistent dual-secret 7-day session signing keys (`HttpOnly; Secure; SameSite=None; Partitioned` cookie + Bearer token), and `X-Requested-With: exonovel-sync` + allowed Origin checks on mutations.
3. **Live Website Probe, Intent Commit Box, Inline CI Logs, SSE Auto-Refresh, Line Diffs & `Cargo.lock` Safety (`sync-console/server/githubSync.ts`, `sync-console/server/githubMonitor.ts`, `sync-console/src/components/`)**:
   - Added live website health probing (`https://exonovel.exosystems.net/` and `/api/health`) directly on the Sync Console dashboard.
   - Added automatic SSE live updates via ETag (`If-None-Match`) GitHub polling (`/api/admin/github/events`) so pushes from any session update the open UI automatically.
   - Added expandable inline GitHub Actions summary and full failure logs on the dashboard without leaving the page.
   - Replaced the single-line commit input with a multi-line Commit Message `<textarea>` (4000-char cap) pre-filled from `.local/pending-commit.json` and cleared after push, plus an optional Pull Request Description `<textarea>`, while keeping Standard Merge (`merge_method: 'merge'`).
   - Added `LineDiffViewer.tsx` defaulting to color-coded line-by-line diffs (opened directly by clicking any file name or its `Diff` button) with `Changes Only` / `Show Full File` and `Side-by-Side` toggles.
   - Protected `Cargo.lock` from deletion and hid it from the workspace diff list (`REMOTE_MANAGED_HIDDEN_FILES`).
4. **Communication & Label Clarity (`AGENTS.md`, `sync-console/src/components/GitHubSyncPanel.tsx`)**:
   - Refined Rule 9 concisely to keep answers balanced at a project-manager level—focused on outcomes and real consequences rather than code mechanics or oversimplified basics.
   - Replaced location-only diff statuses with concise reconciliation labels (`Add to GitHub`, `Edited here`, `Both changed · merge`, `New on GitHub`, `Removed here`, `Deleted on GitHub`, and `Unused local` for obsolete local-only files) and excluded obsolete local files from push/cleanup selections (`canPush: category !== 'superseded'`).
   - Added baseline-backed detection for files deleted on GitHub by other sessions (`deleted_remote`): blocks accidental re-upload on push, removes unmodified local copies on pull, and resolves modified/deleted conflicts in Merge Review (`Delete Local File` / `Keep Local File`).
5. **Mobile Footer Fix, Dear World Split Parity, Built-In Collaborators/Readers Groups, & Paper-Centered Loro Scratchpad (`crates/`, `style/main.css`, `docs/`, `AGENTS.md`, `.agents/skills/exonovel-ui-craft/`)**:
   - **Rule 24 & UI Craft Skill**: Added `AGENTS.md` Rule 24 mandating cross-discipline preparation grounded in authoritative trade/scientific standards before authoring interfaces, and captured concise domain UI standards in `.agents/skills/exonovel-ui-craft/SKILL.md`.
   - **Mobile-Only Footer Grid (`<= 768px`)**: Compressed `.exo-footer` under `@media (max-width: 768px)` into a compact 2-row grid (`ExoNovel, from Exosystems` + language picker on row 1, legal/contact links inline across row 2) with matching `.exo-shell` bottom padding while leaving the desktop footer untouched (`AGENTS.md` Rule 22).
   - **Dear World GitHub-Settings Theme Parity**: Updated `DearWorldGuidesView` (`crates/app/src/lib.rs`, `crates/app/src/ui.rs`, `style/main.css`) to reuse `ExoSettingsPage` + `.exo-gh-header` + `ExoReactiveSettingsSplit`, and aligned Chapter 1 (`docs/guides/01-dear-world.md` + DE/PL + `docs/adr/010-dear-world.md`) with GitHub Docs *Hello World*.
   - **Built-In `Collaborators` & `Readers` Groups + Asymmetric Invites (`crates/server/src/{db,main}.rs`, `crates/app/src/profile.rs`)**: Auto-provisioned `Collaborators` (`collaboration` context) and `Readers` (`readership` context) per `did:peer`; inviting to Collaborate automatically adds `Readers` membership, while inviting to `Readers` displays checkboxes (with `Collaborators` first) to include additional groups.
   - **Live Loro CRDT Scratchpad & Owner-Only Work Creation (`crates/server/src/{scratchpad,notify,i18n,main}.rs`, `crates/app/src/{scratchpad,models,profile,lib}.rs`, `docs/adr/{008-notify,011-desk,012-scratchpad}.md`)**: Wired `loro = "1.18"` across server and WASM, replaced the boxed scratchpad form with a paper-centered shared editor featuring inline language selection, top-right `Collaborators` dropdown with an inside-menu invite note form beneath the selected writer, quiet participant footer (`owner`/`active`/`invited`), embedded `Accept` button inside live `scratchpad_invite` notifications that flags read + accepted and navigates straight to the shared Scratchpad, and owner-only `Create Work` promotion (`403` enforced server-side for non-owners) publishing collaborative `works` into `Profile -> Works`. All static checks passed (`audit.py`, zero `target/`); awaiting Sync Console push to run `cargo check` / `cargo test` / `cargo leptos build --release` in GitHub Actions.

### Author Session: `thalperi@gmail.com` (AI Studio Workspace)
*Scope: Both `exonomyapp/exonovel` product changes and shared `Sync Console` tooling authored from that account.*

1. **`exonomyapp/exonovel` App, CI, `AGENTS.md` & `docs/session.md` Reconciliation (`crates/`, `style/`, `assets/`, `.github/`, `docs/`, `AGENTS.md`)**:
   - Pulled `.github/workflows/deploy.yml` (`60f3f167`) into that workspace and seeded `.aistudio/sync-base/` baselines against `main`.
2. **Bidirectional 3-Way Merge (`node-diff3`), Selective Sync & Selection `Filter` (`server/syncMerge.ts`, `server/githubSync.ts`, `server.ts`, `src/components/GitHubSyncPanel.tsx`)**:
   - Added `.aistudio/sync-base/` SHA-256-keyed per-file baseline snapshot tracking and `node-diff3` `mergeDigIn` three-way text merging protecting both Pull and Push, plus inline Merge Review resolution.
3. **`.gitignore`-Driven Visibility & Live File Filter (`server/githubSync.ts`, `server.ts`, `src/components/GitHubSyncPanel.tsx`)**:
   - Evaluates active workspace diffs against `.gitignore` (`ignore` parser) with locked safety rules, per-file `Ignore` / `Unignore`, and debounced live file filtering.
4. **Header Toolbar, Render-Loop Fix & Persistent Unlock Session (`src/App.tsx`, `server/workspaceAuth.ts`, `workspace.md`)**:
   - Moved `Refresh Diff` to the sticky header and persisted the 7-day `exonovel_ws_session` unlock cookie across server restarts.
5. **Commit Audit (`7ce158d4`), `99890fac` Full Workspace Sync-Down & Symmetric `Pushable`/`Pullable` Gating (`sync-console/server/githubSync.ts`, `sync-console/src/components/GitHubSyncPanel.tsx`)**:
   - Verified `7ce158d4` pushed only `14` valid Sync Console/doc/workspace files and retired `56` obsolete TypeScript prototype/asset files cleanly with zero impact to Rust crates, ADRs, or CI.
   - Synced all `72` updates from `exonomyapp/exonovel@main` (`99890fac`), removed the `10` retired pre-segregation root `server/`/`src/`/`skills-lock.json`/translated `AGENTS.md` files plus `7` retired local Neon skill folders, and seeded `164` `.aistudio/sync-base/` baselines.
   - Added `localUpdatedSinceBase` diff state and symmetric push/pull gating: `Pushable` selects strictly locally added (`Add to GitHub`) or locally edited (`Edited here`) files, while `Pullable` and `Pull & Merge` count only entries with incoming or reconcilable GitHub changes (`New on GitHub`, `Updated on GitHub`, `Both changed · merge`, `Differs · review`, and `Deleted on GitHub`)—keeping `Pull & Merge (0)` disabled when GitHub matches baseline and cleanly fast-forwarding untouched text and binary files on pull.
6. **`f810d112` CI Build Unblock & Tab Validation Alignment (`crates/app/src/scratchpad.rs`, `crates/server/src/db.rs`)**:
   - Inspected `ExoNovel CI Failure Diagnostic` on `f810d112` (`Build & Package ExoNovel (Leptos 0.8)`) and resolved `error[E0282]: type annotations needed` at `crates/app/src/scratchpad.rs:516` by explicitly annotating `next_id: String` (and `next_loc: String`) in the `ExoSelect` `Callback::new` closures and dropping the redundant `.clone()`.
   - Completed full static audit across `crates/app` and `crates/server` (`ssr`, `wasm32` `hydrate`, `loro 1.19.1` WASM parity, `.ftl` localization keys, and `.agents/skills/exonovel-rust-audit/scripts/audit.py`), and added `"guides"` to `last_active_tab` validation in `crates/server/src/db.rs` to match `DearWorldGuidesView`.
7. **Sync Console Neon Persistence, Language Shortlist Restoration & Modular Split-Nav ADRs (`sync-console/`, `crates/app/src/{preferences,profile}.rs`, `docs/adr/`, `workspace.md`)**:
   - **Sync Console Isolated Neon Table (`sync_console.settings`)**: Created `sync-console/server/neonDb.ts` (resolving PostgreSQL connections via `DATABASE_URL` or `NEON_API_KEY` against project `curly-pine-66858617` / `production`), provisioned `sync_console.settings`, auto-migrated and retired `.local/ui-prefs.json`, removed all browser `localStorage` theme persistence from `sync-console/src/App.tsx`, and added `/api/workspace/ui-prefs` (`GET`/`PATCH` with CSRF check) alongside `/api/admin/github/ui-prefs`.
   - **Language Shortlist UI Restoration & Immediate Sync Fix (`crates/app/src/{preferences,profile}.rs`)**: Restored multi-select Personal Quick-Switch Language chips (Output UI and Composer Input) directly inside **Preferences → Appearance & Languages**, dynamically filtered both default dropdowns to the active shortlist while keeping all 29 languages accessible via chips, wired `"preferredUiLocales"` and `"preferredInputLocales"` persistence on save, and synced `i18n.pinned_ui_locales` immediately upon saving from both **Preferences** and **Profile**.
   - **Neon Storage & Plan Capacity Verified**: Queried Neon API v2 (`org-still-credit-09220145`, `free` plan with `1 GB` project allowance) and PostgreSQL `pg_database_size(current_database())`: `production` branch `logical_size` is `36,462,592` bytes (`~34.8 MB`) and `exonovel` database size is `12,419,072` bytes (`12 MB`), ~3.4% of capacity.
   - **Modular Split-Navigation & `50%` Max Width ADRs Updated (Ahead of Next-Session Code Refactor)**: Updated `002-data/004-db-prefs.md`, `002-data/001-neon.md`, `005-docs-ui/001-reader.md`, `007-i18n.md`, `008-notify.md`, `010-dear-world.md`, and `workspace.md` to require unifying **Dear World**, **Profile**, **Preferences**, and future split-navigation views under one modular shell with a left-nav collapse-to-zero icon toggle, PostgreSQL invisible preferences, and a `50%` desktop maximum rail width.
8. **Strict CSS Grid Chrome, 3×2 Mobile Footer & Desk Header Fix (`crates/app/src/lib.rs`, `style/main.css`, `.agents/skills/exonovel-ui-craft/SKILL.md`)**:
   - Converted `.navbar-solid`, `.navbar-menu`, `.exo-desktop-nav-links`, `.gadget-row`, `.exo-gh-header`, `.exo-desk-header`, and `.exo-footer` from wrapping flexbox to explicit CSS Grid layouts.
   - Reworked mobile `.exo-footer` across portrait (`<= 920px`) and landscape phones (`max-height: 520px` landscape) into a rigid 3-column × 2-row CSS Grid (`ExoNovel, from Exosystems` stacked above `support@exosystems.net` left, centered upward language picker spanning rows 1–2, `Privacy Policy` stacked above `Terms of Service` right) with scaled `9.5px–11.5px` typography.
   - Separated `.exo-desk-header` into 3 direct CSS Grid items (`h1`, `.exo-desk-did-chip`, and full-width `grid-column: 1 / -1` `.exo-desk-intro`) and scaled `<= 768px` mobile root typography (`15px`), headings, navbar logo (`32px`), and card padding (`16px 14px`) so mobile prose never gets squeezed beside the `did:peer` chip.
9. **Automatic Stale-Baseline Convergence in Sync Console (`sync-console/server/{syncMerge,githubSync}.ts`)**:
   - Added `isRemoteAncestorIncluded(localText, baseText, remoteText)` using `node-diff3` `mergeDigIn` convergence and `diffPatch` hunk-containment checks so stale baselines whose GitHub `main` edits are already present locally (including adjacent appended blocks like `docs/session.md`) self-heal automatically during diff scans, pulls, and pushes without false `Both changed · merge` prompts or manual baseline edits, while preserving real unpulled-change and deletion merge protection.
10. **`5505adbf` CI Unblock & Component-Import Audit Guard (`crates/app/src/preferences.rs`, `.agents/skills/exonovel-rust-audit/scripts/audit.py`)**:
   - Inspected `ExoNovel CI Failure Diagnostic` on `5505adbf` (`Build & Package ExoNovel (Leptos 0.8)`) and resolved `error[E0425]: cannot find value LocaleFlag in this scope` at `crates/app/src/preferences.rs:949,975` by importing `LocaleFlag` from `crate::models`.
   - Added `check_component_imports()` to `.agents/skills/exonovel-rust-audit/scripts/audit.py` so missing `<Component ...>` module imports are caught statically before push.

---

## 4. Open Unfinished Work & Roadmap Interviews (Shared Next Up)

1. **Writer's Desk Proposal Review (`011-desk.md`)**:
   - Confirm which placeholder blocks on the signed-in **Desk** (*5-format starter shelf*, *4 Story Building Blocks cards*, *Quick Idea Scratchpad*) to keep, simplify, or redesign before wiring PostgreSQL tables and editors.
2. **Google OAuth Brand, Client & Redirect URI Verification**:
   - Confirm production Google OAuth credentials, Authorized redirect URI `https://exonovel.exosystems.net/api/oauth/google/callback`, and branding submission under the `ExoNovel` OAuth client.
3. **Live Production Review (`https://exonovel.exosystems.net`)**:
   - Verify the updated **Dear World** guides, **Desk**, navbar/footer layout, in-app dropdowns, and unified **Profile** / **Preferences** split navigation once pushed and deployed via GitHub Actions.
4. **Content Models & Top 5 Formats (`003-content` / `003-001` / `003-002`)**:
   - Finalize author component ownership, reusable story elements (characters, plots, timelines, themes), and permissioned forking rules ahead of `loro 1.18.0` CRDT co-editing (`002-005`).
5. **Author Paywalls & AOTA Multi-Currency Payments (`004-pay` / `004-002` / `004-003`)**:
   - Specify paywall gating rules and Tier 1 checkout rollout (`dLocal`, `Stripe Connect`, `Reown AppKit`) inside the Profile commercial hub.
6. **Offline `willow25` + `iroh` Native Packaging (`002-data/002-iroh.md` / `006-stack.md`)**:
   - Sequence desktop (`Linux`, `macOS`, `Windows`) and Android **F-Droid (`foss` UnifiedPush-only)** builds ahead of Google Play and Apple Store submissions.
