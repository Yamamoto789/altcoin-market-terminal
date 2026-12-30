#!/usr/bin/env bash
# Exercise the host checks and the checksum input path without fetching upstream data.
set -euo pipefail
cd "$(dirname "$0")"
for script in *.sh; do bash -n "$script"; done
node --check check.mjs
bash test-preflight.sh

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cp install.sh "$work/"
cd "$work"
# A correct revision manifest among two invalid inputs distinguishes a failed
# integrity check from a usage error on macOS (issue #62).
printf '%s  node\n%s  order_book_server\n' \
  405cc08b17a727ee51b0f9128918955a84439915 \
  8b4f237904f683aca2dba21a07d87e831ead2a97 > revisions
touch pub_key.asc book.tar.gz
export LC_ALL=C
if bash install.sh --verify-only > result 2>&1; then
  echo 'Invalid deployment inputs passed verification' >&2
  exit 1
fi
grep -Fqx 'revisions: OK' result
grep -Fqx 'pub_key.asc: FAILED' result
grep -Fqx 'book.tar.gz: FAILED' result
echo 'Offline deployment checks passed'
