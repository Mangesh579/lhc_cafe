#!/usr/bin/env bash
# Go-live dress rehearsal on a COPY of production (docs/GO-LIVE.md, part 3). Run on the server as root, from /mnt/e/lhc_cafe.
# It only ever writes to the databases cafenexus_rehearsal and cafenexus_restore_test. It never writes to cafenexus:
# every SQL it runs starts with a current_database() guard, and the names below are fixed, not arguments.
#
#   bash scripts/server/rehearsal.sh setup          restore the latest dump of cafenexus into cafenexus_rehearsal (timed)
#   bash scripts/server/rehearsal.sh start-date     on the copy only: ledger start = 2026-11-17 (Mangsir 1), opening = draft
#   bash scripts/server/rehearsal.sh api            a second API on port 3001 against the copy (no emails, no calendar sync)
#   bash scripts/server/rehearsal.sh check          read-only: trial balance, control accounts against sub-ledgers, VAT off
#   bash scripts/server/rehearsal.sh restore-drill  timed backup of cafenexus (read-only), restore into cafenexus_restore_test, row counts
#   bash scripts/server/rehearsal.sh restore-drive [file]  the latest dump on Google Drive (or the one named), downloaded and
#                                                   restored into cafenexus_restore_test, timed, with the same row counts
#   bash scripts/server/rehearsal.sh weekly         restore-drive from gdrive-crypt:, judged PASS / WARN / FAIL, one line in
#                                                   /home/lhc_cafe/rehearsal.log, then cafenexus_restore_test dropped (cron, Saturday)
#   bash scripts/server/rehearsal.sh cleanup        stop the 3001 API, drop both copies
set -euo pipefail
REMOTE="${REMOTE:-gdrive:CafeNexusBackups}"     # or the crypt remote, if backups.sh uses CRYPT_REMOTE

COPY=cafenexus_rehearsal
DRILL=cafenexus_restore_test
LIVE=cafenexus
DIR=/mnt/e/lhc_cafe
DUMPS="${REHEARSAL_DIR:-/mnt/e/lhc_cafe_rehearsal}"   # overridable only for scripts/server/test-rehearsal.sh
LOG="$DUMPS/rehearsal-log.txt"
mkdir -p "$DUMPS"
rpath() { case "$REMOTE" in *:) printf '%s%s' "$REMOTE" "$1";; *) printf '%s/%s' "$REMOTE" "$1";; esac; }   # "gdrive-crypt:" + name
say() { echo "[$(date -Is)] $*" | tee -a "$LOG"; }
psql_copy() { sudo -u postgres psql "$COPY" -v ON_ERROR_STOP=1 -X -q "$@"; }
guard() { printf "DO \$\$ BEGIN IF current_database() <> '%s' THEN RAISE EXCEPTION 'Refused: this is %%, not %s', current_database(); END IF; END \$\$;\n" "$1" "$1"; }

case "${1:-}" in
setup)
  [ "$COPY" != "$LIVE" ] || { echo "Refused"; exit 1; }
  say "Backup of $LIVE (read-only) for the copy"
  t0=$(date +%s)
  sudo -u postgres pg_dump -Fc "$LIVE" > "$DUMPS/for-rehearsal.dump"
  say "pg_dump took $(( $(date +%s) - t0 )) s, size $(du -h "$DUMPS/for-rehearsal.dump" | cut -f1)"
  sudo -u postgres dropdb --if-exists "$COPY"
  sudo -u postgres createdb "$COPY"
  t0=$(date +%s)
  sudo -u postgres pg_restore -d "$COPY" --no-owner "$DUMPS/for-rehearsal.dump"
  say "pg_restore into $COPY took $(( $(date +%s) - t0 )) s"
  ;;
start-date)
  { guard "$COPY"; echo "UPDATE ledger_settings SET start_date = '2026-11-17', opening_status = 'draft', opening_entry_id = NULL, opening_confirmed_by = NULL, opening_confirmed_at = NULL;"
    echo "SELECT start_date, opening_status, vat_enabled FROM ledger_settings;"; } | psql_copy
  say "Copy: ledger start set to 2026-11-17 (Mangsir 1). Production untouched."
  ;;
