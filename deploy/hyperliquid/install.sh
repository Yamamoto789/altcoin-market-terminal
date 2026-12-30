#!/usr/bin/env bash
# Fresh install only, as the dedicated unprivileged user on the target.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
# Verification is local only. Installation never enables or starts any unit.
case "${1-}" in
  --verify-only|--mainnet) [[ $# == 1 ]] || exit 2 ;;
  *) echo 'Usage: bash install.sh --verify-only | --mainnet' >&2; exit 2 ;;
esac
if command -v sha256sum >/dev/null; then
  digest=(sha256sum)
else
  digest=(shasum -a 256)
fi
"${digest[@]}" -c - <<'SUMS'
586b5d1104da3b16df92f3901afa567231f813ae74f0660425c8dc07fb1a9872  pub_key.asc
3388029d4ba28d01ac963d8090923a1f16b721d7e72922ee84cc2ffab7aa728a  book.tar.gz
16c1a6ef9b3e1edaff0a1b1b8fdbd21531c432737383d09fae69327318c9e2d0  revisions
SUMS
if [[ $1 == --verify-only ]]; then
  echo 'Pinned inputs verified. No installation or activation performed.'
  exit 0
fi
[[ $EUID != 0 ]] || { echo 'Requires a dedicated non-root account.' >&2; exit 1; }
bash ./preflight.sh "$HOME"
export PATH="$HOME/.cargo/bin:$PATH"
for tool in gpg curl cargo cc pkg-config systemctl systemd-analyze loginctl sha256sum tar; do
  command -v "$tool" >/dev/null || { echo "Missing: $tool" >&2; exit 1; }
done
systemctl --user show -p Version >/dev/null
[[ $(loginctl show-user "$(id -un)" -p Linger --value) == yes ]] || { echo 'Enable user lingering before installation.' >&2; exit 1; }
units="$HOME/.config/systemd/user"
bin="$HOME/.local/bin"
for path in "$HOME"/{visor.json,hl,hl-visor,hl-node} "$units"/amt-hl-* "$bin"/amt-hl-*; do
  [[ ! -e "$path" && ! -L "$path" ]] || { echo "Refusing to replace $path" >&2; exit 1; }
done
for unit in amt-hl-{book,node,space}.service amt-hl-space.timer; do
  [[ $(systemctl --user show -p LoadState --value "$unit") == not-found ]] || { echo "Unit already present: $unit" >&2; exit 1; }
done
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
mkdir -m 700 "$work/keyring" "$work/src"
gpg --homedir "$work/keyring" --batch --import pub_key.asc
for name in hl-visor hl-visor.asc; do
  curl -fsS --proto '=https' --max-time 180 --retry 2 "https://binaries.hyperliquid.xyz/Mainnet/$name" -o "$work/$name"
done
gpg --homedir "$work/keyring" --batch --no-auto-key-retrieve --verify "$work/hl-visor.asc" "$work/hl-visor"
tar -xzf book.tar.gz -C "$work/src" --strip-components=1 --no-same-owner
CARGO_TARGET_DIR="$work/target" cargo build --manifest-path "$work/src/Cargo.toml" --locked --release --bin websocket_server
"$work/target/release/websocket_server" --help >/dev/null
# The visor uses the account's own GnuPG keyring to verify hl-node updates.
gpg --batch --import pub_key.asc
install -d -m 700 "$HOME/hl" "$units" "$bin"
install -m 700 "$work/hl-visor" "$HOME/hl-visor"
install -m 700 "$work/target/release/websocket_server" "$bin/amt-hl-book"
install -m 700 space.sh "$bin/amt-hl-space"
printf '%s\n' '{"chain":"Mainnet"}' > "$HOME/visor.json"
install -m 600 amt-hl-{book,node,space}.service amt-hl-space.timer "$units/"
systemd-analyze --user verify "$units"/amt-hl-*
systemctl --user daemon-reload
echo 'Installed. Services remain disabled. See README.md for the separate activation step.'
