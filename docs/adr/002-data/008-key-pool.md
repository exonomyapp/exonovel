---
status: accepted
date: 2026-12-17
decision-makers: ExoNovel Architecture
parent: ../002-data.md
related:
  - 006-rls-tenancy.md
  - 007-neon-failover.md
  - 010-peer-pool-sync.md
  - ../005-docs-ui/003-maturity-cms.md
  - ../006-stack/002-sync-workflows.md
  - ../006-stack/004-provider-pool.md
  - ../014-agent-memory.md
---

# 002-008. Multi-Account Encrypted Credential Pool & Load-Balanced Routing

## Context and Problem Statement

ExoNovel's compiled backend, developer orchestration services, and agent tooling currently resolve external infrastructure and AI provider accounts through static environment variables (`NEON_API_KEY`, `NEON_API_KEY_BACKUP`, and single per-provider API keys). As multi-account capacity and automated workloads expand, static two-slot or single-key configuration introduces four architectural constraints:

1. **Fixed database pairing**: Dual-Neon failover (`002-007`) accommodates only a fixed Primary/Backup pair rather than an arbitrary pool of independent Neon organizations, projects, and branches.
2. **Single-key AI and automation bottlenecks**: Binding one environment credential per model or tool provider prevents transparent failover or throughput dispersion when individual keys experience rate limits (`429`), quota exhaustion (`402`/`423`), or upstream stalls.
3. **Coupled account routing metadata**: Switching across accounts—particularly across Neon organizations—requires atomically co-locating endpoints, organization/project/branch identifiers, database names, role bindings, model allowlists, and custom headers alongside the secret itself.
4. **Sequential quota exhaustion**: Primary-first fallback drains one account's quota completely before utilizing sibling credentials.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

1. **Indexed environment variables (`*_1`, `*_2`, `*_N`)**: Simple at small scale, but couples credential rotation to container restarts, scatters co-located metadata across fragmented variables, and cannot synchronize quota/cooldown state across containers.
2. **External secret manager as primary runtime router**: Isolates secrets cleanly, yet still requires a relational registry to track live per-key quota telemetry, circuit-breaker cooldowns, and Neon billing-cycle watermarks across runtimes.
3. **Encrypted centralized relational registry with co-located routing metadata**: Stores envelope-encrypted secrets paired atomically with provider configuration inside shared PostgreSQL, supporting `2..N` accounts across providers and synchronized replicas.

## Decision Outcome

Adopt **Option 3** (encrypted relational credential pool, `Status: Proposed`) governed by four architectural boundaries:

1. **Centralized registry with atomic metadata co-retrieval**: Consolidate multi-account credentials and their non-secret routing parameters (endpoints, organization/project/branch identifiers, target database sets, model constraints, quota watermarks, and circuit-breaker state) inside a single shared PostgreSQL registry extensible to new providers without schema redesign.
2. **Cryptographic isolation & DB-independent wrapping key**: Encrypt secret payloads at rest using authenticated envelope encryption (`AES-256-GCM` or external Vault transit), deriving key-encryption keys strictly from a dedicated server-side master secret decoupled from individual database connection strings so database failover never invalidates stored credentials. Restrict registry reads solely to privileged backend runtimes and never expose plaintext secrets to end-user roles, browser views, or logs.
3. **Circular-bootstrap avoidance**: Cold startup resolves an initial healthy, within-budget Neon endpoint from environment seeds or a local emergency bootstrap cache using the metadata-first sequence (`002-007`), then hydrates the full multi-organization pool from the centralized database registry.
4. **Quota- and health-aware routing policies**:
   - Dispatch stateless AI/provider requests across eligible non-cooling credentials weighted by in-flight concurrency, remaining rate-limit headroom, and least-recent usage, rotating offending keys immediately on rate-limit, quota-exhaustion, or repeated transport failures while propagating client validation errors directly.
   - Preserve strict single-writer governance (`002-007`) for stateful Neon writes (selecting lowest-quota healthy nodes and syncing standbys via pulsed replication), while distributing idempotent read queries across healthy within-watermark nodes.

### Consequences

- **Horizontal account scaling**: Infrastructure and AI capacity expand from fixed slots to `N` independent accounts across providers without code or schema rewrites.
- **Resilient quota utilization**: Rate-limited or exhausted keys isolate automatically into cooldown/exhausted states without dropping active workloads.
- **Operational trade-offs**: Cold boot still requires an initial seed credential and a persistent master wrapping secret outside PostgreSQL to unlock the encrypted pool safely.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
