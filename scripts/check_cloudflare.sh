#!/bin/sh
# Checks the Cloudflare checklist (design doc 12.1) through the public address.
# Usage: scripts/check_cloudflare.sh https://ledger.example.com
set -u
BASE="${1:?usage: $0 https://ledger.<domain>}"
fail=0
hdr() { curl -sI "$BASE$1" | tr -d '\r' | awk -v k="$2" 'tolower($1)==tolower(k)":" {sub(/^[^:]*: /,""); print}'; }
say() { if [ "$1" = ok ]; then echo "PASS  $2"; else echo "FAIL  $2"; fail=1; fi; }

for p in /sw.js /api/health /; do
  s=$(hdr "$p" cf-cache-status); c=$(hdr "$p" cache-control)
  [ "$s" != "HIT" ] && say ok "$p not served from Cloudflare cache (cf-cache-status=${s:-none}, cache-control=$c)" \
                     || say no "$p is cached by Cloudflare (check Cache Everything / Edge TTL rules for this hostname)"
done
asset=$(curl -s "$BASE/" | grep -o '/assets/index-[^"]*\.js' | head -1)
c=$(hdr "$asset" cache-control)
echo "$c" | grep -q immutable && say ok "$asset is long-cacheable ($c)" || say no "$asset cache-control is '$c'"
curl -s "$BASE/" | grep -qi rocket-loader && say no "Rocket Loader is injecting scripts: add a Configuration Rule for this hostname" \
                                          || say ok "no Rocket Loader script in the page"
exit $fail
