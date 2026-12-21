---
status: accepted
date: 2026-11-30
decision-makers: ExoNovel Architecture
parent: ../002-data.md
related:
  - 001-neon.md
  - 002-iroh.md
  - 005-loro.md
  - ../001-auth/006-tenancy.md
status-note: "implemented across `crates/server/src/db.rs` and HTTP/WebSocket handlers alongside `001-006`"
---

# 002-006. PostgreSQL Row-Level Security, PgBouncer Transaction Context & Shared-Content Authorization

## Context and Problem Statement

ExoNovel routes live web application traffic through Neon's PgBouncer connection pooler (`DATABASE_URL` `-pooler`) configured in **transaction pooling** mode, while DDL migrations and the `PgListener` `LISTEN/NOTIFY` worker run on the direct connection (`DATABASE_URL_UNPOOLED`). Application handlers currently pass `did_peer` manually in SQL `WHERE` clauses inside queries executed on the pooler, creating two systemic risks:
1. A single omitted `WHERE owner_did = $1` predicate in a handler or join exposes another tenant's records.
2. Under PgBouncer transaction pooling, session-level `SET app.current_did_peer = ...` statements leak tenant context across subsequent unrelated queries sharing the same physical backend connection, while naïve un-subqueried `current_setting()` calls inside RLS predicates force per-row evaluation and sequential scans.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

### 1. Dedicated Non-Owner Runtime Role & `FORCE ROW LEVEL SECURITY`

- **Role Segregation**: Separate database privileges into two PostgreSQL roles:
  1. **Owner / Migration Role (`DATABASE_URL_UNPOOLED`)**: Owns tables, runs idempotent DDL migrations at startup (`crates/server/src/db.rs`), and holds `BYPASSRLS` strictly for schema maintenance and the `PgListener` notification listener (`crates/server/src/live.rs`).
  2. **Application Runtime Role (`DATABASE_URL` `-pooler`)**: Connects without `SUPERUSER`, without table ownership, and explicitly with **`NOBYPASSRLS`**.
- **Unconditional Enforcement**: Enable **`ALTER TABLE ... ENABLE ROW LEVEL SECURITY`** and **`ALTER TABLE ... FORCE ROW LEVEL SECURITY`** on every tenant-scoped and shared-content table so even table-owner connections cannot accidentally skip tenant policies during normal application execution.

### 2. PgBouncer Transaction-Safe Tenant Context (`with_tenant_tx`)

Because PgBouncer returns backend connections to the pool immediately upon `COMMIT` or `ROLLBACK`, application queries against RLS-protected tables must execute inside an explicit `sqlx` transaction helper (`with_tenant_tx(pool, did_peer, persona_did, ...)`):

```sql
BEGIN;
SELECT set_config('app.current_did_peer', $1, true);
SELECT set_config('app.current_persona_did', $2, true);
-- ... tenant-scoped queries ...
COMMIT;
```

- Passing `is_local = true` to `set_config` scopes `app.current_did_peer` and `app.current_persona_did` strictly to the active transaction; PostgreSQL clears both values automatically on `COMMIT` or `ROLLBACK` before PgBouncer hands the connection to another client.
- Issuing `SET LOCAL` outside an explicit `BEGIN ... COMMIT` block silently no-ops in PostgreSQL and is prohibited; `set_config(..., true)` must only run on an active `sqlx::Transaction`.
- When evaluating query plan stability across skewed multi-tenant tables, tune `plan_cache_mode` only after measuring prepared-statement behavior on PgBouncer.

### 3. Scalar-Subquery (`InitPlan`) Policy Optimization

All RLS policies resolve the active tenant `did:peer` through a scalar subquery wrapper:

```sql
(SELECT NULLIF(current_setting('app.current_did_peer', true), ''))
```

Wrapping `NULLIF(current_setting(..., true), '')` inside `(SELECT ...)` causes the PostgreSQL planner to evaluate the GUC once per statement as an **`InitPlan`** constant rather than re-evaluating per scanned tuple, preserving B-tree index scans on `owner_did` / `did_peer` columns.

### 4. Table Policy Classification Matrix

1. **Category A — Strictly Private Single-Tenant Tables**:
   - Tables: `user_profiles`, `user_personas`, `device_sessions`, `connected_apps`, `notification_preferences`, `notification_devices`, `notifications`, `billing_ledger`, `media_assets` (private/owner records).
   - Policy: `FOR ALL` requiring `owner_did` (or `did_peer`) `= (SELECT NULLIF(current_setting('app.current_did_peer', true), ''))` in both `USING` and `WITH CHECK`.
   - Persona writes inside `user_personas` additionally preserve `owner_did` invariance so a session cannot reassign a `persona_did` to a different `owner_did`.
2. **Category B — Collaborative & Capability-Shared Tables**:
   - Tables: `scratchpads`, `scratchpad_collaborators`, `scratchpad_updates`, `works`, `work_collaborators`, `groups`, `group_members`, `invites`.
   - **`SELECT` Policy**: Granted when the row belongs to `current_did` (`owner_did = current_did`) OR when an active membership/collaborator/invite relationship exists linking `current_did` (e.g., `EXISTS (SELECT 1 FROM scratchpad_collaborators sc WHERE sc.scratchpad_id = scratchpads.id AND sc.collaborator_did = current_did AND sc.status IN ('invited', 'active'))`).
   - **`INSERT` / `UPDATE` / `DELETE` Policy**: Restricted on source tables (`scratchpads`, `works`, `groups`) to `owner_did = current_did`, and on `scratchpad_updates` strictly to the pad owner or an active `scratchpad_collaborators` row with `status = 'active' AND role IN ('owner', 'collaborator')`—enforcing reader write denial (`role = 'reader'`) at the database layer in addition to Axum handlers (`012-scratchpad`).
   - **Willow Capability Parity**: Each shared PostgreSQL predicate mirrors the future `willow25` Meadowcap `AuthorisationToken` rule: read access derives from subspace ownership or delegated read area capability, while CRDT delta append derives from delegated write area capability.
3. **Category C — Public & Pre-Auth Resolution Boundaries**:
   - **Public Read-Only Catalogs**: `dear_world_guides`, `dear_world_guide_translations`, and `i18n` localization resources remain globally readable without tenant scoping so unauthenticated onboarding and cross-account `Dear World` caches never depend on a tenant GUC.
   - **Pre-Auth Identity & Remembered Device Lookup**: Login bootstrap (`/api/auth/me`, OAuth callback, remembered slot resolution) queries `user_identities`, `identity_links`, and `device_sessions` **before** an `app.current_did_peer` session is established. These narrow lookups run exclusively through audited, minimal-surface `SECURITY DEFINER` SQL functions (pinned with `SET search_path = pg_catalog, public`) or parameterized internal lookup queries that accept an explicit verified token/subject claim and return only the resolved `did_peer` binding—never broad table scans.

### 5. `PgListener` Compatibility

The live SSE fan-out worker (`crates/server/src/live.rs`) continues to connect via `DATABASE_URL_UNPOOLED` (`009-live-ui`), while in-memory filtering in `event_matches_principal` inspects `SseTicketPrincipal.did_peer` so real-time notifications inherit the exact same tenant boundaries as PostgreSQL RLS.

### Consequences

- Missing a `WHERE` filter inside a tenant or collaborative handler fails closed (`0 rows` / RLS violation) rather than leaking cross-tenant data.
- PgBouncer transaction pooling operates safely without cross-connection `SET` leakage or `current_setting()` sequential-scan penalties.
- Database-level collaborator vs. reader checks align directly with both Axum route guards and native `willow25` Meadowcap capability bounds.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
