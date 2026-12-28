#!/bin/bash
set -e
# security-speed-audit (2026-12-27): it writes the commit that ran before into .git/cafe-deploy-previous, so
# scripts/server/rollback.sh can go back to it; after a rollback (the server on a detached commit) it returns to main first;
# a step that fails says how to roll back. APP_DIR and HEALTH_WAIT are only for scripts/server/test-rollback.sh.
APP_DIR="${APP_DIR:-/mnt/e/lhc_cafe}"
trap 'echo "❌ Deploy stopped at the step above. To go back to the version that ran before: bash $APP_DIR/scripts/server/rollback.sh"' ERR

echo "📥 Pulling latest code..."
cd "$APP_DIR"
BEFORE="$(git rev-parse HEAD)"
if ! git symbolic-ref -q HEAD > /dev/null; then echo "↩️  This server was rolled back to $(git log --oneline -1 HEAD); returning to main."; git checkout -q main; fi
git pull
if [ "$(git rev-parse HEAD)" != "$BEFORE" ]; then echo "$BEFORE" > "$(git rev-parse --git-dir)/cafe-deploy-previous"; fi

echo "📦 Installing dependencies..."
pnpm install --frozen-lockfile   # audit 2026-11-29: never rewrite the lockfile on the server

echo "🔨 Building backend..."
cd artifacts/api-server
pnpm build

echo "🔄 Restarting server..."
pm2 restart cafe-nexus-api

echo "✅ Deploy complete. Checking health..."
# backup-watch (2026-12-28): the API takes several seconds to start listening, so ask quietly every 2 s for up to 60 s and
# print one line (it used to print each failed curl and "Health check failed" while the app came up healthy seconds later)
STEP="${HEALTH_WAIT:-2}" MAXS="${HEALTH_MAX:-60}" SECONDS=0
until curl -fs -m 5 -o /dev/null http://localhost:3000/api/healthz 2> /dev/null; do
  if [ "$SECONDS" -ge "$MAXS" ]; then
    echo "❌ Health check failed: no healthy answer from the API (or its database) within $MAXS s. Check: pm2 logs cafe-nexus-api --lines 50"
    echo "   To go back to the version that ran before: bash $APP_DIR/scripts/server/rollback.sh"; trap - ERR; exit 1
  fi
  sleep "$STEP"
done
echo "✅ healthy after $SECONDS s"
