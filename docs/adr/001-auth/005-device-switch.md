# 001-005. Multi-Account Remembered Device Switching & Account Email Alias

Date: 2026-11-30
Status: Proposed (implemented in `crates/server/src/{auth,db,main}.rs` and `crates/app/src/{lib,profile}.rs`; awaiting formal ADR sign-off)
Parent: [001-auth](../001-auth.md)

## Context

Writers collaborating across shared computers, classrooms, or personal test accounts frequently sign into multiple `did:peer` accounts on the same browser or device. Re-running full external SSO sign-out/sign-in every time two collaborators hand off a shared device introduces friction—while switching accounts must never weaken primary session verification, leak cross-account `did:peer` ownership, or rely on browser `localStorage`. Users also need a clean way to update their Profile contact/login email alias (`PUT /api/account/email`) without disturbing their underlying `did:peer` ownership key ([001-did-peer](001-did-peer.md)).

## Decision

1. **Server-Tracked Device Session Slots (`device_sessions` Table)**:
   - Store remembered device sessions in Neon PostgreSQL (`device_sessions`: `slot_id`, `slot_token_hash` SHA-256, `auth_user_id`, `did_peer`, `revoked`, `last_used_at`, `expires_at` 30-day TTL).
   - Never store raw slot tokens in PostgreSQL or browser `localStorage`/`sessionStorage`; browsers hold only compact HMAC-SHA256-signed `HttpOnly; Secure; SameSite=None; Partitioned` cookies (`exo_device_accounts` for remembered slots and `exo_active_account` for the selected slot).
2. **Primary Session vs. Active Account Separation (`PrimaryAuthUser` vs. `AuthUser`)**:
   - `PrimaryAuthUser` always authenticates the underlying Neon Better Auth / bearer session before remembering, switching, or forgetting any device slot, and all mutations enforce `verify_same_origin`.
   - When an authenticated device visits or calls `POST /api/auth/remember-device`, `remember_device_session` links or refreshes that account's `(slot_id, raw_token)` in `exo_device_accounts`.
   - Selecting another remembered user in the top-right Avatar dropdown (`Switch Account on This Device`) posts `{ slotId }` to `POST /api/auth/switch-account`, verifies the slot hash + expiry (`verify_device_slot`), touches `last_used_at`, sets `exo_active_account`, and reloads cleanly into that user's `did:peer` workspace while preserving zero cross-contamination of authored content (`owner_did`).
   - Users can remove any remembered account from the device at any time via `POST /api/auth/forget-device-account` (revoking `device_sessions.revoked = TRUE` and clearing the slot cookie).
3. **Inline Account Email Alias Editing (`PUT /api/account/email`)**:
   - **Profile -> Overview** displays the signed-in user's Account Email with an inline edit control backed by `PUT /api/account/email` (`update_user_email`).
   - The server normalizes email format, enforces case-insensitive uniqueness across `user_identities`, updates the alias cleanly without altering `did_peer`, and emits an immediate live SSE `profile` patch (`changed_fields: ["email"]`).

## Consequences

- Collaborators sharing a device switch between each other's `did:peer` accounts—and between Personas under their own `did:peer`—from one unified Avatar dropdown with server-enforced revocation and zero `localStorage`.
- Updating an account's email alias updates login/profile metadata cleanly while keeping `did:peer` ownership invariant.
