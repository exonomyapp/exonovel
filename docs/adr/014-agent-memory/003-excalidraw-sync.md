---
status: proposed
date: 2026-12-15
decision-makers: ExoNovel Architecture
parent: ../014-agent-memory.md
---

# 014-003. Selective Alignment with Excalidraw-rs Memory Tooling

## Context and Problem Statement

`docs/memory-upstream.json` tracks ExoNovel's selective upstream memory-tooling baseline (`8306ad61`) from `adamosophy/Excalidraw-rs`. Through commit `ccd5f51a`, upstream modified its memory MCP servers, OpenCode model configuration, DBOS upgrade-queue patterns, and auxiliary **Archon** / **ExoFactory** orchestration scripts. Parallel sibling project **ExoFlow** (`docs/adr/011-granular-adr-workbench-and-triggers.md`) similarly established that architectural governance works best when upgrade evaluations link directly to ADRs rather than relying on informal tracking.

Four ExoNovel architectural constraints shape how upstream updates may be absorbed:

1. **4 GB zero-swap container limit**: Workspace containers cannot host Archon Bun/TypeScript workers, external gateway daemons, or Docker host orchestrators without crowding out Rust compilation and Sync Console headroom.
2. **Architectural & database divergence**: ExoNovel builds an Axum + Leptos + Neon PostgreSQL platform (`crates/app`, `crates/frontend`, `crates/server`) with `sync_console` schemas rather than Excalidraw canvas crates or `exofactory` databases.
3. **Runtime stability boundaries**: Upstream Python MCP servers require structural AST contract verification, isolated ASGI smoke testing, and vendored fallback protection before hot-swap.
4. **Neon Scale-to-Zero discipline**: Adopted workflow or session-capture patterns must avoid recurring SQL polling loops.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

1. **Wholesale upstream mirror**: Minimizes manual diffing, but pulls Archon/ExoFactory bloat, hardcoded Excalidraw crate assumptions, and external database names into ExoNovel.
2. **Full fork detachment**: Eliminates upstream drift completely, but forfeits useful upstream fixes across MCP servers, free-tier model catalogs, and session reliability patterns.
3. **Selective cherry-pick boundary with ADR-linked proposals**: Adopts vetted memory-server improvements and governance patterns while permanently excluding out-of-scope orchestrators and linking every proposal to its evaluation ADR.

## Decision Outcome

Adopt **Option 3** (selective alignment covering `8306ad61...ccd5f51a`, `Status: Proposed` for `prop-excalidraw-rs-ccd5f51a`):

1. **Scoped acceptance boundary**: Synchronize only memory-server reliability fixes, schema additions compatible with dynamic Cargo crate discovery, and vetted Free-tier model/dependency pins.
2. **Permanent exclusions**: Exclude Archon services, `archon-opencode-plugin`, `ExoFactory` host setup scripts, Excalidraw-specific factory fences, and external database names.
3. **Mandatory ADR linkage**: Require every queued tool or upstream upgrade proposal to reference a governing evaluation ADR so operational UI proposals trace directly back to documented architectural trade-offs.

### Consequences

- **Benefits**: Consolidates upstream improvements cleanly inside container memory limits while preserving ExoNovel's crate structure, Neon schema boundaries, and runtime fallback safety.
- **Risks & mitigations**: Selective cherry-picking requires ongoing boundary triage against upstream refactors, mitigated by automated AST/ASGI startup gates and vendored runtime fallback.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
