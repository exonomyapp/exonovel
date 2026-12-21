---
status: accepted
date: 2026-11-21
decision-makers: ExoNovel Architecture
parent: ../002-data.md
status-note: "Implementation staged alongside `003-content`"
---

# 002-005. Loro CRDT Real-Time Co-Editing & History Architecture

## Context and Problem Statement

Per [002-003](003-crdt-report.md), **Loro (`loro` `1.18.0`)** serves as ExoNovel's real-time simultaneous collaboration and offline-merging CRDT engine across Web (Rust → WASM in Leptos), Desktop (Linux, macOS, Windows), and Mobile (Android, iOS).

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

### 1. Core Loro CRDT Primitives Mapped to ExoNovel Objects
- **`LoroTree` (Movable Tree CRDT)**:
  - Represents each Book's structural hierarchy (**`Book → Parts → Chapters → Scenes`**) and **Story Bible** folder/category trees.
  - Multiple co-authors working online or offline can simultaneously drag, reorder, split, nest, or move chapters and scenes between Parts with guaranteed convergence and zero duplicate nodes or cyclic parent loops.
- **`LoroText` (Fugue + Peritext-Style Rich Text)**:
  - Represents chapter/scene manuscript prose, dialogue beats, and screenplay descriptions.
  - Supports concurrent character-level edits alongside rich-text marks (bold, italics, underline, links, inline comment anchors, and revision spans) with deterministic styling resolution.
- **`LoroMap`, `LoroList`, and `LoroMovableList`**:
  - Models structured entity fields (character traits, timeline coordinates, scene POV/location tags, language tags, inline comment threads, and contributor attributions).
  - Leverages `loro 1.18.0` safety checks (`ConcurrentOpsWithSamePeerID` prevention and `LoroMovableList` element tracking across snapshots/checkouts) so offline merges never silently fork history.
- **DAG Version History & Time Travel (`Frontiers` / `VersionVector` / `checkout`)**:
  - Records causal edit graphs natively so authors can browse draft history, inspect who wrote which passage, rewind to any historical frontier, or branch/fork a Story Architecture work cleanly.
- **`EphemeralStore`, Stable `LoroText` Cursors & Live Collaborator Presence (Transient Telemetry)**:
  - **Edit-Resilient Anchors (`LoroText::get_cursor` + `LoroDoc::get_cursor_pos`)**: Relying on raw integer character offsets breaks collaborator cursor positions whenever upstream peers concurrently insert or delete text. Clients anchor each collaborator's caret (`focus`) and selection (`anchor`) across both `"title"` and `"body"` containers using Loro's item-ID-bound **`Cursor`** (`text.get_cursor(offset, CursorStickSide::Left | Right)`), plus bounded character offsets as a transient fallback when a presence packet arrives ahead of its CRDT delta. Whenever remote `LoroText` deltas merge into the local `LoroDoc`, calling `doc.get_cursor_pos(&cursor)` recalculates the collaborator's exact up-to-date document offset automatically so remote carets track text shifts cleanly without jitter.
  - **Key-Level Presence Sync (`EphemeralStore`) & Color/Typing Semantics**: Rather than writing pointer positions or typing state into persistent Loro OpLogs or Willow storage, transient collaborator presence uses Loro's **`EphemeralStore`** pattern—a timestamped Last-Write-Wins (LWW) key-value store with fine-grained delta broadcasting and automatic expiration timeouts (default `35s` cursor TTL + `2.4s` typing decay + explicit disconnect removal). The document owner keeps the default green color (`#047857`), while each engaged collaborator selects a distinct random non-green color used identically across their cursor caret, selection highlight, typing name pill, and collaborator activity LED. Each peer writes strictly its own key containing `{ clientId, didPeer, personaDid, displayName, avatarThumbUrl, color, field, headCursorB64, anchorCursorB64, isTyping, updatedAtMs }`.
  - **Visual Roster & Accessibility**: Active document occupants surface in the document occupancy strip (`aria-live="polite"` join/leave summaries), while high-frequency moving cursor carets and typing-only floating collaborator Display Name pills (`isTyping == true`) render purely visually (`aria-hidden="true"`, `pointer-events: none`) so screen readers stay uncluttered.

### 2. Dual Persistence & Transport Across Cloud (Neon) and Native (`willow25` + `iroh`)
- **In Neon PostgreSQL (Centralized Web + Cloud Backup)**:
  - `crdt_updates` / `scratchpad_updates`: Stores signed incremental Loro binary deltas keyed by `(doc_id, peer_did / author_did, author_persona_did, frontiers_hash, willow_* coordinates)`. Never stores transient `EphemeralStore` cursor frames in PostgreSQL.
  - `crdt_snapshots`: Stores periodic compacted Loro snapshots (`shallow` or full state snapshots) for fast initial document hydration in browsers.
- **Live Presence (`EphemeralStore`) & Delta Transport — Both `iroh-gossip` AND WebSockets + In-Memory `LiveBus` SSE**:
  - **Native Peers (Desktop/Mobile)**: Stream Loro incremental deltas and `EphemeralStore` cursor frames directly over **`iroh-gossip`** (`v0.102.0`, QUIC/UDP P2P and LAN).
  - **Web Browsers (WASM Leptos)**: Web clients exchange CRDT updates (`expectedDid`-fenced REST sync + SSE broadcast) and `EphemeralStore` cursor frames over **secure WebSockets (`wss://`)** when proxy upgrades succeed, **and seamlessly via throttled `POST /api/scratchpad/presence` + in-memory `LiveBus` SSE (`presence_cursor` and `"cursor"` attached to `loro_delta`)** whenever a reverse proxy strips WebSocket upgrade headers—so cursor carets and typing labels always arrive in lockstep with text updates with zero PostgreSQL writes.
  - **Offline Sync & Relocatable Storage**: Compacted Loro snapshots and delta ranges map directly to `willow25` paths (`/works/{work_id}/crdt/snapshots/...` and `/deltas/...`) addressed by SHA-256 `payload_digest` and synchronized over **`iroh-docs` / `iroh-blobs`**.
  - **Bidirectional Relocation (Neon ↔ Willow)**: Because Loro state merges solely by causal DAG updates and deterministic snapshots, a user can flip cleanly to local-only `willow25` and later re-import their local Willow store back into Neon PostgreSQL without conflicts or duplicate revisions.

### 3. WASM Bundle & Server Alignment
- Both `crates/server` (Axum native) and `crates/frontend` (Leptos WASM) run the exact same `loro` Rust crate family (`1.18+`), guaranteeing identical binary encoding, stable cursor serialization, and merge semantics across every client and server.

### Consequences

* Good, because the decision provides an unambiguous architectural contract for implementation and review.
* Bad, because changes to this boundary require updating dependent specifications and verification checks.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
