---
status: accepted
date: 2026-11-30
decision-makers: ExoNovel Architecture
parent: ../001-auth.md
related:
  - 001-did-peer.md
  - 006-tenancy.md
  - ../006-stack.md
  - ../009-live-ui.md
  - ../010-dear-world.md
  - ../012-scratchpad.md
status-note: "implemented in `crates/server` and `crates/app`"
---

# 001-005. Multi-Account Remembered Device Switching, v2 Session FSM & Account Email Rules

## Context and Problem Statement

Writers collaborating across shared computers, classrooms, or personal test accounts frequently sign into multiple `did:peer` accounts on the same browser or device (`A <-> B`) and add additional accounts via **`Add Account`**. Live testing of the initial v1 switching wiring uncovered four concrete defects requiring an explicit architectural redesign:

1. **Avatar Refresh Lag on `Add Account`**: `POST /api/auth/remember-device` (`api_remember_device`) sets `exo_device_accounts` (`DEVICE_ACCOUNTS_COOKIE`) without updating `exo_active_account` (`ACTIVE_ACCOUNT_COOKIE`) for the newly created/updated `slot_id`, and `complete_authenticated_session` runs `remember_current_device_account` concurrently with `reload_device_accounts()`. Navigating into the newly added account can show the previous avatar until a full page reload.
2. **Disposed-Signal WASM Panics Blocking Switches After Scratchpad Interaction or 2nd Switch**: Across `crates/app/src/`, `spawn_local` tasks (including `ScratchpadEditor` typing timers, 160ms Loro debounce flushes, and background API fetches) invoke `.get_untracked()`, `.set()`, and `.update()` without `Owner::on_cleanup` liveness tokens or `.try_*` variants. Unmounting `WorkspaceHomeView`/`ScratchpadEditor` on account switch leaves pending callbacks firing against disposed Leptos `0.8` (`reactive_graph`) signals, panicking in WASM and breaking click delegation across the remembered accounts list.
3. **`Dear World` Disappearance & Empty Left Nav During Account Switch**: `switch_device_account` calls `apply_user_profile_state(&res.user)` (mutating `i18n.ui_locale`) *before* `set_current_user.set(Some(res.user))`. While viewing **Dear World**, that fires `DearWorldGuidesView`'s `Effect::new` on the outgoing instance immediately before the signed-in view remounts a fresh `DearWorldGuidesView` initialized with `guides = []`, `active_guide = None`, `loading = true` (`"Opening your Dear World guide..."`) and empty `nav_groups`. The orphaned outgoing fetch then panics on disposed signals, freezing subsequent switches and stranding the view with no left navigation.
4. **Persona / Avatar Menu Coupling & Unchecked SSO Email Edits**: Persona switching currently shares the user Avatar dropdown alongside Account switching, and Profile's inline email editor allows modifying emails even when the account email comes from an external SSO provider (Google/GitHub).

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

### 1. Server-Tracked Device Session Slots & Atomic Dual-Cookie Issuance

