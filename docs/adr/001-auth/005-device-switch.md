# 001-005. Multi-Account Remembered Device Switching & Account Email Alias

Date: 2026-11-30
Status: Accepted (implemented in `crates/server/src/{auth,db,main}.rs` and `crates/app/src/{lib,models,profile}.rs`)
Parent: [001-auth](../001-auth.md)

## Context

Writers collaborating across shared computers, classrooms, or personal test accounts frequently sign into multiple `did:peer` accounts on the same browser or device. Re-running full external SSO sign-out/sign-in every time two collaborators hand off a shared device introduces friction—while switching accounts must never weaken primary session verification, leak cross-account `did:peer` ownership, freeze UI state on transient errors, or rely on browser `localStorage`. Users also need a clean way to add another account directly from the Avatar menu, switch bidirectionally (`A <-> B`) without page reloads, sign back into another account immediately after signing out, and update their Profile contact/login email alias (`PUT /api/account/email`) without disturbing their underlying `did:peer` ownership key ([001-did-peer](001-did-peer.md)).

## Decision

1. **Server-Tracked Device Session Slots (`device_sessions` Table)**:
   - Store remembered device sessions in Neon PostgreSQL (`device_sessions`: `slot_id`, `slot_token_hash` SHA-256, `auth_user_id`, `did_peer`, `revoked`, `last_used_at`, `expires_at` 30-day TTL).
   - Never store raw slot tokens in PostgreSQL or browser `localStorage`; browsers hold compact HMAC-SHA256-signed `HttpOnly; Secure; SameSite=None; Partitioned` cookies (`exo_device_accounts` for remembered slots and `exo_active_account` for the selected slot).
2. **Primary Session vs. Active Account Separation, Bidirectional In-Place Switching & Cache-Free Auth**:
   - `PrimaryAuthUser` always authenticates the underlying Neon Better Auth / bearer session before remembering, switching, or forgetting any device slot, and all mutations enforce `verify_same_origin` (evaluating forwarded host headers cleanly ahead of `HOST`).
   - API endpoints under `/api/*` emit `Cache-Control: no-store, no-cache, must-revalidate`, and client auth requests (`fetch_session_jwt`, `load_authenticated_user`, device account calls) use `RequestCache::NoStore` so browser HTTP caches never serve stale `/token` or `/api/auth/me` payloads immediately after signing out or switching identities.
   - `POST /api/auth/switch-account` verifies `{ slotId }` against `device_sessions`, touches `last_used_at`, sets `exo_active_account`, and returns `{ ok, authenticated, user, accounts }` (`SwitchAccountResponse`), allowing the client to swap `current_user` and remembered accounts **in-place without signing out or reloading the page**, tear down and restart the global SSE connector cleanly per `(auth_user_id, did_peer)`, and surface localized error toasts on failure without freezing buttons.
   - `POST /api/auth/sign-out` clears the active session slot (`exo_active_account`) alongside the auth session so signing out and immediately signing in as a second account updates the UI to the newly signed-in user without a manual refresh.
   - Selecting **`Add Account`** (`device_acct_add`) at the bottom of the Avatar dropdown clears only the active session cleanly (preserving remembered device slots), remembers short-lived OAuth transition intent in `sessionStorage` (`exo_adding_account`) across external SSO redirects when needed, and opens the Sign-In view directly without requiring manual sign-out first.
   - Inside the remembered accounts list, the active account renders a quiet checkmark (`✓`, `.exo-acct-current-check`) instead of redundant `"Signed in"` pills.
   - Users can remove any remembered account from the device at any time via `POST /api/auth/forget-device-account` (revoking `device_sessions.revoked = TRUE` and clearing the slot cookie).
3. **Inline Account Email Alias Editing (`PUT /api/account/email`)**:
   - **Profile -> Overview** displays the signed-in user's Account Email with an inline edit control backed by `PUT /api/account/email` (`update_user_email`).
   - The server normalizes email format, enforces case-insensitive uniqueness across `user_identities`, updates the alias cleanly without altering `did_peer`, and emits an immediate live SSE `profile` patch (`changed_fields: ["email"]`).

## Consequences

- Collaborators sharing a device switch bidirectionally between each other's `did:peer` accounts, add new accounts in one click, and switch Personas under their own `did:peer` from one unified Avatar dropdown with server-enforced revocation and zero reloads or `localStorage` credential storage.
- Updating an account's email alias updates login/profile metadata cleanly while keeping `did:peer` ownership invariant.
