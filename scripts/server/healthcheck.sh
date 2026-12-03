#!/usr/bin/env bash
# Server-side health check (owner, 2026-12-03), every 5 minutes by cron, beside the free external uptime checker:
#   */5 * * * * bash /mnt/e/lhc_cafe/scripts/server/healthcheck.sh >> /mnt/e/lhc_cafe_backups/health.log 2>&1
# Two failures in a row: restart the API once and write it to the log. It never touches the database.
set -uo pipefail
FLAG=/tmp/cafe-health-failed
if curl -sf -m 10 localhost:3000/api/healthz > /dev/null; then rm -f "$FLAG"; exit 0; fi
if [ -f "$FLAG" ]; then
  echo "[$(date -Is)] healthz failed twice: pm2 restart cafe-nexus-api"
  pm2 restart cafe-nexus-api > /dev/null 2>&1 || echo "[$(date -Is)] pm2 restart failed"
  rm -f "$FLAG"
else
  echo "[$(date -Is)] healthz failed once"; touch "$FLAG"
fi
