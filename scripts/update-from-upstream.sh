#!/usr/bin/env bash
#
# update-from-upstream.sh
# -----------------------
# Pulls the latest changes from Theo's upstream repo (pingdotgg/t3code) into
# this fork while preserving the local-models (Ollama) feature, then rebuilds
# the macOS desktop app.
#
# This fork adds Ollama/local-model support to the OpenCode provider. See
# docs/fork-maintenance.md for the full picture. The feature lives on the
# `feat/local-models` branch; `main` is kept as a clean mirror of upstream so
# rebases stay simple.
#
# Usage:
#   scripts/update-from-upstream.sh            # fetch + rebase + rebuild
#   scripts/update-from-upstream.sh --no-build # update the branch only
#
# What it does:
#   1. Ensures the `upstream` remote (pingdotgg/t3code) exists.
#   2. Fetches upstream and rebases feat/local-models onto upstream/main.
#      (Stops with instructions if there are conflicts — resolve them by hand.)
#   3. Reinstalls deps (upstream may have changed them) and rebuilds the .dmg.
#
# Toolchain note (this machine): there are two Node installs. The Homebrew one
# (/opt/homebrew, Node 25) is required; the /usr/local one (Node 20) breaks the
# `vp` toolchain. We force Homebrew onto PATH below. The production bundle also
# needs a globally-resolvable `typescript`, which we ensure.
set -euo pipefail

FEATURE_BRANCH="feat/local-models"
UPSTREAM_REMOTE="upstream"
UPSTREAM_URL="https://github.com/pingdotgg/t3code.git"
UPSTREAM_BRANCH="main"
DO_BUILD=1
[ "${1:-}" = "--no-build" ] && DO_BUILD=0

cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"

# --- Toolchain quirks for this machine -------------------------------------
export PATH="/opt/homebrew/bin:$PATH"   # Node 25 + vp; /usr/local Node 20 breaks vp
if ! command -v vp >/dev/null 2>&1; then
  echo "Installing vite-plus (vp) globally..."
  npm i -g vite-plus@0.2.1
fi
# The production .dmg build runs a .d.ts step that requires `typescript` to be
# resolvable by the global vp toolchain.
if ! node -e "require.resolve('typescript',{paths:['/opt/homebrew/lib/node_modules/vite-plus']})" >/dev/null 2>&1; then
  echo "Installing typescript@6.0.3 globally for the bundle step..."
  npm i -g typescript@6.0.3
fi

# --- Preconditions ----------------------------------------------------------
if [ -n "$(git status --porcelain)" ]; then
  echo "ERROR: working tree is not clean. Commit or stash your changes first." >&2
  git status --short >&2
  exit 1
fi

git remote get-url "$UPSTREAM_REMOTE" >/dev/null 2>&1 || {
  echo "Adding $UPSTREAM_REMOTE -> $UPSTREAM_URL"
  git remote add "$UPSTREAM_REMOTE" "$UPSTREAM_URL"
}

# --- Update -----------------------------------------------------------------
echo "Fetching $UPSTREAM_REMOTE..."
git fetch "$UPSTREAM_REMOTE" --prune

# Keep local main as a clean mirror of upstream (fast-forward only).
git checkout main
git merge --ff-only "$UPSTREAM_REMOTE/$UPSTREAM_BRANCH" || {
  echo "NOTE: local 'main' diverged from upstream; leaving it as-is." >&2
}

git checkout "$FEATURE_BRANCH"
echo "Rebasing $FEATURE_BRANCH onto $UPSTREAM_REMOTE/$UPSTREAM_BRANCH..."
if ! git rebase "$UPSTREAM_REMOTE/$UPSTREAM_BRANCH"; then
  cat >&2 <<'EOF'

================================ CONFLICTS =================================
The rebase hit conflicts. The local-models feature touches these files —
conflicts will almost always be here:

  packages/contracts/src/settings.ts
  apps/server/src/provider/Drivers/OpenCodeDriver.ts
  apps/server/src/provider/Layers/OpenCodeAdapter.ts
  apps/server/src/provider/Layers/OpenCodeProvider.ts
  apps/server/src/provider/opencodeRuntime.ts
  apps/server/src/textGeneration/OpenCodeTextGeneration.ts
  apps/server/src/provider/openCodeLocalProvider.ts  (new file - ours)

Resolve them, then:
  git add -A && git rebase --continue
Then re-run this script to rebuild:
  scripts/update-from-upstream.sh
===========================================================================
EOF
  exit 1
fi

echo "Rebase clean. Reinstalling dependencies..."
vp i

if [ "$DO_BUILD" -eq 1 ]; then
  echo "Verifying typecheck before building..."
  vp run --filter @t3tools/contracts typecheck
  vp run --filter t3 typecheck
  echo "Building the macOS desktop app (.dmg)..."
  vp run dist:desktop:dmg:arm64
  echo
  echo "DONE. New installer is in ./release/ (T3-Code-*.dmg)."
  echo "Quit T3 Code, then drag the new app into /Applications to install."
else
  echo "DONE (branch updated; skipped build)."
fi
