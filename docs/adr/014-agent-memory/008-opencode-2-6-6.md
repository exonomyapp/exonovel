# 014-008. Upgrade OpenCode CLI from 2.4.4 to 2.6.6

Date: 2026-12-20
Status: Proposed (auto-generated from prop-opencode-2.6.6; pending architectural verification)
Parent: [014-agent-memory](../014-agent-memory.md)
Related: [005-005](../005-docs-ui/005-admin-services.md), [006-001](../006-stack/001-releases.md), [006-002](../006-stack/002-sync-workflows.md)

## Context

Automated upstream release monitoring detected a newer upstream target for **OpenCode CLI** (`opencode`):

- Installed baseline: `2.4.4`
- Candidate target: `2.6.6`
- Proposal identifier: `prop-opencode-2.6.6`
- Upstream release reference: https://github.com/anomalyco/opencode/releases/tag/v2.6.6

Summary from upstream release channel:

> Upstream github release 2.6.6 is newer than installed 2.4.4. Review compatibility before upgrading (auto-upgrade disabled). Release summary: Highlights - GUI plugins on Web and remote servers : Experimental GUI plugins now work in OpenCode Web and with remote servers in Desktop, isolated per server while your host server's plugins stay loaded. 73679 https://github.com/anomalyco/opencode/pull/73679 , 73713 https://git…

## Evaluation Scope & ExoNovel Context

- **4 GB Container Budget**: Verify memory footprint and startup cache behavior against the workspace container ceiling.
- **Neon PostgreSQL & Scale-to-Zero**: Confirm no background polling loops or unpooled idle locks block Neon compute suspension.
- **Runtime Boundary**: Verify changes remain isolated to workspace tooling (`sync-console/`, `scripts/memory/`) without altering the Rust/Leptos production server unless explicitly scoped.
- **Rollback Plan**: Revert pinned manifest/package version and restart Sync Console or re-run `scripts/memory/bootstrap_memory.py`.
