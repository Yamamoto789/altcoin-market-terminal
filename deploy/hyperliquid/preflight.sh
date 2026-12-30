#!/usr/bin/env bash
# Read-only preflight for a Hyperliquid mainnet non-validator node plus a local
# order_book_server. It reads system facts, prints a report and changes nothing.
# It never opens a connection, so SSD type and public reachability stay manual.
#
# Usage: preflight.sh [DATA_PATH]     (DATA_PATH defaults to $HOME)
# Exit:  0 automatic checks passed, 1 at least one failed, 2 usage error
set -u

readonly REQUIRED_OS_ID=ubuntu
readonly REQUIRED_OS_VERSION=24.04
readonly MIN_VCPU=16
# Decimal GB. Nominal 128 GB RAM and 500 GB SSD, less what firmware, the kernel,
# boot partitions and filesystem metadata normally take.
readonly MIN_RAM_GB=122
readonly MIN_DISK_GB=470
readonly MIN_DISK_FREE_GB=400

failures=0

pass() { printf '[PASS]   %s\n' "$1"; }
manual() { printf '[MANUAL] %s\n' "$1"; }
fail() {
  printf '[FAIL]   %s\n' "$1"
  printf '         Fix: %s\n' "$2"
  failures=$((failures + 1))
}

usage() {
  printf 'Usage: preflight.sh [DATA_PATH]\n'
  printf 'Read-only host check for a Hyperliquid mainnet non-validator and order_book_server.\n'
  printf 'DATA_PATH is an existing directory on the disk that will hold node data (default: $HOME).\n'
  printf 'Exit status: 0 automatic checks passed, 1 a check failed, 2 usage error.\n'
}

is_number() { [[ "$1" =~ ^[0-9]+$ ]]; }

# $1 is in KiB, $2 in decimal GB.
kib_at_least_gb() { [[ $(($1 * 1024)) -ge $(($2 * 1000000000)) ]]; }

format_gb() {
  local tenths=$(($1 * 1024 / 100000000))
  printf '%d.%d GB' $((tenths / 10)) $((tenths % 10))
}

# --- Parsers: stdin to stdout -------------------------------------------------

parse_os_release() {
  local key value id='' version=''
  while IFS='=' read -r key value || [[ -n "$key" ]]; do
    value=${value#[\"\']}
    value=${value%[\"\']}
    case "$key" in
      ID) id=$value ;;
      VERSION_ID) version=$value ;;
    esac
  done
  printf '%s %s\n' "$id" "$version"
}

parse_mem_total() {
  local key value unit
  while read -r key value unit; do
    if [[ "$key" == MemTotal: && "$unit" == kB ]]; then
      printf '%s\n' "$value"
      return
    fi
  done
}

# Prints "TOTAL_KIB AVAILABLE_KIB". Matching on the numeric columns keeps device
# names and mount points that contain spaces from shifting the fields.
parse_df() {
  local line
  local columns='[[:space:]]([0-9]+)[[:space:]]+[0-9]+[[:space:]]+([0-9]+)[[:space:]]+([0-9]+%|-)[[:space:]]'
  while IFS= read -r line; do
    if [[ "$line" =~ $columns ]]; then
      printf '%s %s\n' "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}"
      return
    fi
  done
}

# Prints the decimal port of every socket in LISTEN state (0A).
parse_listening_ports() {
  local slot address remote state rest
  while read -r slot address remote state rest; do
    if [[ "$state" == 0A ]]; then
      printf '%d\n' "0x${address##*:}"
    fi
  done
}

# --- Probes: fixed sources, no configuration ----------------------------------

probe_os() { [[ -r /etc/os-release ]] && parse_os_release </etc/os-release; }
probe_platform() { command uname -sm; }
probe_vcpu() { command nproc 2>/dev/null; }
probe_ram_kib() { [[ -r /proc/meminfo ]] && parse_mem_total </proc/meminfo; }
probe_disk_kib() { command df -P -k -- "$1" 2>/dev/null | parse_df; }
probe_listening_ports() {
  [[ -r /proc/net/tcp ]] || return 1
  parse_listening_ports </proc/net/tcp
  # Absent when IPv6 is disabled.
  if [[ -e /proc/net/tcp6 ]]; then
    [[ -r /proc/net/tcp6 ]] || return 1
    parse_listening_ports </proc/net/tcp6
  fi
}

# --- Checks: an unknown value always fails ------------------------------------

check_os() {
  if [[ "$1" == "$REQUIRED_OS_ID $REQUIRED_OS_VERSION" ]]; then
    pass "OS: Ubuntu $REQUIRED_OS_VERSION"
  else
    fail "OS: found '${1:-unknown}', need Ubuntu $REQUIRED_OS_VERSION" \
      "Use a host installed with Ubuntu $REQUIRED_OS_VERSION. No other release or derivative is supported."
  fi
}

check_platform() {
  if [[ "$1" == 'Linux x86_64' ]]; then
    pass "Architecture: $1"
  else
    fail "Architecture: found '${1:-unknown}', need Linux x86_64" \
      'Use an x86_64 (Intel or AMD) Linux host. The node binary does not run natively on ARM or macOS.'
  fi
}

check_vcpu() {
  if ! is_number "$1"; then
    fail 'CPU: could not determine the vCPU count' 'Run this on the Ubuntu host, where nproc is available.'
  elif [[ "$1" -ge "$MIN_VCPU" ]]; then
    pass "CPU: $1 vCPU usable (need $MIN_VCPU)"
  else
    fail "CPU: $1 vCPU usable, need $MIN_VCPU" \
      'Choose a larger instance, or lift any CPU affinity limit on this shell.'
  fi
}

check_ram() {
  if ! is_number "$1"; then
    fail 'RAM: could not read MemTotal' 'Run this on the Ubuntu host, where /proc/meminfo is available.'
  elif kib_at_least_gb "$1" "$MIN_RAM_GB"; then
    pass "RAM: $(format_gb "$1") usable (need 128 GB nominal, at least $MIN_RAM_GB GB usable)"
  else
    fail "RAM: $(format_gb "$1") usable, need 128 GB nominal (at least $MIN_RAM_GB GB usable)" \
      'Choose a host with 128 GB of RAM or more. Swap does not count.'
  fi
}

check_disk() {
  local path=$1 total=$2 available=$3
  if ! is_number "$total" || ! is_number "$available"; then
    fail "Disk: could not determine the size of the filesystem holding $path" \
      "Inspect it with: df -h -- '$path'"
    return
  fi
  if kib_at_least_gb "$total" "$MIN_DISK_GB"; then
    pass "Disk size: $(format_gb "$total") filesystem (need 500 GB nominal, at least $MIN_DISK_GB GB formatted)"
  else
    fail "Disk size: $(format_gb "$total") filesystem, need 500 GB nominal (at least $MIN_DISK_GB GB formatted)" \
      'Pass a path on the larger disk, or grow the partition or LVM volume if lsblk shows unallocated space.'
  fi
  if kib_at_least_gb "$available" "$MIN_DISK_FREE_GB"; then
    pass "Disk free: $(format_gb "$available") available (need $MIN_DISK_FREE_GB GB for a fresh deployment)"
  else
    fail "Disk free: $(format_gb "$available") available, need $MIN_DISK_FREE_GB GB for a fresh deployment" \
      'Free space on this filesystem or use an emptier disk.'
  fi
}

check_storage() {
  local path=$1 sizes
  if [[ ! -d "$path" ]]; then
    # Checking a parent instead could silently measure the wrong disk.
    fail "Data path: $path is not an accessible directory" \
      'Mount the data disk and create the directory first, then rerun with that path.'
    return
  fi
  if [[ -w "$path" ]]; then
    pass "Data path: $path is writable by this user"
  else
    fail "Data path: $path is not writable by this user" \
      'Rerun as the user that will run the node, or correct the ownership or read-only mount.'
  fi
  sizes=$(probe_disk_kib "$path")
  check_disk "$path" "${sizes%% *}" "${sizes##* }"
}

# $1 is a newline-separated list of listening ports.
check_port() {
  local listening=$1 port=$2 purpose=$3
  case $'\n'"$listening"$'\n' in
    *$'\n'"$port"$'\n'*)
      fail "Port $port ($purpose): already has a local listener" \
        "Find it with: ss -ltnp 'sport = :$port'. Stop or move it. An existing node also triggers this."
      ;;
    *) pass "Port $port ($purpose): no local listener" ;;
  esac
}

