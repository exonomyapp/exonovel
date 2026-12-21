# Workspace Onboarding Operations Guide

This guide explains how a brand-new AI Studio workspace connects to the shared ExoNovel development environment.

## Why Cloning the Public Repo Alone Is Not Enough

`exonomyapp/exonovel` is a public GitHub repository, and GitHub Actions Secrets are strictly **write-only** by design—GitHub's API never returns secret values back out, even to repository owners. Cloning the repository URL gives a new workspace all source code and documentation, while live database and API credentials are served separately from **ExoFactory** (`https://exofactory.exosystems.net`) so strangers who see the public repo URL cannot read live credentials.

## When the Onboarding Banner Appears

The banner appears **only** when either database credentials or GitHub repository credentials are missing from the local workspace environment. Once connected, `.env.local` (gitignored, mode `0600`) stores the active runtime subset and the banner stays hidden.

## Automated Workspace Setup

- **Existing configured workspaces and agents**: No manual email typing or secret pasting is required. Agents automatically pass the signed-in account email for DBOS attribution and bootstrap via ExoFactory when service access is available.
- **Brand-new blank AI Studio workspace (untrusted container)**: Because ExoFactory must verify that a brand-new container actually belongs to the owner before releasing live credentials, click **Authorize via ExoFactory** once and approve the prompt inside your authenticated ExoFactory session. The workspace automatically exchanges the approval, writes `.env.local`, hydrates server-side preferences from PostgreSQL `sync_console.settings`, and hides the banner.
- **Headless automation**: `POST https://exofactory.exosystems.net/api/cms/sibling-bootstrap` with the `x-exofactory-token` header provisions non-interactive environments directly.

## What Gets Delivered (Allowlist Only)

- Active healthy PostgreSQL pool peer credentials
- Shared pool wrapping key (`EXO_POOL_KEY`)
- Shared repository access token (`GITHUB_PAT`)
- Healthy inference API keys

Host administration tokens, ExoFactory service tokens, and server-local tunnel URLs are never sent to sibling workspaces.

## Troubleshooting

- **Preferences or Monitored Tools empty or returning quota errors**: Confirm the workspace `.env.local` points to a healthy pool peer rather than an exhausted database instance. Server-side preferences (`sync_console.settings`) require an active writable database peer; browser `localStorage` is never used.
- **Authorization prompt expired**: Click **Authorize via ExoFactory** again to start a fresh single-use request (10-minute expiration).
