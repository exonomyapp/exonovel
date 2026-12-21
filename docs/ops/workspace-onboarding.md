# Workspace Onboarding Operations Guide

This guide describes the **Connect Sibling Workspace via ExoFactory** banner displayed inside Sync Console when a fresh AI Studio workspace lacks database or GitHub connectivity.

## When the Banner Appears

The banner appears **only** when either database credentials or GitHub repository credentials are absent from the local workspace environment. Once connected to a healthy database peer and GitHub repository, the banner disappears automatically and does not reappear.

## What the Banner Does

A blank workspace cannot read shared DBOS session history, file leases, Sync Console preferences, or Monitored Tools records until it receives runtime access from **ExoFactory** (`https://exofactory.exosystems.net`). Connecting writes a gitignored, owner-only (`0600`) `.env.local` file containing only the active runtime subset:

- Active healthy PostgreSQL pool peer credentials
- Shared pool wrapping key (`EXO_POOL_KEY`)
- Shared repository access token (`GITHUB_PAT`)
- Healthy inference API keys

Host administration tokens, ExoFactory service tokens, and server-local tunnel URLs are never transmitted to sibling workspaces.

## How to Use the Banner

### Option A — Browser Approval (Standard)

1. Enter the contributor account email associated with the sibling workspace (used to attribute DBOS checkpoints and file leases).
2. Click **Authorize via ExoFactory**. A short-lived verification code and approval link appear immediately (10-minute expiration, single use).
3. Click **Approve on ExoFactory**, sign in with an administrator account if prompted, and confirm the request.
4. Sync Console exchanges the approved grant automatically, stores `.env.local`, hydrates server-side preferences from PostgreSQL `sync_console.settings`, and hides the banner.

### Option B — Headless Service Token (Automation Only)

Click **Service Token** to supply an administrator-issued ExoFactory service token in non-interactive environments where browser approval cannot be completed.

### Command-Line Equivalent

From a fresh clone of the repository:

```bash
scripts/memory/bootstrap_sibling.sh --author <contributor-email>
```

## Troubleshooting

- **Banner visible even though credentials exist locally**: Confirm the workspace server has restarted after `.env.local` was written so environment changes reload cleanly.
- **Preferences or Monitored Tools empty or returning quota errors**: Confirm the active workspace `.env.local` points to a healthy pool peer rather than an exhausted database instance. Server-side preferences (`sync_console.settings`) require an active writable database peer; browser `localStorage` is never used.
- **Device code expired**: Start a new request via **Authorize via ExoFactory**. Expired codes cannot be reused.
