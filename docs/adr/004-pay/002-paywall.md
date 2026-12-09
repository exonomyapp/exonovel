# 004-002. Author Paywall Gating & Entitlements

Date: 2026-11-19
Status: Proposed
Parent: [004-pay](../004-pay.md)

## Architecture

- **Granularity**: Authors can gate a full published work, specific chapters/episodes, or curated story-architecture bundles.
- **Entitlement Storage**: Payment webhooks (Stripe or on-chain/WalletConnect verification) write an entitlement row `(buyer_did, resource_id, grant_type, expires_at)` to Neon Postgres.
- **Cross-Platform Access**: Because entitlements bind to the buyer's `did:peer`, purchasing on Web unlocks reading on Linux, macOS, Windows, Android, and iOS automatically.
- **Supported Models & Previews**: Supports one-time purchase, recurring author membership, pay-per-chapter unlocks, tipping, and per-project configurable free previews (such as opening chapters or public character profiles).
