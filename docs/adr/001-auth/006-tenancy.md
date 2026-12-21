---
status: accepted
date: 2026-11-30
decision-makers: ExoNovel Architecture
parent: ../001-auth.md
related:
  - 001-did-peer.md
  - 005-device-switch.md
  - ../002-data/006-rls-tenancy.md
  - ../006-stack.md
  - ../009-live-ui.md
  - ../012-scratchpad.md
status-note: "implemented across `crates/server`, `crates/app`, and `.agents/skills/exonovel-rust-audit`"
---

# 001-006. Multi-Tenant `did:peer` Boundaries, Multi-Persona Attribution & Session-Switching Content Safety

## Context and Problem Statement

ExoNovel supports three orthogonal identity concepts simultaneously:
1. Multiple **Accounts (Tenants)** remembered on a shared device or browser (`did:peer` keys A and B).
2. Multiple **Personas** owned within a single user's account (`persona_did` sub-identities scoped under one `owner_did`).
3. Multiple **Login Aliases** (`auth_user_id` UUIDs, verified email addresses, and external OAuth `provider`/`subject` links) resolving to that single `owner_did`.

Incremental additions across ad-hoc client diffing closures (`session_view_key`, `desk_render_key`), unguarded WASM `spawn_local` async closures, and effect-allocated reactive state exposed two architectural failure modes:
- **Reactive Lifecycle Panics on Account Switch**: Unmounting `WorkspaceHomeView`, `ScratchpadEditor`, or `DearWorldGuidesView` while timers, CRDT debouncers, or HTTP fetches are in flight—or allocating `RwSignal`/`StoredValue`/`PresenceClientHandle` inside `Effect::new`—leaves detached futures mutating disposed Leptos `0.8` (`reactive_graph`) signals or tearing down navbar DOM nodes mid-click.
- **Ambiguous Tenant vs. Persona Keying**: Keying UI effects on `(auth_user_id, did_peer)` rather than anchoring strictly on `did:peer`, exposing Persona management inside the Account/Avatar dropdown, and omitting `expectedDid` fencing on CRDT/document writes blur tenant boundaries with intra-tenant persona switches.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

### 1. Three-Layer Authoritative Identity Model (`did:peer` Root)

1. **Root Tenant (`owner_did: did:peer`) — Sole Ownership & Isolation Key**:
   - Every tenant-owned database row, SSE ticket principal (`SseTicketPrincipal.did_peer`), PostgreSQL Row-Level Security context (`app.current_did_peer`), Willow subspace, and CRDT author identity uses **`did:peer` (`owner_did`)** as its primary key.
   - Client shell identity boundaries (`sse_identity_key`, `<For each=active_tenant_slot>`) key primarily on **`did_peer`** (`owner_did`), treating `auth_user_id` strictly as secondary session metadata without recreating child `Owner` subtrees on profile or `@Persona` updates.
2. **Workspace Persona (`persona_did: did:peer` -> `owner_did` in `user_personas`)**:
   - Represents an author's public pen name, role-playing handle, or classroom identity under one tenant (`owner_did`).
   - Controls outbound editorial attribution (`owner_persona_did`, `collaborator_persona_did`, `author_persona_did` on `scratchpad_updates`, `group_members.member_persona_did`, and `invites.inviter_persona_did`) without creating a separate tenant, separate wallet, or separate SSE stream.
3. **Login Aliases (`user_identities`, `identity_links`, `auth_user_id`, email)**:
   - Resolve incoming Better Auth JWTs, OAuth logins, and remembered device slots to `owner_did`.
   - Never act as primary ownership keys or tenant boundaries. Email aliases originating from external SSO providers (`provider != 'credential'`) are immutable in ExoNovel (`001-005`).

### 2. Behavioral Separation: Account Switch vs. Persona Switch

| Dimension | Account Switch (`owner_did` A -> B) | Persona Switch (`persona_did` P1 -> P2 under same `owner_did`) |
| --- | --- | --- |
| Authoritative Key Changed | `owner_did` (`did:peer`) | `active_persona_did` only (`owner_did` unchanged) |
| Monotonic `identity_epoch` | **Incremented** (cancels/ignores all stale in-flight fetches & CRDT debounces from prior tenant) | Unchanged |
| Global SSE Stream (`/api/events/stream`) | **Closed and re-authenticated** with a fresh `did:peer`-scoped `SseTicketPrincipal` | **Kept open** (same `did:peer` principal) |
| Tenant-Private Client State & CRDT Docs | **Disposed & remounted cleanly** via keyed `<For each=active_tenant_slot>` `Owner` boundary + `OwnerScope` / `AbortController` | **Preserved**; only active persona badge (`@<Persona>`) and attribution headers update |
| Public Cross-Tenant Catalogs (`Dear World`) | **Preserved** in root shell cache so switching accounts never drops chapters or left navigation | **Preserved** |
| Navbar Control Surface | **User Avatar Menu** (account list, `Add Account`, Current Status, Sign Out) | **Brand-Adjacent `@<Persona>` Dropdown** (right of ExoNovel branding) |

### 3. Session State Machine & Async Epoch Fencing

