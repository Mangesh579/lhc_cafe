# SulimhaDesk: configuration summary (IRD pack, Part 2.6)

True of the code at the commit tagged `release-2083-09`. Only the **names** of settings are listed here; their values (passwords, keys) are kept in `artifacts/api-server/.env` on the server and are never written in this pack or in the code.

## Where each part runs

| Part | Runs on | Started by |
|---|---|---|
| Screens (React web app, static files only) | Vercel, built from the GitHub `main` branch | Vercel, on every push to `main` |
| API (Node.js, Express) | The owner's server [location], WSL Linux, folder `/mnt/e/lhc_cafe` | pm2, process `cafe-nexus-api` |
| Database (PostgreSQL, database `cafenexus`) | The same server | the operating system's PostgreSQL service |
| Public link `https://api.sulimhadurbar.com` | Cloudflare tunnel (https only) to the server's port 3000 | cloudflared on the server |
| Backups | The same server, cron at 08:15 and 16:15 UTC (14:00 and 22:00 Nepal) | `scripts/server/backups.sh` |
| Health check | The same server, cron every 5 minutes | `scripts/server/healthcheck.sh` |

## Environment variable names (API, `artifacts/api-server/.env`)

| Name | What it sets |
|---|---|
| `DATABASE_URL` | The PostgreSQL connection (server, database, login) |
| `PORT` | The port the API listens on (3000) |
| `SESSION_SECRET` | The key that signs login tokens and table QR links |
| `NODE_ENV` | `production` on the server |
| `LOG_LEVEL` | How much the API writes to its log |
| `ALLOWED_ORIGINS` | The web addresses allowed to call the API (the Vercel site) |
| `PUBLIC_API_URL` | The public API address used in calendar links |
| `CAFE_WIFI_IPS` | The café's internet addresses; the table QR page works only from them |
| `UPLOAD_DIR` | The folder for uploaded receipt pictures and event screenshots |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | Sending the daily summary and alert emails through Resend |
| `ADMIN_ALERT_EMAIL` | Who receives alerts (backup failure, low stock, calendar conflicts) |
| `BACKUP_STAMP_PATH` | The file the backup writes when it succeeds; the Owner page reads it |
| `OWNER_STALE_DAYS` | Days without a sale before an item shows as "not selling" |
| `FX_JOB`, `ICAL_JOB` | `off` stops the daily NRB rate fetch or the 15-minute calendar sync (used in tests) |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Optional: shows the Cloudinary storage use on the System page (the app's alert sounds are stored there); no business data |

Names used only by tests and developer tools, not set on the server: `VITEST`, `DEV_SERVER`, `ACCESS_BASELINE_WRITE`, `ACCESS_DEPS_WRITE`, `ROUTE_SWEEP_REPORT`, `PDF_OUT`, `ICAL_MAIL_DUMP`.

## Web app build settings (Vercel)

| Name | What it sets |
|---|---|
| `VITE_API_BASE` | The API address the screens call (`https://api.sulimhadurbar.com`) |
| `VITE_LAN_API_BASE` | Optional: an API address on the local network |

The build also records the release line shown on the login page and in Settings > About: the commit (from git, or Vercel's `VERCEL_GIT_COMMIT_SHA`), the commit date in BS and the newest migration number.

## Build and deploy steps

1. The developer pushes the tested commit to GitHub.
2. Database changes first: the owner takes a backup, then runs each new `db/migrations/NNN_name.sql` on the server by hand (migrations never run by themselves).
3. On the server, `/mnt/e/lhc_cafe/deploy.sh` runs `git pull`, `pnpm install --frozen-lockfile`, builds the API (`pnpm build` in `artifacts/api-server`, esbuild to `dist/index.mjs`), runs `pm2 restart cafe-nexus-api` and waits up to 30 seconds for the health check.
4. Merging into `main` makes Vercel build the screens (`vite build --config vite.config.ts`) and publish them.

## Health check

`GET https://api.sulimhadurbar.com/api/healthz` answers only when the API is running **and** reaches the database. `deploy.sh` and the 5-minute cron check call it as `http://localhost:3000/api/healthz`; after two failures in a row the cron check restarts the API once and writes this to `/home/lhc_cafe/health.log`.
