#!/usr/bin/env bash
# Do not delete node state or other files on low space.
set -u
available=$(LC_ALL=C df -Pk "$HOME/hl" | awk 'NR==2 {print $4}')
if [[ $available =~ ^[0-9]+$ ]] && (( available >= 64*1024*1024 )); then
  exit 0
fi
echo 'Cannot verify 64 GiB available for Hyperliquid. Check the volume before starting again.' >&2
if [[ ${1-} == monitor ]]; then
  systemctl --user --no-block stop amt-hl-node.service amt-hl-book.service
fi
exit 1
