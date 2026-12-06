# Tenancy, Persona & Realtime Architecture

This document provides the end-to-end visual and structural map for ExoNovel's multi-tenant `did:peer` identity system, intra-tenant Persona attribution, PgBouncer transaction-safe PostgreSQL Row-Level Security (RLS), and real-time Loro CRDT collaboration.

Editable Excalidraw scene files live alongside the codebase in `docs/diagrams/*.excalidraw`, while their rendered vector boards live in `assets/diagrams/*.svg` (served at `/diagrams/*.svg`).

## 1. High-Level Security & Data Management Overview

Every persisted record, WebSocket/SSE stream, and decentralized capability anchors strictly to **`did:peer` (`owner_did`)**, while **Personas** operate as workspace attribution layers inside a single owner's tenant.

![ExoNovel Multi-Tenant did:peer, Persona and Security Architecture](/diagrams/tenancy-overview.svg)

## 2. Client `SessionPhase` FSM, `Owner`-Tree Isolation & Modular Frontend Boundaries

To prevent WASM disposed-signal panics (`Leptos 0.8` `reactive_graph`) and cross-tenant async races when users switch accounts (`A <-> B`) or complete `Add Account`, client session orchestration follows Leptos's native `Owner` hierarchy (`<Show>` + `<For each=active_tenant_slot>` without redundant closure remount wrappers or `Effect`-allocated signals) and decomposes orchestration across focused modules inside `crates/app/src/`:

- `models.rs` — Pure client FSM (`EpochSessionModel`, `SessionPhase`), `DearWorldCache`, RAII `OwnerScope` & `DebounceTimer` handles wired to `Owner::on_cleanup` and `web_sys::AbortController`, Loro cursor offset converters, and deterministic unit tests.
- `session.rs` — Root `SessionController` context provider, sequential `POST /api/auth/remember-device` dual-cookie synchronization, `SwitchAccount` / `AddAccount` orchestration, and the brand-adjacent `<BrandPersonaMenu />` (`@<Persona>` dropdown) completely decoupled from the user Avatar account switcher (whose remembered-account rows remain mounted under keyed `<For>`).
- `presence.rs` — Reusable Loro `EphemeralStore` cursor awareness client bound to parent/room `OwnerScope` + `DebounceTimer` + `AbortController` teardown, document occupancy bar, and invisible mirror-div `LoroCursorOverlay`.
- `live.rs` — Global `LiveSyncState` SSE connector (`OwnerScope` + `DebounceTimer`) keyed on `(did_peer, authorized, is_admin, auth_user_id)` with 3-state disconnection/idle/content-arrival signals, cleanly decoupled from workspace tab navigation.

All `crates/app/src/` modules are gated statically by `.agents/skills/exonovel-rust-audit/scripts/audit.py` (`check_no_reactive_alloc_in_effect`, `check_on_cleanup_safety`, and `spawn_local` `.try_*` WASM microtask discipline).

![Client SessionPhase FSM and Sequential Add Account Hydration](/diagrams/session-fsm-lifecycle.svg)

## 3. PostgreSQL `FORCE ROW LEVEL SECURITY` & PgBouncer Transaction Pooling

Pooled application handlers connect through Neon's PgBouncer pooler (`DATABASE_URL`) using the non-owner `exonovel_app` (`NOBYPASSRLS`) role inside `with_tenant_tx(...)`, guaranteeing that `set_config('app.current_did_peer', ..., true)` never leaks across physical backend connections.

![PostgreSQL FORCE RLS, PgBouncer with_tenant_tx and Capability Categories](/diagrams/postgres-rls-pgbouncer.svg)

## 4. Live Loro Cursor Presence & Three-State `Live` Semantics

Collaborator cursor coordinates move smoothly across concurrent remote CRDT edits via `LoroText::get_cursor` and `LoroDoc::get_cursor_pos`, broadcast in binary `EphemeralStore` frames over `/api/scratchpad/{id}/presence`, and never pollute PostgreSQL CRDT history. Meanwhile, `expectedDid` (`HTTP 409 Conflict`) fences queued 160ms sync flushes across tenant boundaries.

![Loro Cursor Anchors, EphemeralStore Presence and Three-State Live Dot](/diagrams/loro-cursor-presence.svg)
