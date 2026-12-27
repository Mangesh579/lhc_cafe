#!/usr/bin/env bash
# Roll the API back to the version that ran before the last deploy (security-speed-audit, 2026-12-27). On the server:
#   bash /mnt/e/lhc_cafe/scripts/server/rollback.sh            shows what it will do and asks first
#   bash /mnt/e/lhc_cafe/scripts/server/rollback.sh --yes      no question
#   bash /mnt/e/lhc_cafe/scripts/server/rollback.sh <commit>   a commit you choose (git log --oneline -10)
# It checks out the previous deployed commit (deploy.sh writes it to .git/cafe-deploy-previous), installs, builds the API,
# restarts it under PM2 and waits for /api/healthz. It NEVER touches the database: a migration the newer code brought stays
# (migrations only add, so the older code runs beside it); the script lists such migrations so you know.
# Only the API rolls back. The web is on Vercel: to roll it back too, Vercel > the project > Deployments > the one before >
# "Instant Rollback". To go forward again later: bash /mnt/e/lhc_cafe/deploy.sh (it returns to main by itself).
# Test: bash scripts/server/test-rollback.sh (no server, no database).
set -euo pipefail
APP_DIR="${APP_DIR:-/mnt/e/lhc_cafe}"
PM2_NAME="${PM2_NAME:-cafe-nexus-api}"
HEALTH_URL="${HEALTH_URL:-http://localhost:3000/api/healthz}"
HEALTH_TRIES="${HEALTH_TRIES:-15}"
HEALTH_WAIT="${HEALTH_WAIT:-2}"

YES=0; TARGET=""
for a in "$@"; do case "$a" in --yes|-y) YES=1 ;; -*) echo "Unknown option: $a"; exit 2 ;; *) TARGET="$a" ;; esac; done

cd "$APP_DIR"
GIT_DIR="$(git rev-parse --git-dir)"
NOW="$(git rev-parse HEAD)"
if [ -z "$TARGET" ]; then
  if [ -s "$GIT_DIR/cafe-deploy-previous" ]; then TARGET="$(tr -d '[:space:]' < "$GIT_DIR/cafe-deploy-previous")"; SOURCE="the commit before the last deploy.sh"
  else TARGET="$(git rev-parse -q --verify 'HEAD@{1}' || true)"; SOURCE="the commit before the last git pull (git's reflog; no deploy record yet)"; fi
else SOURCE="the commit you named"; fi
if [ -z "$TARGET" ] || ! git rev-parse -q --verify "$TARGET^{commit}" > /dev/null; then
  echo "❌ No previous commit to go back to (\"$TARGET\" is not a commit here). Name one: git log --oneline -10, then rollback.sh <commit>"; exit 1
fi
TARGET="$(git rev-parse "$TARGET^{commit}")"
if [ "$TARGET" = "$NOW" ]; then echo "Already at $(git log --oneline -1 "$NOW"). Nothing to do."; exit 0; fi
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "❌ The server has files changed by hand (git status shows them), so the rollback stopped before changing anything:"
  git status --short --untracked-files=no; echo "Keep a copy of those changes, then: git checkout -- <file> (or ask), and run the rollback again."; exit 1
fi

echo "Now running: $(git log --oneline -1 "$NOW")"
echo "Going back:  $(git log --oneline -1 "$TARGET")  ($SOURCE)"
MIGS="$(git diff --name-only "$TARGET" "$NOW" -- db/migrations db/roles || true)"
if [ -n "$MIGS" ]; then
  echo "⚠️  These database files differ between the two versions. The rollback does NOT undo them; the database stays as it is:"
  echo "$MIGS" | sed 's/^/     /'
  echo "   A migration that only adds tables or columns is fine with the older code. If one renamed or removed something, stop and ask."
fi
if [ "$YES" != 1 ]; then
  read -r -p "Roll the API back to this version? Type y to go on: " ANSWER || ANSWER=""
  [ "$ANSWER" = y ] || [ "$ANSWER" = Y ] || { echo "Nothing changed."; exit 0; }
fi

STEP="starting"
trap 'echo ""; echo "❌ The rollback stopped at: $STEP. The code is now at $(git log --oneline -1 HEAD 2>/dev/null)."; echo "   To return to the newest version: cd $APP_DIR && git checkout main && bash deploy.sh"; echo "   Logs: pm2 logs $PM2_NAME --lines 50"' ERR
echo "$NOW" > "$GIT_DIR/cafe-rolled-back-from"
STEP="git checkout";   git checkout -q --detach "$TARGET"
STEP="pnpm install";   pnpm install --frozen-lockfile
STEP="building the API"; (cd artifacts/api-server && pnpm build)
STEP="pm2 restart";    pm2 restart "$PM2_NAME"
trap - ERR

for i in $(seq 1 "$HEALTH_TRIES"); do
  sleep "$HEALTH_WAIT"
  if curl -fsS -m 5 "$HEALTH_URL" > /dev/null 2>&1; then
    echo "✅ Rolled back to $(git log --oneline -1 HEAD). Health check ok."
    echo "   The server is on that commit (not on main). The web on Vercel was not changed."
    echo "   To go forward again once the fix is on main: bash $APP_DIR/deploy.sh"
    exit 0
  fi
done
echo "❌ The older version did not answer the health check within $((HEALTH_TRIES * HEALTH_WAIT)) s."
echo "   Logs: pm2 logs $PM2_NAME --lines 50. To return to the newest version: cd $APP_DIR && git checkout main && bash deploy.sh"
exit 1
