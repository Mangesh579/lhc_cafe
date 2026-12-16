#!/usr/bin/env bash
# "Back up now" and the fiscal-year archive (Build 3 Part C; procedure 6 ड, 6 ग (1), 8 घ; docs/ird/backup-now.md).
# The API never runs pg_dump and never holds its rights: POST /backups/request only writes request.json into the request
# folder. Root's cron runs this script every minute:
#   * * * * * bash /home/lhc_cafe/backup-requests.sh >> /home/lhc_cafe/backup-requests.log 2>&1
# and the demo's (its own settings file, its own folder):
#   * * * * * bash /home/lhc_cafe/backup-requests.sh /home/lhc_cafe/backups-demo.env >> /home/lhc_cafe/backup-requests-demo.log 2>&1
# Each run:
#   1. exits at once (and silently) when there is no request;
#   2. takes a lock, so two runs never overlap;
#   3. moves request.json to running.json and reads it with node: only the type "regular" or "fiscal_year" is accepted, and
#      for fiscal_year only an FY label like 2083-84 (^[0-9]{4}-[0-9]{2}$);
#   4. runs backups.sh with BACKUPS_ENV=<the settings file> and, for fiscal_year, FY_LABEL=<label>; backups.sh then also
#      copies the dump into BACKUP_DIR/fiscal-year/<label>/ and Drive fiscal-year/<label>/, never deleted;
#   5. writes result.json (ok or failed, time, file name, size, the first error line) and removes running.json.
# Nothing from the request is ever put into a shell command except those validated fixed words: node reads the file and
# prints only the type and the label after checking them; the user name and id are copied into result.json by node.
# Usage: backup-requests.sh [settings file]   (default /home/lhc_cafe/backups.env, the file backups.sh reads)
# The settings file may set BACKUP_REQUEST_DIR (default /mnt/e/lhc_cafe/backup_requests; the demo must set its own),
# BACKUPS_SH (default /home/lhc_cafe/backups.sh) and NODE (default: node on the PATH).
set -uo pipefail
SETTINGS="${1:-/home/lhc_cafe/backups.env}"
PROD_REQUEST_DIR=/mnt/e/lhc_cafe/backup_requests
DEMO=false BACKUP_REQUEST_DIR="" BACKUPS_SH=/home/lhc_cafe/backups.sh NODE=""
if [ -f "$SETTINGS" ]; then
  # only these three are read from the settings file here (backups.sh reads the rest itself)
  eval "$(set +u; . "$SETTINGS" > /dev/null 2>&1; printf 'DEMO=%q BACKUP_REQUEST_DIR=%q BACKUPS_SH=%q NODE=%q' "${DEMO:-false}" "${BACKUP_REQUEST_DIR:-}" "${BACKUPS_SH:-/home/lhc_cafe/backups.sh}" "${NODE:-}")"
elif [ "$#" -gt 0 ]; then
  echo "[$(date -Is)] REFUSED: settings file $SETTINGS not found"; exit 2
fi
DIR="${BACKUP_REQUEST_DIR:-$PROD_REQUEST_DIR}"; DIR="${DIR%/}"
REQ="$DIR/request.json" RUN="$DIR/running.json" RES="$DIR/result.json"

say() { echo "[$(date -Is)] $*"; }

# the demo's guard, checked first (a wrong demo setting shows in its log every minute): never production's folder, never
# without its own
if [ "$DEMO" = "true" ]; then
  [ -n "$BACKUP_REQUEST_DIR" ] || { say "REFUSED: DEMO=true in $SETTINGS but BACKUP_REQUEST_DIR is not set"; exit 2; }
  [ "$DIR" != "$PROD_REQUEST_DIR" ] || { say "REFUSED: the demo cannot use production's request folder $PROD_REQUEST_DIR"; exit 2; }
fi

# 1. nothing to do: no output, so the log stays small
[ -f "$REQ" ] || [ -f "$RUN" ] || exit 0
NODE="${NODE:-$(command -v node || true)}"

# 2. the lock (flock where it exists; a lock folder otherwise, removed on exit)
LOCK="/tmp/backup-requests-$(printf '%s' "$DIR" | cksum | cut -d' ' -f1).lock"
if command -v flock > /dev/null; then exec 8>"$LOCK"; flock -n 8 || exit 0
else mkdir "$LOCK.d" 2> /dev/null || exit 0; trap 'rmdir "$LOCK.d"' EXIT; fi