- **PostgreSQL `device_sessions` Table**: Persist remembered slots (`slot_id`, `slot_token_hash` SHA-256, `auth_user_id`, `did_peer`, `revoked`, `last_used_at`, `expires_at` 30-day TTL). Never store raw slot tokens in PostgreSQL or credentials in `localStorage`.
- **Versioned Signed Partitioned Cookies & Legacy Cookie Expiration (`exo_device_accounts_v2`, `exo_active_account_v2`)**: Browsers store compact HMAC-SHA256-signed `HttpOnly; Path=/` cookies (`SameSite=None; Secure; Partitioned` over HTTPS detected via `x-forwarded-proto`, `forwarded`, `Origin`, `Referer`, or `FORCE_SECURE_COOKIES`, and `SameSite=Lax` on plain HTTP) appended cleanly via `HeaderMap::append(SET_COOKIE, ...)`. Because Chromium stores unpartitioned and CHIPS `Partitioned` cookies in separate jars and transmits duplicate same-named entries in `Cookie:`, parsers iterate `extract_cookie_values(...).rev()` so the newest HMAC-verified `v2` cookie always wins over stale duplicates or trailing tampered values (falling back to legacy `exo_device_accounts` / `exo_active_account` only while migrating). Every session write (`remember-device`, `switch-account`, `forget-device-account`, `sign-out`) re-encodes `v2` cookies and expires legacy v1 names with explicit `Max-Age=0` headers across `SameSite=Lax`, unpartitioned `SameSite=None; Secure`, and `Partitioned` attribute variants.
- **`api_remember_device` Dual-Cookie Contract & `activatePrimary` Flag**: `POST /api/auth/remember-device` verifies same-origin before auth (`OptionalPrimaryAuthUser`) and accepts `{ activatePrimary: bool }` (`true` on `Add Account` or fresh sign-in; `false` on passive page reloads). When `activatePrimary == true`, it updates `exo_device_accounts_v2` and atomically sets `exo_active_account_v2` to the newly signed-in `slot_id`. When `activatePrimary == false` and an existing verified `exo_active_account_v2` selects another remembered slot (`cur_did != primary`), it preserves `exo_active_account_v2` so reloads keep the switched account active. It returns `{ ok, slotId, activeSlotId, didPeer, activeUser, accounts }` so the client hydrates synchronously in one commit.
- **First-Party Verified Device Cookie Fallback (`AuthUser`, `api_switch_account`, `api_forget_device_account`)**: Whenever the upstream auth service Bearer JWT is absent, `"cookie-session"`, transiently rate-limited, or expired, authenticated routes (`AuthUser`), `/api/auth/switch-account`, and `/api/auth/forget-device-account` validate the HMAC-SHA256 signed `exo_active_account_v2` + `exo_device_accounts_v2` cookies against PostgreSQL `device_sessions` (enforcing `verify_same_origin` on state-changing HTTP methods), while explicit Sign Out expires active-slot cookies (`exo_active_account_v2` and legacy `exo_active_account`) so signed-out browsers return `401`.
- **Fail-Closed `X-Expected-Did` Pinning & Primary Slot Isolation**: Every tenant-scoped WASM request—including `GET /api/auth/device-accounts` (`reload_device_accounts`)—routes exclusively through `authed_get`/`authed_post`/`authed_put`/`authed_delete` injecting `X-Expected-Did` matched against the currently active `did_peer` (`set_client_expected_did`), and `AuthUser` rejects mismatches with `HTTP 409 Conflict` (`code: "tenant_mismatch"`). Remembering or switching to a non-primary device slot (`!should_fetch_primary_jwt_for_slot`) always normalizes its bearer token to `"cookie-session"` rather than carrying the primary slot's upstream auth JWT across accounts.
- **`Cache-Control: no-store` & `RequestCache::NoStore`**: All `/api/*` endpoints emit `Cache-Control: no-store, no-cache, must-revalidate`, and client auth/device requests use `RequestCache::NoStore`. `verify_same_origin` evaluates forwarded host headers ahead of `HOST`.

### 2. v2 Client `SessionPhase` FSM, `did:peer` Primacy & Sequential `Add Account` Hydration

- **`did:peer`-First Keying & Idiomatic `<For>` Tenant `Owner` Boundary**: Key `sse_identity_key` and the root signed-in `<For each=move || active_tenant_slot.get() key=|(did, uid)| format!("{did}:{uid}")>` boundary strictly on `(did_peer, auth_user_id)` per [006-tenancy](006-tenancy.md). Eliminating inner `desk_render_key` closures and keeping `active_tenant_slot` independent of `active_persona` guarantees `@Persona` swaps update workspace chrome and authorship headers in place without disposing the tenant `Owner` tree or tearing down open Loro document editors, while remembered account rows use `<For each=device_accounts key=|a| a.slot_id.clone()>` so buttons never unmount mid-click.
- **Monotonic `identity_epoch` & Explicit `SessionPhase` FSM**:
  - Replace ad-hoc boolean flags (`adding_account`, `switching_slot`) with an explicit `SessionPhase` state machine (`Bootstrapping`, `Anonymous`, `Authenticated`, `SwitchingAccount`, `AddingAccount`) paired with an `identity_epoch: RwSignal<u64>` incremented on every account transition or sign-out.
  - Every tenant-scoped async request validates `captured_epoch == identity_epoch.try_get_untracked()` before touching UI signals, guaranteeing non-sticky error recovery on failure and ignoring stale `A -> B -> A` races.