api)
  [ -f "$DIR/artifacts/api-server/dist/index.mjs" ] || { echo "Build first: bash deploy.sh"; exit 1; }
  set -a; . "$DIR/.env"; set +a
  export DATABASE_URL="${DATABASE_URL%/*}/$COPY" PORT=3001 ICAL_JOB=off RESEND_API_KEY= CRON_SECRET= ADMIN_ALERT_EMAIL=
  case "$DATABASE_URL" in *"/$COPY"*) ;; *) echo "Refused: DATABASE_URL does not point at $COPY"; exit 1;; esac
  say "API on port 3001 against $COPY (stop it with: bash scripts/server/rehearsal.sh cleanup)"
  nohup node "$DIR/artifacts/api-server/dist/index.mjs" > "$DUMPS/api-3001.log" 2>&1 &
  echo $! > "$DUMPS/api-3001.pid"
  sleep 3; curl -s localhost:3001/api/healthz; echo
  ;;
check)
  { guard "$COPY"; cat <<'SQL'
\echo '1. Trial balance (must be 0.00)'
SELECT COALESCE(SUM(debit) - SUM(credit), 0) AS difference FROM journal_lines;
\echo '2. Entries that do not balance (must be no rows)'
SELECT e.entry_no, SUM(l.debit) - SUM(l.credit) AS off FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id GROUP BY e.entry_no HAVING SUM(l.debit) <> SUM(l.credit);
\echo '3. Control accounts: lines without a party (must be no rows)'
SELECT account_code, count(*) FROM journal_lines WHERE (account_code = '1300' AND customer_id IS NULL) OR (account_code = '2100' AND supplier_id IS NULL) GROUP BY account_code;
\echo '4. Control account balances (compare with Receivables, Suppliers, TDS, Advance fees, Payroll, Drawer screens)'
SELECT account_code, SUM(debit) - SUM(credit) AS balance FROM journal_lines WHERE account_code IN ('1100','1300','1350','1460','2100','2250','2300','2330','2350','2360') GROUP BY account_code ORDER BY 1;
\echo '5. VAT stays off: VAT flag false, 2200 zero, no TI- numbers'
SELECT vat_enabled, vat_start_date FROM ledger_settings;
SELECT COALESCE(SUM(credit) - SUM(debit), 0) AS vat_2200 FROM journal_lines WHERE account_code = '2200';
\echo '6. Posting days by status'
SELECT status, count(*), min(day), max(day) FROM posting_days GROUP BY status ORDER BY 1;
SQL
  } | psql_copy
  ;;
restore-drill)
  say "Restore drill: backup of $LIVE (read-only), restore into $DRILL"
  t0=$(date +%s)
  sudo -u postgres pg_dump -Fc "$LIVE" > "$DUMPS/drill.dump"
  say "pg_dump took $(( $(date +%s) - t0 )) s, size $(du -h "$DUMPS/drill.dump" | cut -f1)"
  sudo -u postgres dropdb --if-exists "$DRILL"; sudo -u postgres createdb "$DRILL"
  t0=$(date +%s)
  sudo -u postgres pg_restore -d "$DRILL" --no-owner "$DUMPS/drill.dump"
  say "pg_restore took $(( $(date +%s) - t0 )) s (target: under 30 minutes)"
  for t in orders order_items order_payments journal_entries journal_lines audit_log bill_print_logs loyalty_customers hotel_reservations purchase_bills; do
    a=$(sudo -u postgres psql "$LIVE" -XAtc "SELECT count(*) FROM $t" 2>/dev/null || echo "-")
    b=$(sudo -u postgres psql "$DRILL" -XAtc "SELECT count(*) FROM $t" 2>/dev/null || echo "-")
    say "$t: live $a, restored $b $([ "$a" = "$b" ] && echo OK || echo 'DIFFERENT (new rows since the dump are normal on a busy day)')"
  done
  ;;
