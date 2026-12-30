#!/usr/bin/env bash
# Run on the operator workstation. Only public, pinned inputs go into the bundle.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
here=$PWD
node=405cc08b17a727ee51b0f9128918955a84439915
book=8b4f237904f683aca2dba21a07d87e831ead2a97
[[ $(gh api user --jq .login) == Yamamoto789 ]] || { echo 'Cannot verify operator' >&2; exit 1; }
for repo in node order_book_server; do
  [[ $(gh api "repos/hyperliquid-dex/$repo" --jq 'select(.visibility=="public" and .permissions.pull) | .full_name') == "hyperliquid-dex/$repo" ]] || exit 1
done
stage=$(mktemp -d "${TMPDIR:-/tmp}/amt-hl.XXXXXXXX")
cd "$stage"
gh api -H 'Accept: application/vnd.github.raw+json' "repos/hyperliquid-dex/node/contents/pub_key.asc?ref=$node" > pub_key.asc
gh api "repos/hyperliquid-dex/order_book_server/tarball/$book" > book.tar.gz
printf '%s  node\n%s  order_book_server\n' "$node" "$book" > revisions
cp "$here/install.sh" .
bash install.sh --verify-only
tar -tzf book.tar.gz > members
grep -Eq "^[^/]+-${book:0:7}/Cargo.lock$" members
grep -Eq "^[^/]+-${book:0:7}/binaries/src/bin/websocket_server.rs$" members
shasum -a 256 pub_key.asc book.tar.gz revisions > SHA256SUMS
printf 'Verified input directory: %s\n' "$stage"
bash "$here/package.sh" "$stage"