- **Sequential `Add Account` Completion, Cancellation & WASM JWT Cache**:
  - Client `fetch_session_jwt` caches primary session JWTs in-memory for 25 seconds (invalidated on `Sign Out`, `begin_add_account`, email login, and `Add Account` completion) to avoid bursting cross-origin auth `/get-session` requests when rapidly navigating **Desk**, **Docs & ADRs**, or **Profile**.
  - On `Add Account` completion (both email sign-in and Google/GitHub OAuth return via `exo_adding_account`), the bootstrap/auth handshake executes `remember_device_account_sync(jwt, true)` and adopts `rem.active_user` directly into `SessionController::complete_add_account` + `apply_user_profile_state` + `set_current_user` + `set_device_accounts` in one pass—eliminating stale navbar chip vs. `✓` dropdown mismatches.
  - Cancelling `SignInView` invokes `SessionController::cancel_add_account` to restore `Authenticated` or `Anonymous` phase cleanly, and navbar brand links (`<a href="/">`) call `preventDefault()` so client navigation stays reload-free.
  - The navbar avatar image (`<img>`) keys explicitly on `(did_peer, active_persona_did, avatar_url)` with cache-safe URL revision handling so adding or switching accounts swaps the avatar immediately without page reload.
  - All primary views (`WorkspaceHomeView`, `ProfileView`, `PreferencesView`, `DocsCmsView`, `ConnectedAppsPreferencesPanel`, `ScratchpadEditor`) consume reactive `ReadSignal<Option<VerifiedUser>>` / `Signal` inputs and synchronize `identity_epoch` cleanup effects across `did:peer` changes, while navbar triggers (`@Persona`, `Bell`, and User Chip menu) mutually dismiss one another and render strictly above `.exo-footer` on both desktop and mobile viewports.
- **Atomic Switch Commit Order**: `switch_device_account` sets `current_user`, `device_accounts`, `active_slot`, `set_client_expected_did`, and `identity_epoch` cleanly before applying `apply_user_profile_state` / locale updates so no outgoing child component fires stale effects prior to unmount.
- **In-Place Bidirectionality & Forget/Sign-Out**:
  - `POST /api/auth/switch-account` returns `{ ok, authenticated, user, accounts }` (`SwitchAccountResponse`) for reload-free switching (`A <-> B`) with per-`did:peer` SSE restart.
  - Inside the Avatar accounts list, the active slot displays a quiet checkmark (`✓`, `.exo-acct-current-check`) instead of redundant `"Signed in"` pills.
  - `POST /api/auth/sign-out` clears `exo_active_account` cleanly (leaving remembered slots intact unless explicitly forgotten via `POST /api/auth/forget-device-account`, which advances cleanly to another remaining verified slot or `Anonymous` if none remain).

### 3. Leptos 0.8 (`reactive_graph`) `Owner`-Tree Lifecycle, RAII Scopes & Persistent `Dear World` Shell Cache

- **Idiomatic `<Show>` / `<For>` `Owner` Trees, `OwnerScope`, `DebounceTimer` & `AbortController` (`crates/app/src/models.rs`)**:
  - `HomeView` uses `<Show when=is_authenticated>` for the top navbar (`Docs & ADRs` guarded by `<Show when=tenant_authorized>`), `<For each=device_accounts key=|a| a.slot_id.clone()>` with per-row `Memo`s so `.exo-chip-menu` DOM buttons preserve identity across state updates, `<Show when=is_add_or_anon>` for anonymous/add-account screens, and `<For each=active_tenant_slot key=|(did, uid)| ...>` so every signed-in tenant receives an isolated Leptos `Owner` subtree that disposes cleanly on account switch or sign-out.
  - Zero reactive primitives (`RwSignal`, `StoredValue`, `Memo`, `signal`, `PresenceClientHandle::new`) are allocated inside `Effect::new(...)` (enforced statically by `audit.py`), and `ProfileView` / `DocsCmsView` guard reloads strictly inside their `last_tenant_did: Option<Option<String>>` change check so profile patches never trigger redundant `GET` bursts.
  - Component-bound `OwnerScope` (`use_owner_scope()`), `OwnerScope::child_of(...)`, and `DebounceTimer` bind browser timeouts (`clear_timeout_with_handle`), SSE ticket retries (`live.rs`), presence rooms (`presence.rs`), toast countdowns, and HTTP requests (`web_sys::AbortController::abort()` via `.abort_signal(...)`) directly to `Owner::on_cleanup`.
  - **Justified `.try_*` Boundary**: Even with a textbook `<For>` `Owner`-tree architecture, browser microtasks already queued inside `wasm_bindgen_futures::spawn_local` cannot be synchronously unscheduled mid-`await` when Leptos disposes a tenant `Owner`; therefore, fallible `.try_*` accessors remain strictly inside `spawn_local` futures after `is_alive()`/`is_epoch_current()` checks (and are statically enforced by `audit.py`), while cleanup handlers rely directly on RAII `OwnerScope::dispose()`.
  - `HomeView`'s root SSE loop keys strictly on `sse_identity_key` (`(did_peer, auth_user_id)`) rather than the full `UserProfile` object—guaranteeing that Desk <-> Dear World navigation, presence status updates, and split-pane resizes never tear down live SSE streams—while `switch_device_account` uses an RAII `Drop` `SwitchingResetGuard` and immediately aborts stale notification/account `OwnerScope` fetches before reloading.