Client authentication orchestration models session transitions explicitly via a finite-state machine (`SessionPhase`):
- `Bootstrapping`: initial JWT + `/api/auth/me` + `/api/auth/device-accounts` hydration.
- `Anonymous`: signed-out public visitor (`Dear World`, sign-in landing).
- `Authenticated { owner_did, active_persona_did, slot_id }`: steady state driving `WorkspaceHomeView` and authorized pages.
- `SwitchingAccount { from_did, target_slot_id, epoch }`: transactional transition; disables duplicate switch clicks only while the request is in flight and restores the prior valid `Authenticated` phase plus localized error toast on any network/server error (non-sticky error recovery).
- `AddingAccount { return_did }`: renders `SignInView` cleanly without mutating remembered slots until the new account finishes authentication, updates `exo_active_account`, and hydrates the updated `accounts` list sequentially.

Every tenant-scoped asynchronous request captures the current `identity_epoch: u64`. Responses returning with `captured_epoch != current_epoch` are discarded silently before touching any client signal.

### 4. Content Boundaries, Optimistic & Request-Header Tenant Fencing (`expectedDid` / `X-Expected-Did`) & Capability Alignment

1. **Client Write & Request-Header Fencing (`expectedDid` + `X-Expected-Did`)**:
   - Mutating content payloads—starting with `POST /api/scratchpad/loro-sync` and collaborative work/group mutations—include `expectedDid` equal to the tenant `did:peer` loaded in the active editor, while **every authenticated client HTTP call** flows through `authed_*` (`models.rs`) carrying `X-Expected-Did` (`set_client_expected_did`).
   - `AuthUser` and `api_loro_sync_scratchpad` compare the pinned DID against the authenticated `caller_did`; any mismatch caused by a queued debounce or uncancelled request crossing an account boundary returns **`HTTP 409 Conflict` (`code: "tenant_mismatch"`)** fail-closed without reading or mutating cross-tenant rows.
   - Switching to or booting on a non-primary device slot normalizes its client session token to `"cookie-session"` (`should_fetch_primary_jwt_for_slot`) so the primary account's upstream auth JWT is never sent against a secondary tenant.
2. **Persona Attribution Without Ownership Fragmentation**:
   - `scratchpad_updates`, synchronous persona switches (`apply_persona_to_user`), and live Loro `EphemeralStore` cursor frames store both `author_did` (`owner_did`) and `author_persona_did` (`persona_did`) so readers see **which Persona** authored each beat or live cursor while ownership, billing, and revocation stay bound to `owner_did`—updating Desk and document views in place without remounting `ScratchpadEditor`.
3. **Database & Decentralized Capability Parity**:
   - On PostgreSQL (`002-006`), every tenant-scoped query runs inside an explicit transaction setting transaction-local `app.current_did_peer` and `app.current_persona_did` guarded by `FORCE ROW LEVEL SECURITY`.
   - On native offline devices (`002-002`), the exact same `owner_did` and `persona_did` bounds map to signed UCAN / `willow25` Meadowcap `AuthorisationToken` capabilities restricting subspace reads and writes strictly to owned namespaces or explicitly delegated collaborative areas.

### 5. Four-Layer Extensible Verification Architecture

Because full Rust compilation runs in GitHub Actions while static auditing runs inside the container environment, multi-tenancy and session switching enforce four automated verification layers covering every feature:
1. **Tier 1 — Client State Machine & Identity Unit Tests (`crates/app`, `cargo test`)**:
   - Pure Rust tests covering `SessionPhase` transitions, `identity_epoch` rejection of out-of-order `A -> B -> A` responses, non-sticky recovery from failed switches, primary vs. secondary `"cookie-session"` JWT selection, synchronous `apply_persona_to_user` updates, and `Dear World` root-cache survival across switches.
2. **Tier 2 — Server Boundary, HTTP Router & Isolation Tests (`crates/server`, `cargo test`)**:
   - Unit and `tower::ServiceExt::oneshot` HTTP router integration tests verifying `did:peer` primacy in `resolve_effective_session` and `SseTicketPrincipal`, HMAC-signed `exo_device_accounts` / `exo_active_account` cookie validation, fail-closed `HTTP 409 Conflict` `X-Expected-Did` / `expectedDid` rejection, `HTTP 403 Forbidden` SSO email locks, Reader write rejection, and cross-tenant PostgreSQL RLS isolation inside `with_tenant_tx`.
3. **Tier 3 — Static WASM Async-Safety & Pinning Audit (`.agents/skills/exonovel-rust-audit/scripts/audit.py`)**:
   - Automated static gate verifying `spawn_local` `AliveGuard`/`.try_*` liveness, zero reactive allocations inside `Effect::new(...)` (`check_no_reactive_alloc_in_effect`), zero unsafe reactive reads inside `on_cleanup` (`check_on_cleanup_safety`), zero raw `Request::*` bypasses of `authed_*` (`X-Expected-Did`), and zero static `user: VerifiedUser` view snapshots across `crates/app/src/*.rs`.
4. **Tier 4 — Cross-Viewport Playwright Registry & Feature Matrix (`tests/e2e/switching.spec.ts`)**:
   - Extensible `FEATURE_SWITCH_CONTRACTS` Playwright suite executing across both Desktop (`1280×800`) and Mobile (`390×844` touch) Chromium contexts to verify responsive navbar dropdown stacking (`elementFromPoint` hit-testing above `.exo-footer`) and tenant switching contracts as new features ship.

### Consequences

- Switching between remembered users (`A <-> B`), opening Scratchpad, or changing languages in Dear World no longer triggers disposed-signal WASM panics or drops navigation chrome.
- Personas cleanly govern editorial attribution from a dedicated brand-adjacent `@<Persona>` navbar control without overlapping tenant/account switching.
- Both relational queries (via PostgreSQL RLS) and CRDT writes (via `expectedDid` fencing) enforce zero-trust tenant isolation grounded solely in `did:peer`.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
