---
status: accepted
date: 2026-11-19
decision-makers: ExoNovel Architecture
parent: ../004-pay.md
status-note: "AOTA"
---

# 004-001. Payment Rails: Fiat (Stripe) vs Web3 Wallets

## Context and Problem Statement

See architectural context and supporting specifications recorded in this ADR.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

Support **all three rails side-by-side**—**Stripe**, **Reown AppKit (MetaMask + 500+ wallets)**, and **Privy/Dynamic embedded wallets**—normalized into a single `did:peer` entitlement ledger so neither authors nor readers are forced onto one payment mechanism.

### Consequences

* Good, because the decision provides an unambiguous architectural contract for implementation and review.
* Bad, because changes to this boundary require updating dependent specifications and verification checks.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.

## More Information

### Research Comparison (2025–2026 Creator Platforms)

| Rail | Provider / Standard | Strengths | Considerations |
| :--- | :--- | :--- | :--- |
| **Fiat Cards & Wallets** | **Stripe** (Checkout, Apple/Google Pay, Connect, Crypto Onramp) | Highest reader conversion; global cards, recurring subscriptions, and Connect author payouts | Platform fees, chargebacks, KYC/payout country rules |
| **Multi-Wallet Web3** | **Reown AppKit** *(WalletConnect)* + **MetaMask** + **USDC on L2 (Base/Arbitrum)** | Connects MetaMask + 500+ wallets + email embedded wallets; instant global settlement, zero chargebacks | Readers need crypto or fiat-to-crypto onramp |
| **Consumer Embedded Wallet** | **Privy** / **Dynamic** | Invisible non-custodial wallet from Google/Email + fiat onramp | Third-party SDK/pricing dependency |
