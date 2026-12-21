---
status: accepted
date: 2026-11-19
decision-makers: ExoNovel Architecture
status-note: "in active implementation"
---

# 005. Docs Reader UI, Auth Gate & Admin Access Control

## Context and Problem Statement

ExoNovel's product documentation (`docs/` and `AGENTS.md`) is **private**—not a public part of the website and completely separate from `exosystems.net`. The standalone **ExoNovel** application (`https://exonovel.exosystems.net`) includes its own built-in **Leptos** Markdown documentation reader protected behind Neon Managed Better Auth and an admin-controlled access list.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

1. **ExoNovel-Only Scope & Leptos Implementation**: The Docs Reader lives inside the independent **ExoNovel** Leptos application (never inside `exosystems.net`), rendered in Rust/Leptos (`comrak` + `ammonia` sanitization) and backed by Axum endpoints that verify Neon Better Auth tokens (`NEON_AUTH_JWKS_URL`).
2. **GitHub-Inspired Visual Theme ("GitHubish")**: All application framing—sticky navbar controls, language switcher, user Avatar menu (top-right circular Avatar on mobile replacing any hamburger toggle), underline Profile tabs, split-sidebar Preferences layout, Markdown reader, and MADR CMS cards—follows a clean, bordered, GitHub-inspired interface with system/light/dark parity, tabular numerals, and zero unsolicited overlay clutter or pill noise.
3. **Clean Workspace Home, Universal Preferences & Private English-Only Docs/Admin Gate**: Signed-in users land on a clean `ExoNovel` workspace header card (with no `"Welcome"` greeting banner or oversized home avatar, and no docs mention unless allowlisted) and have access to **Preferences** (personal preferences, avatar uploads, profile-backed return navigation in `user_profiles`, and **Connected External Apps** for linking or selectively revoking optional integrations such as Google Drive without terminating ExoNovel login). As soon as `exonomyapp@gmail.com` or an enabled `did:peer` entry in `docs_access_allowlist` signs in, strictly English-only (`lang="en" dir="ltr"`) **Docs Reader** / **Admin Services** and **Google Drive** become visible in navigation; site-admin panels inside Preferences remain restricted to `exonomyapp@gmail.com` in English only.
4. **Reader, Explorer, Google Drive Archive & Maturity CMS Evolution**: Authorized users get a full GitHub Flavored Markdown reader with a **statefully collapsible and resizable** left-hand navigation tree, search filter, right-rail heading outline, light/dark themes, and an integrated **Google Drive Workspace** (1-click SSO-assisted launch, full docs archive backup, chat transcript Markdown export, and activity/trash management). Under [003-cms](005-docs-ui/003-cms.md), this reader evolves into a **Neon PostgreSQL MADR 4.0.0 & Tooling Maturity CMS** so ExoNovel tracks `on-hold` requirements, links ADRs to required tool versions across all ecosystems (including `dbos`, `LadybugDB`, `codebase-memory-mcp`, and `OpenCode`), and captures release-driven feature proposals directly in-app.

### Consequences

* Good, because the decision provides an unambiguous architectural contract for implementation and review.
* Bad, because changes to this boundary require updating dependent specifications and verification checks.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.

## More Information

### Sub-ADRs

- [001-reader](005-docs-ui/001-reader.md) — Left-nav explorer (collapsible/resizable) & Markdown reader UI
- [002-gate](005-docs-ui/002-gate.md) — Better Auth sign-in gate & Admin access preferences
- [003-cms](005-docs-ui/003-cms.md) — Data-Driven ADR & Tooling Maturity CMS (MADR 4.0.0 + Neon PostgreSQL)
- [004-inference](005-docs-ui/004-inference.md) — Headless `OpenCode` Inference Providers, Live `/v1/models` Discovery & Cross-Provider Failover
- [005-admin-services](005-docs-ui/005-admin-services.md) — Unified **Admin Services** (`Docs & ADRs` Rename), Multi-Ecosystem Version Matrix & Single-Click GitHub Actions Upgrade Control Plane
