#!/bin/bash
set -e

echo "📥 Pulling latest code..."
cd /mnt/e/lhc_cafe
git pull

echo "📦 Installing dependencies..."
pnpm install --frozen-lockfile   # audit 2026-11-29: never rewrite the lockfile on the server

echo "🔨 Building backend..."
cd artifacts/api-server
pnpm build

echo "🔄 Restarting server..."
pm2 restart cafe-nexus-api

echo "✅ Deploy complete. Checking health..."
# the API can take several seconds to start listening, so try for up to 30 s before calling it failed
for i in $(seq 1 15); do
  sleep 2
  curl -fsS http://localhost:3000/api/healthz && break
  [ "$i" = 15 ] && { echo "❌ Health check failed (API or database). Check: pm2 logs cafe-nexus-api --lines 50"; exit 1; }
done
echo ""
