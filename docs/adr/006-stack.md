---
status: accepted
date: 2026-11-20
decision-makers: ExoNovel Architecture
---

# 006. Application Stack: Standalone Rust & Leptos Product

## Context and Problem Statement

**ExoNovel** (`https://exonovel.exosystems.net`, repository `https://github.com/exonomyapp/exonovel`) is an independent product, completely separate from `exosystems.net`. Both applications have separate codebases, separate server deployments, and separate user-facing features.

The ExoNovel production application—including its built-in private **Docs Reader**—must run **100% in Rust and Leptos** without Node.js.

Container sandboxes lacking local Rust toolchains rely on static pre-push verification locally, while all deployable Rust/Leptos crates in `crates/` compile, test, and package via GitHub Actions.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

### 1. Independent ExoNovel Product & Built-In Leptos Docs Reader (Zero Node.js)

- **Independence from `exosystems.net`**: ExoNovel (`https://exonovel.exosystems.net`) is deployed and operated as its own standalone application, not merged into `exosystems.net`.
- **Full-Stack Rust & Leptos (`cargo-leptos` + Axum, unpinned `0.8` family)**:
  - **Version Policy**: Uses unpinned minor ranges (`leptos = "0.8"`, `axum = "0.8"`) aligned with `exosystems_net`'s `0.8.20` Leptos generation without locking patch versions.
  - **Compiler Recursion Limit (`#![recursion_limit = "512"]`)**: Declared across `crates/frontend/src/lib.rs`, `crates/app/src/lib.rs`, and `crates/server/src/main.rs` because deeply nested Leptos `view!` macros and combined `ssr`/`hydrate` type evaluation exceed `rustc`'s built-in `128` compile-time recursion safety ceiling.
  - **Workspace Layout**: `crates/app` (shared Leptos UI + router), `crates/frontend` (WASM client hydration), and `crates/server` (Axum native server binary).
  - **Build & Packaging Pipeline**: GitHub Actions compiles, tests, and bundles a finished release package (`exonovel-server` + `site/` + `docs/` + `AGENTS.md`) on CI runners and deploys only that finished package to the production application directory on the production server (`127.0.0.1:3001`, separate from `exosystems_net` on `127.0.0.1:3000`). No Rust build tools are required on the production server.
  - **Built-In Leptos Docs Reader**: Implemented natively inside ExoNovel using Leptos components and Rust Markdown rendering (`comrak` with GitHub Flavored Markdown extensions plus `ammonia` HTML sanitization).
  - **Immediate Admin & Reader Visibility**: As soon as `exonomyapp@gmail.com` (or any email allowlisted in `docs_access_allowlist`) signs in to ExoNovel (`https://exonovel.exosystems.net`), the **Docs Reader** option is visible in ExoNovel's Leptos navigation; **Preferences** is accessible to all signed-in accounts (including **Connected External Apps** lifecycle), with site-admin panels restricted to the admin account.
- **Native Rust Connections to Neon Services**:
  - **Neon PostgreSQL**: Connected directly via `sqlx` (or `tokio-postgres`) with `?sslmode=require` using `DATABASE_URL` / `DATABASE_URL_UNPOOLED`.
  - **Neon Object Storage**: Connected directly via `aws-sdk-s3` (or `object_store`) using `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, and `AWS_SECRET_ACCESS_KEY`.
  - **Neon Managed Better Auth**: Leptos calls Neon Auth's configured HTTPS endpoint (`NEON_AUTH_BASE_URL` env var) directly from the browser; the Rust/Axum server verifies session tokens natively using `jsonwebtoken` + `reqwest` against `NEON_AUTH_JWKS_URL`.
  - **Decentralized Identity & P2P Sync**: Native Rust crates (`ed25519-dalek` for `did:peer` and `iroh` for P2P sync).

### 2. Preview Container vs. Production Deployment Scope

- Production deployment at `https://exonovel.exosystems.net` runs the compiled **Rust + Leptos** ExoNovel application—not Node.js. All active development, UI/API features, and CI/CD packaging target `crates/` exclusively.

### Consequences

- `exosystems.net` stays completely untouched and decoupled from ExoNovel docs and ExoNovel releases.
- `https://exonovel.exosystems.net` owns its own pure-Leptos **Docs Reader** gated behind Neon Better Auth and `docs_access_allowlist`, immediately visible upon signing in as `exonomyapp@gmail.com`.
- Both this workspace and the Leptos production app read the same `docs/` directory, `AGENTS.md`, Neon PostgreSQL database, Neon Managed Better Auth instance, and root `exosystems.net` Brevo email identities (`BREVO_SENDER_NOTES_EMAIL="notes@exosystems.net"` / `"Notes from ExoNovel"`, `BREVO_SENDER_NOREPLY_EMAIL="noreply@exosystems.net"` / `"Exosystems"`, `BREVO_SENDER_SUPPORT_EMAIL="support@exosystems.net"` / `"ExoSupport"`).

