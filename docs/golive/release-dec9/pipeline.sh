# usage: DB=... PORT=... CAPTURE_PORT=... DIST=... bash pipeline.sh  (the whole 1D run on one copy)
cd "$(dirname "$0")"
bash chain.sh && node tail1d.js && node sulweek.js A && node sulweek.js B && node lhcsnap1d.js out/lhc-$DB.json && echo "== $(date +%T) pipeline done"
