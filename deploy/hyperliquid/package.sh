#!/usr/bin/env bash
# Only local files. No network, service manager or installation.
set -euo pipefail
umask 077
[[ $# == 1 && -d "$1" ]] || { echo "Usage: bash package.sh INPUT_DIRECTORY" >&2; exit 2; }
inputs=$(cd "$1" && pwd)
cd "$(dirname "$0")"
mkdir -p dist
stage=$(mktemp -d "$PWD/dist/.bundle.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
mkdir "$stage/files" "$stage/check"
cp "$inputs"/{book.tar.gz,pub_key.asc,revisions} "$stage/files/"
cp README.md {install,preflight,space,test-preflight}.sh amt-hl-{book,node,space}.service amt-hl-space.timer "$stage/files/"
archive=amt-hl-mainnet.tar.gz
(
  cd "$stage/files"
  bash install.sh --verify-only
  for script in *.sh; do bash -n "$script"; done
  shasum -a 256 ./* > ../SHA256SUMS
  mv ../SHA256SUMS .
  COPYFILE_DISABLE=1 tar -czf "$stage/$archive" ./*
)
(
  cd "$stage/check"
  tar -xzf "$stage/$archive"
  shasum -a 256 -c SHA256SUMS
  bash install.sh --verify-only
  bash test-preflight.sh
)
(cd "$stage" && shasum -a 256 "$archive" > "$archive.sha256")
mv "$stage/$archive" "$stage/$archive.sha256" dist/
printf 'Prepared %s/dist/%s\n' "$PWD" "$archive"