restore-drive)
  NAME="${2:-}"
  if [ -z "$NAME" ]; then   # (backup-watch: an empty listing used to stop the script silently under pipefail)
    LIST="$(rclone lsf "$REMOTE" --files-only)" || { echo "Could not list $REMOTE (rclone failed, see above)"; exit 1; }
    NAME="$(printf '%s\n' "$LIST" | grep -E '^cafenexus.*\.(dump|sql)$' | sort | tail -1 || true)"
  fi
  [ -n "$NAME" ] || { echo "No backup found on $REMOTE"; exit 1; }
  say "Restore from Drive: $(rpath "$NAME") into $DRILL"
  t0=$(date +%s)
  rclone copy "$(rpath "$NAME")" "$DUMPS/from-drive/"
  say "download took $(( $(date +%s) - t0 )) s, size $(du -h "$DUMPS/from-drive/$NAME" | cut -f1)"
  sudo -u postgres dropdb --if-exists "$DRILL"; sudo -u postgres createdb "$DRILL"
  t0=$(date +%s)
  case "$NAME" in
    *.dump) sudo -u postgres pg_restore -d "$DRILL" --no-owner "$DUMPS/from-drive/$NAME";;
    *.sql)  sudo -u postgres psql "$DRILL" -v ON_ERROR_STOP=1 -q < "$DUMPS/from-drive/$NAME";;  # an old plain backup
  esac
  say "restore took $(( $(date +%s) - t0 )) s (target: under 30 minutes, with the download)"
  for t in orders journal_entries journal_lines audit_log bill_print_logs hotel_reservations; do
    say "$t: restored $(sudo -u postgres psql "$DRILL" -XAtc "SELECT count(*) FROM $t" 2>/dev/null || echo -) (live now $(sudo -u postgres psql "$LIVE" -XAtc "SELECT count(*) FROM $t" 2>/dev/null || echo -); the backup is older)"
  done
  ;;
