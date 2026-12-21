---
status: accepted
date: 2026-11-19
decision-makers: ExoNovel Architecture
parent: ../001-auth.md
status-note: "core principle) / Proposed (key custody details"
---

# 001-001. `did:peer` as Primary Ownership Key & Convenience SSO Resolution

## Context and Problem Statement

Clarification from review: earlier phrasing ("mapped to a `did:peer`, never the primary ownership key") created ambiguity around whether another ownership key exists.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

1. **`did:peer` Is the Sole Primary Ownership Key**:
   - There is **no** other ownership key in ExoNovel.
   - Every authored artifact (`works`, `chapters`, `scenes`, `characters`, `plots`, `timelines`, `themes`, `forks`) stores `owner_did` referencing the author's `did:peer` string.
   - Provider IDs (Google `sub`, GitHub `id`), emails, and Better Auth `user.id` UUIDs are **authentication/login aliases only**—they look up or unlock the user's `did:peer`, and never own content directly.

2. **Convenience SSO Unlocks the Full Primary Path**:
   - Signing in via **Google** or **GitHub** (Neon Better Auth) is not a second-class account tier.
   - As soon as SSO completes:
     1. Backend queries Neon Postgres for an existing `identity_links(provider, subject) -> did_peer`.
     2. **Existing user**: Resolves their `did:peer`, unlocks their managed key handle (if custodial) or attaches their active `did:peer` claim to the session.
     3. **New user**: Automatically runs the primary-path initialization on their behalf—mints an Ed25519 keypair wrapped under the **DIF `did:peer:4` (`numalgo 4`)** short form (`did:peer:4zQm...`, derived via SHA2-256 multihash `[0x12, 0x20]` of the `0x0200` multicodec-prefixed compact JSON Multikey input document, with deterministic long-form `did:peer:4zQm...:<encoded-doc>` resolution on demand), seals the private key in Postgres (or Vault Transit), creates the default persona record (`user_personas`), and returns an active `did:peer` session. Legacy `did:peer:0z...` identifiers created before the `did:peer:4` upgrade remain accepted and seamlessly authenticated across all endpoints and RLS policies (`LIKE 'did:peer:%'`).
   - Result: An SSO or credential user receives the exact same `did:peer:4` ownership, persona, sharing, CRDT drafting, and paywall capabilities—and may export/claim self-custody later without altering their `did:peer`.

### Consequences

* Good, because the decision provides an unambiguous architectural contract for implementation and review.
* Bad, because changes to this boundary require updating dependent specifications and verification checks.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