- **Hoisted Public `Dear World` Cache (`010-dear-world`)**:
  - Because **Dear World** is a public non-tenant onboarding library, hoist its loaded guide list and active chapter cache (`DearWorldCache`: `locale`, `guides`, `active_slug`) to the persistent root `<App/>` shell rather than destroying and re-fetching across tenant `<For>` remounts.
  - Switching accounts while reading **Dear World** preserves visible chapter prose and left split navigation immediately; locale changes triggered by the newly active user's profile revalidate guides gracefully in place without blanking the page to `"Opening your Dear World guide..."`.

### 4. Separation of Navbar `@<Persona>` Menu vs. User Avatar Menu

- **Right of ExoNovel Branding (`@<active persona display name>`)**:
  - Render `@` + the signed-in user's currently selected Persona display name immediately to the right of the ExoNovel brand mark in the top navbar, paired with an adjacent dropdown trigger opening the **Persona Management** panel (switching active Persona, editing Personas, creating new Personas).
- **Scoped User Avatar Dropdown**:
  - Remove Persona switching and `"Personas"` management items completely from the user Avatar dropdown (`navbar-menu`).
  - Retain the Avatar dropdown strictly for: account identity summary, remembered Account switching (`A <-> B`) + `Add Account`, inline **Current Status** `<ExoSelect>`, Profile / Preferences shortcuts, Docs & ADRs (for allowlisted admins), and Sign Out.

### 5. SSO Email Alias Immutability (`PUT /api/account/email`)

- **Credential-Only Editing**: **Profile -> Overview** permits editing **Account Email** via `PUT /api/account/email` (`update_user_email`) **only when the signed-in identity originates from email/credential auth (`provider = 'credential'`)**.
- **SSO Origin Lock (Google, GitHub, External OAuth)**:
  - `UserSessionView` exposes `emailEditable: bool` (false whenever the linked primary/email-bearing account originates from an external SSO provider).
  - The UI renders the SSO email address read-only with a clear localized notice (`provider` badge / lock explanation) and hides/disables the inline edit button.
  - `PUT /api/account/email` validates the account's auth origin server-side inside `crates/server` and rejects mutations on SSO-derived emails with **`HTTP 403 Forbidden` (`code: "sso_email_immutable"`)**.
  - When `emailEditable == true`, updates normalize casing, verify case-insensitive uniqueness across `user_identities`, keep `did_peer` invariant, and broadcast an immediate live SSE `profile` patch (`changed_fields: ["email"]`).

### Consequences

- `Add Account` and repeated `A <-> B` account switches across **Desk**, **Scratchpad** (including switching documents via the top dropdown), **Profile**, **Preferences**, **Docs**, and **Dear World** remain immune to WASM disposed-signal panics, stale async races, torn-down SSE connections, stuck switch locks, and vanishing left navigation.
- Users immediately distinguish **which Account (`did:peer` tenant)** is signed in (Avatar menu) from **which `@Persona`** they are writing under (brand-adjacent navbar dropdown).
- External SSO-verified email addresses stay authoritative and tamper-proof in both UI and server API layers.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
