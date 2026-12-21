---
status: proposed
date: 2026-11-19
decision-makers: ExoNovel Architecture
parent: ../004-pay.md
---

# 004-002. Author Paywall Gating & Entitlements

## Context and Problem Statement

Architectural specification for **004-002. Author Paywall Gating & Entitlements**.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

- **Granularity**: Authors can gate a full published work, specific chapters/episodes, or curated story-architecture bundles.
- **Entitlement Storage**: Payment webhooks (Stripe or on-chain/WalletConnect verification) write an entitlement row `(buyer_did, resource_id, grant_type, expires_at)` to Neon Postgres.
- **Cross-Platform Access**: Because entitlements bind to the buyer's `did:peer`, purchasing on Web unlocks reading on Linux, macOS, Windows, Android, and iOS automatically.
- **Supported Models & Previews**: Supports one-time purchase, recurring author membership, pay-per-chapter unlocks, tipping, and per-project configurable free previews (such as opening chapters or public character profiles).

### Consequences

* Good, because the decision provides an unambiguous architectural contract for implementation and review.
* Bad, because changes to this boundary require updating dependent specifications and verification checks.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