check_ports() {
  local listening
  if ! listening=$(probe_listening_ports); then
    fail 'Ports: could not read local listeners' 'Run this on the Ubuntu host, where /proc/net/tcp is available.'
    return
  fi
  check_port "$listening" 4001 'public gossip'
  check_port "$listening" 4002 'public gossip'
  check_port "$listening" 3001 'local info'
  check_port "$listening" 8000 'local websocket'
}

print_manual_checks() {
  manual "SSD: confirm with the provider that $1 is on SSD or NVMe. Virtual disks can misreport this in lsblk."
  manual 'Node data location: this report covers only the path above. Confirm the node will write there.'
  manual 'Host: run this on the machine itself. Inside a container it can show limits the node will not get.'
  manual 'Reachability: allow inbound TCP 4001 and 4002 from anywhere in the host and provider firewalls.'
  manual 'Reachability: once the node runs, test both ports from another network. A free port is not proof.'
  manual 'Exposure: keep 3001 (info) and 8000 (websocket) on 127.0.0.1 and closed in both firewalls.'
}

main() {
  local data_path
  case "${1-}" in
    -h | --help)
      usage
      return 0
      ;;
    --) shift ;;
    -*)
      printf 'Unknown option: %s\n' "$1" >&2
      usage >&2
      return 2
      ;;
  esac
  if [[ $# -gt 1 ]]; then
    printf 'Expected at most one data path\n' >&2
    usage >&2
    return 2
  fi
  # An explicit empty argument is usually an unset variable, so do not default it.
  data_path=${1-${HOME-}}
  if [[ -z "$data_path" ]]; then
    printf 'The data path is empty. Pass a directory or set HOME.\n' >&2
    return 2
  fi

  # Use the system tools and ignore variables that would change what nproc reports.
  PATH=/usr/bin:/bin
  export LC_ALL=C
  unset OMP_NUM_THREADS OMP_THREAD_LIMIT

  printf 'Hyperliquid mainnet non-validator preflight (read-only, no network)\n'
  printf 'Data path: %s\n\n' "$data_path"
  check_os "$(probe_os)"
  check_platform "$(probe_platform)"
  check_vcpu "$(probe_vcpu)"
  check_ram "$(probe_ram_kib)"
  check_storage "$data_path"
  check_ports
  printf '\nNot verified automatically:\n'
  print_manual_checks "$data_path"

  if [[ "$failures" -gt 0 ]]; then
    printf '\nResult: NOT READY, %d automatic check(s) failed.\n' "$failures"
    return 1
  fi
  printf '\nResult: automatic checks passed. Complete the manual checks before deploying.\n'
}

# Sourcing only defines functions. The fallback keeps `bash -s < preflight.sh` running main.
if [[ "${BASH_SOURCE[0]:-$0}" == "$0" ]]; then
  main "$@"
  exit
fi