weekly)
  # backup-watch (2026-12-28; docs/server/backup-watch.md). Cron, Saturday 10:15 Nepal = 04:30 UTC:
  #   30 4 * * 6 bash /mnt/e/lhc_cafe/scripts/server/rehearsal.sh weekly >> /home/lhc_cafe/rehearsal.log 2>&1
  # It runs restore-drive above (unchanged) from the encrypted remote and judges it. PASS: restore-drive exits 0, every key
  # table that has rows live has rows restored, no restored count is above live, all within 30 minutes (over it: WARN).
  # It holds backups.sh's lock for the whole run, so it never runs beside a backup, and refuses to start 21:30-22:10 Nepal.
  # It always ends by dropping cafenexus_restore_test (also on failure), only when no session is connected to it, and
  # deletes the dump it downloaded (Drive keeps it). Only the result line goes to RLOG; the time of a PASS or WARN to RSTATUS.
  RLOG="${REHEARSAL_LOG:-/home/lhc_cafe/rehearsal.log}" RSTATUS="${REHEARSAL_STATUS:-/home/lhc_cafe/rehearsal.status}"
  TARGET_S=1800 OUT="$DUMPS/weekly-run.txt" DUMP_NAME="-" SIZE="-" DL="-" RS="-" RESULT=FAIL REASON=""
  [ "$DRILL" != "$LIVE" ] || { echo "Refused"; exit 1; }
  result() {
    local l; l="$(date -Is) $RESULT dump=$DUMP_NAME size=$SIZE download_s=$DL restore_s=$RS total_s=$(( $(date +%s) - T0 )) reason=\"$REASON\""
    echo "$l" >> "$RLOG"
    [ "$(readlink -f /proc/$$/fd/1 2>/dev/null)" = "$(readlink -f "$RLOG" 2>/dev/null)" ] || echo "$l"   # not twice under cron
    if [ "$RESULT" != FAIL ]; then printf '%s\n%s\n' "$(date -Is)" "$DUMP_NAME" > "$RSTATUS"; fi
  }
  finish() { # the scratch database goes, unless someone is connected to it (then it stays and the run FAILS)
    local n
    n=$(sudo -u postgres psql postgres -XAtc "SELECT count(*) FROM pg_stat_activity WHERE datname = '$DRILL'" 2>/dev/null || echo "?")
    if [ "$n" = 0 ]; then
      sudo -u postgres dropdb --if-exists "$DRILL" || { RESULT=FAIL; REASON="${REASON:+$REASON; }could not drop $DRILL"; }
    else RESULT=FAIL; REASON="${REASON:+$REASON; }$DRILL kept: ${n} sessions connected to it, drop it with: bash scripts/server/rehearsal.sh cleanup"; fi
    [ "$DUMP_NAME" = "-" ] || rm -f "$DUMPS/from-drive/$DUMP_NAME"
    [ "$RESULT" != FAIL ] || [ -n "$REASON" ] || REASON="stopped by an error in the weekly check itself"
    result
    [ "$RESULT" != FAIL ] || exit 1
  }
  T0=$(date +%s)
  hm=$(TZ=Asia/Kathmandu date +%H%M); hm="${REHEARSAL_NEPAL_HHMM:-$hm}"
  if [ "$((10#$hm))" -ge 2130 ] && [ "$((10#$hm))" -le 2210 ]; then REASON="refused: not between 21:30 and 22:10 Nepal time (the 22:00 backup)"; result; exit 1; fi
  exec 8> "${BACKUP_LOCK:-/tmp/${LIVE}-backup.lock}"   # backups.sh's own lock
  flock -w "${BACKUP_LOCK_WAIT:-1800}" 8 || { REASON="a backup was still running after ${BACKUP_LOCK_WAIT:-1800} s"; result; exit 1; }
  trap finish EXIT
  set +e
  REMOTE="${WEEKLY_REMOTE:-gdrive-crypt:}" bash "$0" restore-drive > "$OUT" 2>&1; rc=$?
  set -e
  cat "$OUT"
  DUMP_NAME="$(sed -nE 's#.*Restore from Drive: .*:(.*/)?([^/ ]+) into .*#\2#p' "$OUT" | tail -1)"; DUMP_NAME="${DUMP_NAME:--}"
  [ "$DUMP_NAME" = "-" ] || SIZE="$(stat -c %s "$DUMPS/from-drive/$DUMP_NAME" 2>/dev/null || echo -)"
  DL="$(sed -nE 's/.*download took ([0-9]+) s.*/\1/p' "$OUT" | tail -1)"; DL="${DL:--}"
  RS="$(sed -nE 's/.*restore took ([0-9]+) s.*/\1/p' "$OUT" | tail -1)"; RS="${RS:--}"
  if [ "$rc" -ne 0 ]; then REASON="restore-drive exited $rc: $(grep -v '^$' "$OUT" | tail -1 | tr -d '"' | cut -c1-200)"; exit 1; fi
  bad="" tables=0
  while read -r t got live; do
    tables=$((tables + 1))
    if [[ "$live" =~ ^[0-9]+$ ]] && [ "$live" -gt 0 ] && ! { [[ "$got" =~ ^[0-9]+$ ]] && [ "$got" -gt 0 ]; }; then bad="$bad $t empty ($got, live $live);"
    elif [[ "$got" =~ ^[0-9]+$ ]] && [[ "$live" =~ ^[0-9]+$ ]] && [ "$got" -gt "$live" ]; then bad="$bad $t restored $got > live $live;"; fi
  done < <(sed -nE 's/^\[[^]]*\] ([a-z_]+): restored ([0-9-]+) \(live now ([0-9-]+);.*/\1 \2 \3/p' "$OUT")
  if [ "$tables" -eq 0 ]; then REASON="no row counts in the restore's output"; exit 1; fi
  if [ -n "$bad" ]; then REASON="row counts:${bad%;}"; exit 1; fi
  if [ $(( $(date +%s) - T0 )) -gt "$TARGET_S" ]; then RESULT=WARN; REASON="restored and counts fine, but over the 30-minute target"
  else RESULT=PASS; REASON="$tables key tables restored, none empty, none above live"; fi
  ;;
cleanup)
  [ -f "$DUMPS/api-3001.pid" ] && kill "$(cat "$DUMPS/api-3001.pid")" 2>/dev/null || true
  rm -f "$DUMPS/api-3001.pid"
  sudo -u postgres dropdb --if-exists "$COPY"; sudo -u postgres dropdb --if-exists "$DRILL"
  say "Copies dropped, 3001 API stopped. The dumps stay in $DUMPS until you delete them."
  ;;
*) sed -n 2,16p "$0"; exit 1;;
esac
