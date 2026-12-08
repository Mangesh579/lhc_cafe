# usage: DB=... PORT=... CAPTURE_PORT=... DIST=... bash chain.sh   (LHC flows of rehearsals 1, 1B, 1C on a fresh copy)
cd "$(dirname "$0")"
set -e
echo "== $(date +%T) gen setup"; node gen.js setup
echo "== $(date +%T) gen days"; node gen.js days 2026-11-17 2026-12-06
for p in A B C D D2 E F; do echo "== $(date +%T) 1B $p"; node gen1b.js $p; done
for p in A B C C2 D; do echo "== $(date +%T) 1C $p"; node gen1c.js $p; done
echo "== $(date +%T) chain done"
