---
status: accepted
date: 2026-12-09
decision-makers: ExoNovel Architecture
parent: ../005-docs-ui.md
related:
  - 003-cms.md
  - 004-inference.md
  - ../../006-stack/001-releases.md
  - ../../006-stack/002-sync-workflows.md
  - ../../014-agent-memory.md
---

# 005-005. Admin Services & Multi-Ecosystem Tooling Upgrade Control Plane

## Context and Problem Statement

In the active Rust/Leptos application (`crates/app/src/cms.rs`, `crates/app/src/lib.rs`, `crates/server/src/cms.rs`), administrative documentation, MADR editing, inference configuration, ops tasks, and `Tooling & Proposals` currently sit under the top-level label **`Docs & ADRs`**. Because the workspace now spans multiple runtime ecosystems beyond Cargo crates—including Python packages (`LadybugDB`, `onnxruntime`, `uvicorn`, `uv`), standalone CLI binaries (`OpenCode`, `codebase-memory-mcp`), Node/DBOS workflow & test packages (`@dbos-inc/dbos-sdk`, `pg`, `@playwright/test`), GitHub Actions workflow actions, and Dependabot pull requests/branches—keeping dependency inventory split across static tables, separate admin screens, and manual GitHub UI checks fragments operational visibility.

Operators need one unified admin control plane inside ExoNovel without relaxing ExoNovel's strict rule against silent automatic upgrades ([005-003](003-cms.md)).

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

### 1. Rename Top-Level Admin Destination: `Docs & ADRs` -> `Admin Services`
- Rename the admin-gated navigation destination from **`Docs & ADRs`** to **`Admin Services`** across User Chip menus, return-link breadcrumbs (`← Admin Services`), and CMS header (`<h1>`), keeping all internal tools and management UI chrome and editorial fields strictly in English (`lang="en" dir="ltr"`, never localized into non-English `.ftl` packs).
- Preserve all existing child workbenches inside `Admin Services`: **ADRs & Docs**, **Tooling & Releases** (upgraded from `Tooling & Proposals`), **Inference Runtimes**, **Owner & Ops Tasks**, and **Allowlist & Identities**.

### 2. Unified Multi-Ecosystem Inventory Matrix (No Unattended Auto-Upgrades)
Expand `Tooling & Proposals` into a live PostgreSQL-backed **Tooling & Releases** console tracking **installed vs. latest verified upstream versions** across all 6 ecosystems on one screen:

| Ecosystem | Source of Truth (Installed / Declared) | Upstream Discovery Channel | Parity & Action Behavior |
| :--- | :--- | :--- | :--- |
| **Rust Crates** | `Cargo.toml` / `Cargo.lock` (`crates/*`) | `crates.io` JSON API | Tracks declared range, lockfile resolved version, and breaking major readiness separately from `on-hold` watchlist crates |
| **Python Runtime** | Container `.dist-info/METADATA` (`ladybug` / `LadybugDB`, `onnxruntime` / `Julia-1-ONNX`, `mcp`, `uvicorn`, `uv`) | PyPI JSON API (`/pypi/<pkg>/json`) + `LadybugDB/ladybug` GitHub releases | Surfaces exact installed vs. latest PyPI version and auto-opens upgrade proposals when LadybugDB or inference runtimes drift |
| **Standalone CLI Binaries** | `opencode --version`, `codebase-memory-mcp --version` | GitHub `releases/latest` + `SHA256SUMS` / `checksums.txt` | Displays installed binary version, verified release tag, changelog link, and auto-generated upgrade proposal |
| **Node, DBOS & Test Packages** | `package.json` / lockfile (`@dbos-inc/dbos-sdk`, `pg`, `node-diff3`, `@playwright/test`) | npm registry API + `dbos-inc/dbos-transact-ts` GitHub releases/news | Tracks DBOS durable runtime, database driver, and verification runner versions and auto-opens proposals on new releases/news |
| **GitHub Actions Workflows** | `.github/workflows/*.yml` | GitHub Releases (`actions/*`, `taiki-e/install-action`, `Swatinem/rust-cache`) | Flags Node-24 compatibility and major action updates; `.github/workflows/cleanup-dependabot.yml` prunes closed Dependabot PR branches |
| **Dependabot PRs & Branches** | `GET /repos/{owner}/{repo}/pulls` + `git/matching-refs/heads/dependabot/*` | GitHub REST API | Surfaces open Dependabot PRs (CI pass/fail status, diff summary) and stale/orphaned `dependabot/*` branches alongside single-click cleanup/merge controls |

- **Strict Manual Approval Boundary**: Background pollers ONLY discover new versions, evaluate release news triggers, compute checksums/diffs, create draft `maturity_proposal_notes` / `tool_upgrade_proposals`, and surface upgrade options (`Upgrade Available`). Automated background tasks **never** self-upgrade binaries, rewrite `Cargo.toml`, merge PRs, or mutate production runtimes without an explicit operator click.

### 3. Single-Click Production Upgrade Execution via GitHub Actions
When an administrator selects an available upgrade and clicks a single **Approve & Upgrade Production** control inside **Admin Services**:

1. **Control & Approval Plane (`crates/server` Admin Services API)**:
   - ExoNovel's running web server verifies site-admin authorization (`is_admin` + `did:peer` session + same-origin check) and records an immutable audit event (`approved_by_did`, `tool_id`, `from_version`, `to_version`, `timestamp`).
   - Depending on the ecosystem item, the server either:
     - **A**: Approves and merges an already-CI-verified Dependabot PR via GitHub REST API, OR
     - **B**: Dispatches a parameterized **`POST /repos/{owner}/{repo}/actions/workflows/{workflow_id}/dispatches`** trigger targeting `main` (passing constrained explicit choices/tags rather than arbitrary shell strings).
2. **Execution Plane (GitHub Actions + Protected Environments)**:
   - GitHub Actions runs the full Rust check, WASM check, unit test suite, PostgreSQL 18 integration checks, immutable release packaging, and SSH/systemd deployment to production behind GitHub **Environment Protection Rules** (`production`, optional required reviewer, branch restriction to `main`, scoped deploy secrets).
   - **Forbidden Shortcut**: ExoNovel's HTTP server **never** invokes direct remote SSH commands, `pip install`, or `cargo install` against the live production host out-of-band. Routing every approved single-click upgrade through GitHub Actions keeps production reproducible, traceable in Git history, and roll-backable by commit SHA.

### Consequences

- Operators gain a single screen inside **Admin Services** showing version parity across Rust, Python (`LadybugDB`, `onnxruntime`), standalone CLIs (`OpenCode`, `codebase-memory-mcp`), Node/Playwright, GitHub Actions, and Dependabot queues without manual repository tabs.
- All upgrades remain human-approved while preserving reproducible Git history and CI verification before touching production traffic.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
