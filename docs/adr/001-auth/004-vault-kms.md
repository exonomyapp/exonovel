---
status: proposed
date: 2026-11-19
decision-makers: ExoNovel Architecture
parent: ../001-auth.md
---

# 001-004. HashiCorp Vault vs Neon Better Auth

## Context and Problem Statement

Evaluates **HashiCorp Vault** (`developer.hashicorp.com/vault`) as an infrastructure key-management layer alongside **Neon Better Auth**.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

Chosen option: **Adopted architecture** documented in the sections below.

### Consequences

* Good, because the decision provides an unambiguous architectural contract for implementation and review.
* Bad, because changes to this boundary require updating dependent specifications and verification checks.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.

## More Information

### Research Findings: Complementary Layers, Not Competitors

| System | Layer | What It Does | What It Does Not Do |
| :--- | :--- | :--- | :--- |
| **Neon Better Auth** | Application Auth & Sessions | Handles Google/GitHub OAuth callbacks, email/password, session cookies, JWTs (`neon_auth` schema in Neon Postgres) | Not an HSM/KMS for isolating master encryption keys outside the database |
| **HashiCorp Vault (Transit Engine)** | Infrastructure KMS / Cryptography-as-a-Service | Encrypts, decrypts, and signs payloads via API (`/transit/encrypt`, `/transit/sign`) with versioned, auto-rotated keys that **never leave Vault memory** | Does not manage user login flows, OAuth redirects, or browser sessions |

### Where Vault Fits in ExoNovel

Vault is **not needed for standard login sessions** (Neon Better Auth already handles session management). However, Vault Transit solves one specific high-security requirement created by ExoNovel's **Convenience SSO -> `did:peer`** flow:

- When a new user signs up via Google/GitHub and the server mints a `did:peer` keypair on their behalf, the private key must be stored safely until exported to a local device wallet.
- When a user connects optional external SSO apps (Google Drive, GitHub, and future providers under `001-auth` Section 7), their `connected_apps.encrypted_refresh_token` credentials must remain protected at rest in PostgreSQL until access is revoked in Preferences.
- **Without Vault**: Custodial `did:peer` private keys and `connected_apps` refresh tokens are encrypted using an application env var (`MASTER_KEY`) and stored in Postgres.
- **With Vault Transit**: The server sends newly minted `did:peer` keys and `connected_apps` OAuth refresh tokens to Vault Transit to encrypt; only ciphertext is stored in Postgres. A database compromise cannot expose custodial keys or third-party OAuth grants because the wrapping key never enters the app database or app memory.

### Deployment Options

- **Option A (Lean Start)**: Use Neon Better Auth + env-managed envelope encryption in Postgres now; add Vault Transit before production custodial key scale.
- **Option B (Vault From Day One)**: Provision HCP Vault / self-hosted Vault Transit immediately to wrap all SSO-minted `did:peer` keys, `connected_apps` OAuth refresh tokens, and sensitive paywall credentials.
