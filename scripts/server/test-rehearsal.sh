#!/usr/bin/env bash
# Test of rehearsal.sh weekly (backup-watch, 2026-12-28) against a THROWAWAY PostgreSQL (never the server) and the real rclone
# with a crypt remote over a local folder. It makes its own cafenexus (six key tables) on that throwaway server, so the
# script's fixed names are safe there. Run it in Linux or WSL, with psql, pg_dump, pg_restore, createdb, dropdb and rclone:
#   TEST_PG_PORT=15546 bash scripts/server/test-rehearsal.sh
# Windows' PostgreSQL from WSL: TEST_PG_EXE="/mnt/c/Program Files/PostgreSQL/18/bin" (paths are passed through wslpath).
# It proves: PASS with the dump's name and size, download and restore seconds, the status file, the scratch database dropped,
# the downloaded dump deleted, live untouched, one line under cron; FAIL (status kept, scratch dropped) when a restored count
# is above live, when a key table restored empty while live has rows, when the dump is broken, when no dump is on the
# remote; the scratch database kept (FAIL) while someone is connected to it; refused while backups.sh's lock is held and
# between 21:30 and 22:10 Nepal time.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
command -v rclone > /dev/null || { echo "rclone is not on the PATH"; exit 2; }
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
FAILS=0 N=0
check() { N=$((N + 1)); if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; FAILS=$((FAILS + 1)); fi; }

# --- PostgreSQL through wrappers (host, port, user postgres), and sudo -u postgres X -> X ---------------------------------
B="$T/bin"; mkdir -p "$B"
EXE="${TEST_PG_EXE:-}"
for c in psql pg_dump pg_restore createdb dropdb; do
  if [ -n "$EXE" ]; then real="$EXE/$c.exe"; else real="$(command -v $c)"; fi
  [ -n "$real" ] || { echo "$c not found"; exit 2; }
  cat > "$B/$c" <<EOF
#!/usr/bin/env bash
set -o pipefail
args=()
for a in "\$@"; do if [ -n "$EXE" ] && [ "\${a#/}" != "\$a" ] && [ -e "\$a" ]; then args+=("\$(wslpath -w "\$a")"); else args+=("\$a"); fi; done
EOF
  # (Windows' tools print 'could not find a "psql.exe" to execute' under WSL: harmless, dropped)
  if [ "$c" = psql ]; then echo "\"$real\" -h \"${TEST_PG_HOST:-127.0.0.1}\" -p \"${TEST_PG_PORT:-5432}\" -U postgres \"\${args[@]}\" 2> >(grep -v 'could not find a' >&2) | tr -d '\r'" >> "$B/$c"
  else echo "exec \"$real\" -h \"${TEST_PG_HOST:-127.0.0.1}\" -p \"${TEST_PG_PORT:-5432}\" -U postgres \"\${args[@]}\" 2> >(grep -v 'could not find a' >&2)" >> "$B/$c"; fi
