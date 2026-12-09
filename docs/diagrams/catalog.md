# Architecture Diagrams

Date: 2026-12-08
Status: Active

## 1. Inclusion & Exclusion Criteria

Excalidraw diagrams (paired with transparent SVG exports) apply to architecture records involving two or more of the following characteristics:

1. **Cross-Boundary Data & Capability Flow**: State or permissions cross browser, server, database, or offline storage boundaries.
2. **Ordered Lifecycle & Cleanup Rules**: Operations require strict sequencing, such as listener teardown prior to loading another account workspace.
3. **Multi-Role Governance & Approvals**: Distinct permission roles (such as `Collaborator`, `Reader`, or `Admin`) interact over shared work.
4. **Coordinated Background Pipelines**: Independent services synchronize via events or shared tables, such as doc indexing, symbol lookup, and shared notes.

### Exclusions

- Individual UI screens, standalone forms, and button layouts.
- Flat lists of preferences or database columns.
- External systems not designed within ExoNovel.

### Drawing Standards

- **Transparent background**: Every diagram adapts cleanly to both Light and Dark themes without a fixed white or black box behind it.
- **Unique layout per idea**: Each diagram is drawn with shapes and flows that match how that specific system actually works, rather than reusing one fixed template.
- **Plain labels**: Text inside shapes stays concise and direct for project managers and engineers alike.

---

## 2. Diagram Inventory

| ID | File Name | Shown In | What It Explains | Status |
| :--- | :--- | :--- | :--- | :--- |
| **D-01** | `tenancy-overview` | [Tenancy Architecture](../architecture/tenancy-architecture.md) (§1) | How each account keeps its own keys, drafts, and wallet strictly separate while letting one user switch public `@Persona` names | Active |
| **D-02** | `session-fsm-lifecycle` | [Tenancy Architecture](../architecture/tenancy-architecture.md) (§2) | Step-by-step cleanup when switching accounts, plus safeguards that stop background saves or stale tabs from overwriting the wrong user | Active |
| **D-03** | `postgres-rls-pgbouncer` | [Tenancy Architecture](../architecture/tenancy-architecture.md) (§3) | How shared pooled database connections isolate each user's rows for the duration of a single transaction | Active |
| **D-04** | `loro-cursor-presence` | [Tenancy Architecture](../architecture/tenancy-architecture.md) (§4) | How live typing cursors travel separately from saved edits so cursor movement never clutters document history | Active |
| **D-05** | `agent-memory-pipeline` | [014-agent-memory](../adr/014-agent-memory.md) | How file updates trigger doc indexing, code symbol scanning, and local classification while syncing lessons across accounts | Active |
| **D-06** | `consensus-publishing-flow` | [017-consensus-publishing](../adr/017-consensus-publishing.md) | How paired Research and Consensus desks verify facts, publish majority editions with optional dissent notes, and keep working offline | Active |
| **D-07** | `writers-desk-publishing` | [011-desk](../adr/011-desk.md) | How starters, reusable characters/plots/timelines/themes, remix permissions, and publishing tiers work together on the Writer's Desk | Active |
| **D-08** | `willow-iroh-offline-sync` | [002-002-iroh](../adr/002-data/002-iroh.md) & [002-001-neon](../adr/002-data/001-neon.md) | How offline edits sync directly between devices over peer-to-peer links and merge safely back into PostgreSQL | Candidate |
| **D-09** | `payment-rails-payout-ledger` | [004-pay](../adr/004-pay.md) & [004-002-paywall](../adr/004-pay/002-paywall.md) | How reader payments, paywall access, multi-currency balances, and co-author royalty splits flow through the ledger | Candidate |
| **D-10** | `admin-services-upgrade-dispatch` | [005-005-admin-services](../adr/005-docs-ui/005-admin-services.md) | How **Admin Services** checks for updates, waits for manual operator approval, and runs upgrades through GitHub Actions | Candidate |
| **D-11** | `source-snapshot-citation-chain` | [015-source-snapshots](../adr/015-source-snapshots.md) & [016-character-agents](../adr/016-character-agents.md) | How cited sources are saved as tamper-evident snapshots and how AI character contributions stay labeled separately from human writing | Candidate |
| **D-12** | `opencode-independent-verifier` | [014-001-opencode-verifier](../adr/014-agent-memory/001-opencode-verifier.md) | How an independent read-only checker reviews changes against docs and code symbols before deployment | Candidate |
