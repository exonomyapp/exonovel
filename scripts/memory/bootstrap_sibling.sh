#!/usr/bin/env bash
set -euo pipefail

# Bootstraps a blank AI Studio workspace directly from the public ExoNovel GitHub URL
# without requiring per-account GitHub OAuth or manual secret entry.

REPO_URL="${1:-https://github.com/exonomyapp/exonovel.git}"
AUTHOR_EMAIL="${2:-${EXONOVEL_SESSION_AUTHOR:-}}"
HUB_URL="${EXOFACTORY_URL:-https://exofactory.exosystems.net}"
TARGET_DIR="${EXONOVEL_WORKSPACE_DIR:-/app/applet}"

mkdir -p "$TARGET_DIR"
cd "$TARGET_DIR"

if [ ! -d .git ]; then
  TMP_CLONE=$(mktemp -d)
  git clone --depth=1 --branch main "$REPO_URL" "$TMP_CLONE"
  cp -a "$TMP_CLONE/." "$TARGET_DIR/"
  rm -rf "$TMP_CLONE"
else
  git fetch origin main --depth=1
  git reset --hard origin/main
fi

if [ -n "$AUTHOR_EMAIL" ]; then
  python3 scripts/memory/mem.py onboard --author "$AUTHOR_EMAIL" --hub-url "$HUB_URL"
else
  echo "Repository synced to $TARGET_DIR. Open Sync Console or run: python3 scripts/memory/mem.py onboard --author <email>"
fi