done
printf '#!/usr/bin/env bash\n[ "$1" = "-u" ] && shift 2\nexec "$@"\n' > "$B/sudo"
chmod +x "$B"/*
export PATH="$B:$PATH"
psql postgres -XAtc "select 1" > /dev/null || { echo "no test PostgreSQL on port ${TEST_PG_PORT:-5432}"; exit 2; }
for d in cafenexus cafenexus_restore_test; do
  [ "$(psql postgres -XAtc "select count(*) from pg_database where datname='$d'")" = 0 ] || { echo "refused: $d already exists on this test server"; exit 2; }
done

export RCLONE_CONFIG="$T/rclone.conf"
mkdir -p "$T/drive/enc"
printf '[testcrypt]\ntype = crypt\nremote = %s\npassword = %s\n' "$T/drive/enc" "$(rclone obscure pw)" > "$RCLONE_CONFIG"
export REHEARSAL_DIR="$T/dumps" REHEARSAL_LOG="$T/rehearsal.log" REHEARSAL_STATUS="$T/rehearsal.status" \
  BACKUP_LOCK="$T/backup.lock" WEEKLY_REMOTE="testcrypt:" REHEARSAL_NEPAL_HHMM=1015
KEYS="orders journal_entries journal_lines audit_log bill_print_logs hotel_reservations"
live() { psql cafenexus -XAtc "$1"; }
counts() { for t in $KEYS; do printf '%s=%s ' "$t" "$(live "select count(*) from $t")"; done; }
dump_up() { pg_dump -Fc cafenexus > "$T/$1" && rclone copy "$T/$1" testcrypt: && rm -f "$T/$1"; }
weekly() { bash "$HERE/rehearsal.sh" weekly < /dev/null > "$T/out" 2>&1; }
drill_exists() { [ "$(psql postgres -XAtc "select count(*) from pg_database where datname='cafenexus_restore_test'")" = 1 ]; }
last() { tail -1 "$REHEARSAL_LOG"; }

createdb cafenexus
for t in $KEYS; do live "create table $t (id int); insert into $t select generate_series(1, 5);" > /dev/null; done
dump_up cafenexus_20261227_2200.dump
SIZE=$(rclone lsjson testcrypt:cafenexus_20261227_2200.dump | grep -o '"Size":[0-9]*' | cut -d: -f2)

# 1. PASS
before="$(counts)"
weekly; RC=$?
check "PASS: exit 0" '[ $RC -eq 0 ]'
check "PASS: the result line" 'last | grep -qE "^[0-9-]+T[^ ]+ PASS dump=cafenexus_20261227_2200.dump size=$SIZE download_s=[0-9]+ restore_s=[0-9]+ total_s=[0-9]+ reason=\"6 key tables restored"'
check "PASS: status written with the dump" '[ "$(sed -n 2p "$REHEARSAL_STATUS")" = cafenexus_20261227_2200.dump ]'
check "PASS: scratch database dropped" '! drill_exists'
check "PASS: downloaded dump deleted" '[ -z "$(ls -A "$T/dumps/from-drive" 2>/dev/null)" ]'
check "PASS: live untouched" '[ "$(counts)" = "$before" ]'
check "PASS: one result line in the log" '[ "$(grep -c " PASS dump=" "$REHEARSAL_LOG")" -eq 1 ]'
bash "$HERE/rehearsal.sh" weekly < /dev/null >> "$REHEARSAL_LOG" 2>&1
check "PASS under cron (>> the log): the result line once, not twice" '[ "$(grep -c " PASS dump=" "$REHEARSAL_LOG")" -eq 2 ]'
cp "$REHEARSAL_STATUS" "$T/status.pass"

# 2. FAIL: a restored count above live (rows gone from live since the dump)
live "delete from orders where id > 2" > /dev/null
weekly; RC=$?
check "above live: FAIL, exit 1" '[ $RC -eq 1 ] && last | grep -q " FAIL .*orders restored 5 > live 2"'
check "above live: status kept, scratch dropped" 'cmp -s "$REHEARSAL_STATUS" "$T/status.pass" && ! drill_exists'
live "insert into orders values (3),(4),(5)" > /dev/null

# 3. FAIL: a key table restored empty while live has rows
live "truncate hotel_reservations" > /dev/null; dump_up cafenexus_20261228_1400.dump
live "insert into hotel_reservations select generate_series(1, 5)" > /dev/null
weekly
check "empty table: FAIL" 'last | grep -q " FAIL dump=cafenexus_20261228_1400.dump .*hotel_reservations empty (0, live 5)" && ! drill_exists'

# 4. FAIL: a broken dump (the newest on the remote)
head -c 5000 /dev/urandom > "$T/cafenexus_20261228_2200.dump"; rclone copy "$T/cafenexus_20261228_2200.dump" testcrypt:
weekly; RC=$?
check "broken dump: FAIL with restore-drive's exit" '[ $RC -eq 1 ] && last | grep -qE " FAIL dump=cafenexus_20261228_2200.dump .*reason=\"restore-drive exited [1-9]"'
check "broken dump: scratch dropped, status kept" '! drill_exists && cmp -s "$REHEARSAL_STATUS" "$T/status.pass"'
rclone deletefile testcrypt:cafenexus_20261228_2200.dump

# 5. someone connected to the scratch database: it is kept and the run FAILS
createdb cafenexus_restore_test
psql cafenexus_restore_test -XAtc "select pg_sleep(15)" > /dev/null 2>&1 & SLEEPER=$!
sleep 3
weekly; RC=$?
check "connected: FAIL, scratch kept, says so" '[ $RC -eq 1 ] && last | grep -q "cafenexus_restore_test kept: 1 sessions connected" && drill_exists'
wait "$SLEEPER"; dropdb --if-exists cafenexus_restore_test

# 6. a backup is running (backups.sh's lock held)
( exec 9> "$BACKUP_LOCK"; flock 9; sleep 6 ) & HOLDER=$!
sleep 1
BACKUP_LOCK_WAIT=2 weekly; RC=$?
check "backup running: FAIL, nothing restored" '[ $RC -eq 1 ] && last | grep -q "FAIL .*a backup was still running after 2 s" && ! drill_exists'
wait "$HOLDER"

# 7. 22:05 Nepal time
REHEARSAL_NEPAL_HHMM=2205 weekly; RC=$?
check "22:05 Nepal: refused" '[ $RC -eq 1 ] && last | grep -q "refused: not between 21:30 and 22:10"'

# 8. no dump on the remote
rclone purge testcrypt: > /dev/null 2>&1; mkdir -p "$T/drive/enc"
weekly; RC=$?
check "no dump on the remote: FAIL" '[ $RC -eq 1 ] && last | grep -q "FAIL dump=- .*No backup found"'
check "live never changed by any run" '[ "$(counts)" = "$before" ]'

cat "$REHEARSAL_LOG" > "${KEEP_LOG:-/dev/null}"; dropdb cafenexus
echo "$((N - FAILS)) of $N passed"; [ "$FAILS" -eq 0 ]
