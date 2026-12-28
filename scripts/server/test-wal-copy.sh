#!/usr/bin/env bash
# Shell test of wal-copy.sh (backup-watch, 2026-12-28) with the real rclone on the PATH and a throwaway rclone config: a local
# folder as "Drive" and a crypt remote over it, as gdrive-crypt: is over CafeNexusBackupsEncrypted. No Google, no server.
# Run it in Linux or WSL (it needs flock and rclone):   bash scripts/server/test-wal-copy.sh
# It proves: a normal run copies the files encrypted (not the .tmp), logs "OK <n> files", writes the status and rclone
# cryptcheck finds 0 differences; a second run copies 0; an rclone failure logs one FAILED line and leaves the status alone;
# a token in rclone's error is hidden; a second run while one is going logs SKIPPED and waits for nothing.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
command -v rclone > /dev/null || { echo "rclone is not on the PATH"; exit 2; }
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
FAILS=0 N=0
check() { N=$((N + 1)); if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; FAILS=$((FAILS + 1)); fi; }

mkdir -p "$T/wal" "$T/drive/CafeNexusBackupsEncrypted"
export RCLONE_CONFIG="$T/rclone.conf"
cat > "$RCLONE_CONFIG" <<EOF
[testcrypt]
type = crypt
remote = $T/drive/CafeNexusBackupsEncrypted
password = $(rclone obscure test-password-1)
password2 = $(rclone obscure test-password-2)
EOF
export WAL_SRC="$T/wal" WAL_DEST="testcrypt:wal_archive" WAL_LOG="$T/wal-copy.log" WAL_STATUS="$T/wal-copy.status" WAL_LOCK="$T/wal.lock"
for f in 000000010000000000000001 000000010000000000000002 000000010000000000000003; do head -c 20000 /dev/urandom > "$T/wal/$f.gz"; done
echo half > "$T/wal/000000010000000000000004.gz.tmp"
run() { bash "$HERE/wal-copy.sh" < /dev/null > "$T/out" 2>&1; }

# 1. normal run
run; RC=$?
check "normal: exit 0" '[ $RC -eq 0 ]'
check "normal: one line, OK 3 files" '[ "$(wc -l < "$WAL_LOG")" -eq 1 ] && grep -qE "^\[[^]]+\] OK 3 files copied in [0-9]+ s$" "$WAL_LOG"'
check "normal: status written" '[ -s "$WAL_STATUS" ] && date -d "$(head -1 "$WAL_STATUS")" +%s > /dev/null'
check "normal: nothing on the screen under cron" '[ ! -s "$T/out" ]'
check "normal: the .tmp is not copied" '[ "$(rclone lsf testcrypt:wal_archive | grep -c .tmp)" -eq 0 ] && [ "$(rclone lsf testcrypt:wal_archive | wc -l)" -eq 3 ]'
check "normal: stored encrypted (no plain names in the Drive folder)" '! find "$T/drive" -name "*0000000100*" | grep -q .'
rclone cryptcheck "$T/wal" testcrypt:wal_archive --exclude "*.tmp" > "$T/cc" 2>&1; CC=$?
check "normal: rclone cryptcheck 0 differences" '[ $CC -eq 0 ] && grep -q "0 differences found" "$T/cc"'

# 2. nothing new
sleep 1; run
check "second run: OK 0 files" 'tail -1 "$WAL_LOG" | grep -qE "\] OK 0 files copied"'

# 3. rclone failure: status unchanged, one FAILED line
cp "$WAL_STATUS" "$T/status.before"
WAL_DEST="nosuchremote:wal_archive" bash "$HERE/wal-copy.sh" < /dev/null > /dev/null 2>&1; RC=$?
check "failure: exit 1" '[ $RC -eq 1 ]'
check "failure: one FAILED line with rclone's reason" '[ "$(wc -l < "$WAL_LOG")" -eq 3 ] && tail -1 "$WAL_LOG" | grep -qE "\] FAILED after [0-9]+ s: .*nosuchremote"'
check "failure: status unchanged" 'cmp -s "$WAL_STATUS" "$T/status.before"'

# 4. a token in rclone's error is hidden (a fake rclone that fails like a broken Drive login)
mkdir -p "$T/bin"; cat > "$T/bin/rclone" <<'EOF'
#!/usr/bin/env bash
echo '2026/12/20 05:06:01 ERROR : wal_archive: error reading destination directory: couldn'"'"'t fetch token: oauth2: "invalid_grant" {"access_token":"ya29.SECRETabc123","refresh_token":"1//0gSECRETrefresh12345"} Bearer abc.SECRET' >&2
exit 1
EOF
chmod +x "$T/bin/rclone"
PATH="$T/bin:$PATH" bash "$HERE/wal-copy.sh" < /dev/null > /dev/null 2>&1
check "secret: FAILED line without the token" 'tail -1 "$WAL_LOG" | grep -q "FAILED" && ! grep -q SECRET "$WAL_LOG" && tail -1 "$WAL_LOG" | grep -q "<hidden>"'
check "secret: the line is at most 300 characters after the time" '[ "$(tail -1 "$WAL_LOG" | sed "s/^\[[^]]*\] //" | wc -c)" -le 301 ]'

# 5. overlapping runs: a run already holds the lock
( exec 9> "$WAL_LOCK"; flock 9; sleep 5 ) & HOLDER=$!
sleep 1; cp "$WAL_STATUS" "$T/status.before"
start=$(date +%s); run; RC=$?; took=$(( $(date +%s) - start ))
check "lock: SKIPPED line, exit 0, no wait" '[ $RC -eq 0 ] && tail -1 "$WAL_LOG" | grep -q "SKIPPED: the previous run is still going" && [ $took -le 2 ]'
check "lock: status unchanged" 'cmp -s "$WAL_STATUS" "$T/status.before"'
wait "$HOLDER"
run
check "lock: the next run after it works" 'tail -1 "$WAL_LOG" | grep -q "\] OK "'

# 6. the archive folder is missing
WAL_SRC="$T/nowhere" bash "$HERE/wal-copy.sh" < /dev/null > /dev/null 2>&1; RC=$?
check "missing folder: FAILED, exit 1" '[ $RC -eq 1 ] && tail -1 "$WAL_LOG" | grep -q "FAILED after 0 s: .*not a readable folder"'
check "no config, key or password ever in the log" '! grep -qiE "password|test-password|obscure" "$WAL_LOG"'

echo "$((N - FAILS)) of $N passed"; [ "$FAILS" -eq 0 ]