### 3. Mobile Distribution Order & Deferred App Store Compliance
- **Live Testing Rollout Sequence**: Android testing begins on **F-Droid** (reproducible **`foss`** build flavor with **UnifiedPush** only, zero proprietary Google Play Services or Firebase SDK blobs) before submitting to **Google Play Store** and **Apple App Store**.
- **Deferred Big-Brand Store & Legal Compliance (Held Until Store Submission)**:
  - Publish public **Privacy Policy** and **Terms of Service** URLs on `exonovel.exosystems.net` matching Apple App Privacy Nutrition Labels and Google Play Data Safety declarations.
  - Ensure **Account Deletion Parity**: provide an in-app **Delete Account & Personal Data** flow plus a public web deletion-request URL (Apple Guideline 5.1.1(v) and Google Play User Data Policy).
  - Satisfy Apple and Google **external payment / anti-steering** program entitlements (Reader / External Link / User Choice Billing rules) before distributing builds that link to `exonovel.exosystems.net` subscriptions.

### 4. Leptos 0.8 Reactive Lifecycle Standard, PostgreSQL 18 CI Parity & Build-Identity Verification
- **Idiomatic `Owner`-Tree, `OwnerScope`, `DebounceTimer`, `AbortController` & Async `.try_*` Boundary (`crates/app/src/models.rs`)**:
  - Account-scoped UI lives inside keyed Leptos `<For>`/`<Show>` `Owner` subtrees (`active_tenant_slot`, remembered device accounts) rather than outer match closures (`session_view_key`/`desk_render_key`/`nav_user_key`) or reactive allocations inside `Effect::new(...)`.
  - Component-scoped `OwnerScope`, `DebounceTimer`, and `web_sys::AbortController` bind timers and HTTP fetches directly to `Owner::on_cleanup` (without storing `Owner`/arena lookups inside cleanup closures). Because already-queued JS microtasks in `spawn_local` cannot be synchronously unscheduled mid-`await` on `Owner` disposal, `.try_*` accessors remain strictly at the `spawn_local` async boundary alongside `is_alive()`/`is_epoch_current()` checks.
- **Persistent Public Shell State & Stable Identity Keys**:
  - Public non-tenant caches (such as the **Dear World** onboarding guide catalog) and root SSE subscriptions (`sse_identity_key`) live above transient profile/view remount boundaries so Desk <-> Dear World navigation, profile patches, and scratchpad selection changes never tear down active listeners.
- **PostgreSQL 18 CI Service & Live Build-Identity Probe**:
  - `.github/workflows/deploy.yml` runs a `postgres:18-alpine` service container mirroring Neon production (`PostgreSQL 18.7`) and injects `EXONOVEL_GIT_SHA` + `EXONOVEL_BUILD_TIME` at build and systemd deploy time.
  - `/api/health` exposes `runtime`, `gitSha`, and `buildTime`, which both the deploy health loop and Sync Console's `probeProductionSite()` check compare against `main` HEAD SHA.
- **Multi-Tier Verification Pipeline (`001-006`)**:
  1. **Tier 1 (`crates/app` `cargo test` in CI)**: Pure-Rust unit tests for `OwnerScope` parent-child disposal & `DebounceTimer` supersession (`tier1_owner_scope_hierarchy_and_debounce_supersession`), `SessionPhase` transitions, `identity_epoch` staleness fencing, non-sticky error recovery, and account-vs-persona isolation invariants.
  2. **Tier 2 (`crates/server` `cargo test` against PostgreSQL 18 in CI)**: `postgres_18_schema_rls_and_tenant_isolation_hold` (`ensure_schema`, `ensure_scratchpad_schema`, `ensure_rls_policies`, non-owner `NOBYPASSRLS` role verification, and `with_tenant_tx` isolation) alongside HMAC cookie, `SseTicketPrincipal`, `expectedDid` (`409`), `/api/health` build-identity, and SSO email lock checks.
  3. **Tier 3 (`.agents/skills/exonovel-rust-audit/scripts/audit.py` locally & in CI)**: Static AST/pattern enforcement flagging unguarded `spawn_local`, unsafe `on_cleanup` closures, reactive allocations inside `Effect::new(...)`, `ssr`/`hydrate` parity defects, and macro-move bugs.
  4. **Editable World & Human UX Script (`docs/testing/world-cast.md`, `docs/testing/ux-script.md`)**: Present-day `"The Indelibles"` Student Exchange simulation across the exact 8 countries (`USA`, `Palestine`, `Israel`, `Ukraine`, `Russia`, `China`, `Iran`, `Mali`) and four bedroom swaps (`1<->5`, `2<->3`, `6<->7`, `4<->8`) moving from 1-week cultural immersion into a daily news/social-media Co-diary (with preserved writer-bound static source snapshots, AI character agent memory, and Olena & Tariq's 2+2 all-8 Research/Consensus groups with 2 Readers each) uniting around `journal8.online` with DIF `did:peer:4` keys.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.

## More Information

### Sub-ADRs

- [001-releases](006-stack/001-releases.md) — Dependency version tracker, upstream release watch & running upgrade log
- [002-sync-workflows](006-stack/002-sync-workflows.md) — Git-native Sync Console engine, workspace baselines, blobless Git deletion guard, DBOS workflows & Dependabot branch cleanup
- [004-provider-pool](006-stack/004-provider-pool.md) — Unified multi-service provider & credential pool, mid-task key rotation, and automated peer onboarding
