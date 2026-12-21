---
status: proposed
date: 2026-12-08
decision-makers: ExoNovel Architecture
related:
  - 002-data.md
  - 002-data/002-iroh.md
  - 003-content.md
  - 012-scratchpad.md
  - 017-consensus-publishing.md
status-note: "system primitive proven by Research Desk citation workflows in `docs/testing/{world-cast,ux-script}.md`"
---

# 015. Preserved Writer-Bound Local Static Snapshots of Cited Sources

## Context and Problem Statement

Writers collaborating inside ExoNovel's daily-news Co-diaries, journalistic nonfiction works, and verification workflows (such as the **Research & Fact Verification** desks in `docs/testing/world-cast.md`) routinely cite external news dispatches, municipal notices, and social media posts. External links suffer rapid link rot, silent post-publication edits, geofencing, takedowns, or blackout unavailability. Relying on mutable third-party URLs destroys evidentiary traceability when co-writers verify claims or revisit drafts months later.

ExoNovel therefore requires an explicit system capability—independent of any single story—that captures, verifies, and preserves **writer-bound local static snapshots** of cited external sources so primary citation evidence stays intact across sessions, collaborations, and offline P2P sync.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

### 1. Writer-Bound Capture & Content-Addressed Integrity (`did:peer:4`)
- **Explicit Ownership Binding**: Every snapshot record (`cited_sources` / `source_snapshots`) is bound strictly to the citing writer's `did:peer:4` identity (`owner_did`) alongside optional active persona provenance (`author_persona_did`).
- **Immutable Content Hash**: At capture time, ExoNovel computes a canonical `SHA-256` digest over the sanitized extracted reader document + media manifest (`snapshot_sha256`), capturing `canonical_url`, HTTP fetch timestamp (`captured_at_utc`), HTTP status/headers summary, and optional page title/byline metadata.
- **No Unbounded Link Crawling**: Captures occur strictly upon explicit writer citation or archive action inside a Scratchpad, Research Desk, or Work—never via automated background scraping.

### 2. Dual Storage Parity (Local Device / `willow25` + Encrypted Neon / Object Store)
- **Local-First & Offline Survival (`002-002` parity)**: Each snapshot carries deterministic `willow_namespace`, `willow_subspace`, `willow_path`, and `willow_timestamp_us` coordinates so native desktop/mobile installs can replicate cited proof packs peer-to-peer over `willow25` + `iroh` during internet shutdowns or censorship events.
- **Hosted Web Storage**: On Web, compact citation metadata resides in PostgreSQL protected by `FORCE ROW LEVEL SECURITY` (`002-006`) tied to `owner_did` and shared workspace grants, while sanitized static HTML/markdown extracts and cited image/asset blobs reside in content-addressed object storage (`002-001`).

### 3. Safe Rendering, Research Desk Integration & Fair-Use Scope
- **Zero Active Script Execution**: Snapshots strip `<script>`, tracking beacons, inline event handlers, and remote font/iframe exfiltration vectors on capture; the UI renders sanitized text/markdown extracts cleanly or serves sandboxed static previews (`Content-Security-Policy: sandbox`) without trusting external DOM scripts.
- **Citation Linking Inside Co-Diaries & Research Desks**: `scratchpads` and `works` link to `source_snapshot_id` + `snapshot_sha256` instead of bare unverified URLs, allowing `Collaborators` and read-only `Readers` in verification groups ([017-consensus-publishing](017-consensus-publishing.md)) to inspect the exact state of a referenced source at the moment it was cited.
- **Access Control Matching Host Work**: A snapshot remains private to its capturing writer (`owner_did`) until attached to a shared Scratchpad, Group, or published Work, inheriting that workspace's `Collaborators`/`Readers` and paywall entitlements without creating an unrestricted public mirror of third-party outlets.

### Consequences

* Good, because the decision provides an unambiguous architectural contract for implementation and review.
* Bad, because changes to this boundary require updating dependent specifications and verification checks.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