# result.json, written whole by node from fixed arguments (paths, ok/failed) and from the request file itself
result() { # $1 ok|failed, $2 info file (name, size) or "", $3 output file of backups.sh or "", $4 a fixed error text or ""
  if [ -z "$NODE" ]; then printf '{"status":"failed","at":"%s","file":null,"size":null,"error":"node was not found: set NODE in the settings file"}\n' "$(date -Is)" > "$RES.tmp"
  else "$NODE" -e '
    const fs = require("fs"); const [run, status, info, out, fixed, dest] = process.argv.slice(1);
    let r = {}; try { r = JSON.parse(fs.readFileSync(run, "utf8")); } catch {}
    const str = (v, n) => (typeof v === "string" ? v.slice(0, n) : null);
    const [file, size] = info && fs.existsSync(info) ? fs.readFileSync(info, "utf8").split(/\r?\n/) : [];
    const lines = out && fs.existsSync(out) ? fs.readFileSync(out, "utf8").split(/\r?\n/) : [];
    const err = status === "ok" ? null : (fixed || (lines.find(l => /FAILED:|REFUSED:/.test(l)) ?? lines.filter(Boolean).pop() ?? "backups.sh failed").replace(/^\[[^\]]*\]\s*/, "").slice(0, 300));
    const o = { id: str(r.id, 64), type: ["regular", "fiscal_year"].includes(r.type) ? r.type : null, user: str(r.user, 64), requestedAt: str(r.requestedAt, 40),
      status, at: new Date().toISOString(), file: file || null, size: /^\d+$/.test(size ?? "") ? Number(size) : null, error: err };
    if (r.type === "fiscal_year" && /^[0-9]{4}-[0-9]{2}$/.test(r.fyLabel ?? "")) o.fyLabel = r.fyLabel;
    fs.writeFileSync(dest, JSON.stringify(o) + "\n");
  ' "$RUN" "$1" "$2" "$3" "$4" "$RES.tmp"; fi
  mv -f "$RES.tmp" "$RES" && rm -f "$RUN"
}

# a running.json left by a run that died (the server restarted during a backup)
if [ -f "$RUN" ]; then say "the last backup run stopped before it finished"; result failed "" "" "the server stopped during the backup; start it again"; [ -f "$REQ" ] || exit 1; fi

# 3. take the request and read it
mv "$REQ" "$RUN" || { say "FAILED: cannot move $REQ"; exit 1; }
[ -n "$NODE" ] || { say "FAILED: node not found"; result failed "" "" ""; exit 1; }
PARSED="$("$NODE" -e '
  const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  if (r.type === "regular") console.log("regular");
  else if (r.type === "fiscal_year" && /^[0-9]{4}-[0-9]{2}$/.test(r.fyLabel ?? "")) console.log("fiscal_year " + r.fyLabel);
  else console.log("invalid");
' "$RUN" 2> /dev/null || echo invalid)"
TYPE="${PARSED%% *}" FY=""
case "$TYPE" in
  regular) ;;
  fiscal_year) FY="${PARSED#fiscal_year }"; [[ "$FY" =~ ^[0-9]{4}-[0-9]{2}$ ]] || TYPE=invalid ;;
  *) TYPE=invalid ;;
esac
if [ "$TYPE" = "invalid" ]; then say "REFUSED: the request is not a regular or fiscal-year backup"; result failed "" "" "the request was not valid"; exit 1; fi

# 4. the backup, with only fixed words from the request
INFO="$(mktemp)" OUT="$(mktemp)"
say "starting a $TYPE backup${FY:+ (fiscal year $FY)} with $SETTINGS"
BACKUPS_ENV="$SETTINGS" FY_LABEL="$FY" BACKUP_INFO_FILE="$INFO" bash "$BACKUPS_SH" > "$OUT" 2>&1
RC=$?
cat "$OUT"

# 5. the result
if [ "$RC" -eq 0 ] && [ -s "$INFO" ]; then result ok "$INFO" "$OUT" ""; say "done: $(head -1 "$INFO")"
else result failed "" "$OUT" ""; say "FAILED (exit $RC)"; fi
rm -f "$INFO" "$OUT"
