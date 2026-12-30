#!/usr/bin/env bash
# Offline tests for preflight.sh. They need no Linux host, network or privileges.
# Probes are replaced only inside this process, after sourcing. The script has no
# option or variable that does the same.
set -u

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
script="$here/preflight.sh"
# shellcheck source=preflight.sh
source "$script"

tests=0
failed=0
work=$(mktemp -d)
trap 'chmod -R u+w "$work"; rm -rf "$work"' EXIT

report() {
  tests=$((tests + 1))
  if [[ "$1" == ok ]]; then return; fi
  failed=$((failed + 1))
  printf 'FAILED: %s\n%s\n' "$2" "$3" >&2
}
equals() { # name expected actual
  if [[ "$2" == "$3" ]]; then report ok; else report no "$1" "  expected: $2"$'\n'"  actual:   $3"; fi
}
contains() { # name needle haystack
  if [[ "$3" == *"$2"* ]]; then report ok; else report no "$1" "  missing: $2"$'\n'"  in: $3"; fi
}
lacks() { # name needle haystack
  if [[ "$3" != *"$2"* ]]; then report ok; else report no "$1" "  unexpected: $2"$'\n'"  in: $3"; fi
}
# A failed check must also say how to fix it.
passes() { contains "$1" '[PASS]' "$2"; lacks "$1" '[FAIL]' "$2"; }
fails() { contains "$1" '[FAIL]' "$2"; contains "$1" 'Fix: ' "$2"; }

# --- Parsers ---
equals 'os-release: quoted version' 'ubuntu 24.04' \
  "$(printf 'PRETTY_NAME="Ubuntu 24.04.3 LTS"\nVERSION_ID="24.04"\nID=ubuntu\nID_LIKE=debian\n' | parse_os_release)"
equals 'os-release: single quotes, no final newline' 'ubuntu 24.04' \
  "$(printf "ID='ubuntu'\nVERSION_ID='24.04'" | parse_os_release)"
equals 'os-release: ID_LIKE is not ID' 'linuxmint 22' \
  "$(printf 'ID_LIKE="ubuntu debian"\nID=linuxmint\nVERSION_ID="22"\n' | parse_os_release)"
equals 'meminfo: MemTotal only' '131887000' \
  "$(printf 'MemTotal:       131887000 kB\nMemFree:        1000 kB\nSwapTotal:      999 kB\n' | parse_mem_total)"
equals 'meminfo: missing MemTotal' '' "$(printf 'MemFree: 1000 kB\n' | parse_mem_total)"

df_header='Filesystem     1024-blocks     Used Available Capacity Mounted on'
equals 'df: normal' '478000000 440000000' \
  "$(printf '%s\n/dev/nvme0n1p1   478000000 13000000 440000000       3%% /\n' "$df_header" | parse_df)"
equals 'df: spaces in device and mount' '478000000 440000000' \
  "$(printf '%s\nmap auto home 478000000 13000000 440000000 3%% /mnt/my 2 disk\n' "$df_header" | parse_df)"
equals 'df: header only' '' "$(printf '%s\n' "$df_header" | parse_df)"

tcp_table='  sl  local_address rem_address   st tx_queue rx_queue
   0: 0100007F:0BB9 00000000:0000 0A 00000000:00000000
   1: 0100007F:0FA1 0100007F:1F40 01 00000000:00000000'
equals 'tcp: LISTEN only, established ignored' '3001' "$(printf '%s\n' "$tcp_table" | parse_listening_ports)"
equals 'tcp6: long address' '8000' \
  "$(printf '   0: 00000000000000000000000000000000:1F40 00000000000000000000000000000000:0000 0A 0:0\n' | parse_listening_ports)"

# --- OS and architecture ---
passes 'Ubuntu 24.04' "$(check_os 'ubuntu 24.04')"
for value in 'ubuntu 22.04' 'ubuntu 24.10' 'ubuntu 24.04.1' 'pop 24.04' 'debian 12' ' ' ''; do
  fails "OS '$value'" "$(check_os "$value")"
done
passes 'Linux x86_64' "$(check_platform 'Linux x86_64')"
for value in 'Linux aarch64' 'Darwin arm64' 'Darwin x86_64' ''; do
  fails "platform '$value'" "$(check_platform "$value")"
done

# --- CPU, RAM and disk boundaries ---
passes '16 vCPU' "$(check_vcpu 16)"
fails '15 vCPU' "$(check_vcpu 15)"
fails 'unknown vCPU' "$(check_vcpu '')"
fails 'non-numeric vCPU' "$(check_vcpu 'sixteen')"

passes 'RAM: 128 GiB cloud host' "$(check_ram 130000000)"
passes 'RAM: exactly 122 GB' "$(check_ram 119140625)"
fails 'RAM: just below 122 GB' "$(check_ram 119140624)"
fails 'RAM: 64 GiB host' "$(check_ram 65000000)"
fails 'RAM: unknown' "$(check_ram '')"

passes 'disk: formatted 500 GB' "$(check_disk /data 478000000 440000000)"
passes 'disk: both boundaries' "$(check_disk /data 458984375 390625000)"
output=$(check_disk /data 458984374 390625000)
fails 'disk: total just below' "$output"
contains 'disk: free is judged separately from total' '[PASS]   Disk free' "$output"
output=$(check_disk /data 458984375 390624999)
fails 'disk: free just below' "$output"
contains 'disk: total is judged separately from free' '[PASS]   Disk size' "$output"
fails 'disk: unknown' "$(check_disk /data '' '')"

# --- Data path ---
fails 'path: missing directory' "$(check_storage "$work/missing")"
lacks 'path: missing directory never falls back to a parent' 'Disk size' "$(check_storage "$work/missing")"
fails 'path: regular file' "$(check_storage "$script")"
if [[ $EUID -ne 0 ]]; then
  mkdir "$work/readonly"
  chmod 555 "$work/readonly"
  contains 'path: not writable' 'not writable by this user' "$(check_storage "$work/readonly")"
fi

# --- Ports ---
passes 'port: free' "$(check_port $'22\n53' 3001 info)"
passes 'port: similar number is not a match' "$(check_port $'30011\n13001' 3001 info)"
passes 'port: no listeners' "$(check_port '' 3001 info)"
fails 'port: busy' "$(check_port $'22\n3001\n53' 3001 info)"

# --- Whole report with replaced probes ---
good_host() {
  probe_os() { printf 'ubuntu 24.04\n'; }
  probe_platform() { printf 'Linux x86_64\n'; }
  probe_vcpu() { printf '16\n'; }
  probe_ram_kib() { printf '130000000\n'; }
  probe_disk_kib() { printf '478000000 440000000\n'; }
  probe_listening_ports() { printf '22\n'; }
}
data="$work/data dir"
mkdir "$data"

output=$(good_host; main "$data"); status=$?
equals 'compatible host: exit' 0 "$status"
lacks 'compatible host: no failure' '[FAIL]' "$output"
contains 'compatible host: path with a space' "Data path: $data" "$output"
contains 'compatible host: SSD stays manual' '[MANUAL] SSD' "$output"
contains 'compatible host: reachability stays manual' '[MANUAL] Reachability' "$output"
contains 'compatible host: result still asks for manual checks' 'Complete the manual checks' "$output"
for port in 4001 4002 3001 8000; do
  contains "compatible host: port $port covered" "[PASS]   Port $port" "$output"
done

output=$(good_host; HOME="$data"; main); status=$?
equals 'default path: exit' 0 "$status"
contains 'default path: uses HOME' "Data path: $data" "$output"

# One bad or unknown probe is enough to fail the whole run.
for override in \
  'probe_os() { printf "ubuntu 22.04\n"; }' \
  'probe_platform() { printf "Linux aarch64\n"; }' \
  'probe_vcpu() { printf "8\n"; }' \
  'probe_ram_kib() { printf "65000000\n"; }' \
  'probe_disk_kib() { printf "478000000 100000000\n"; }' \
  'probe_listening_ports() { printf "8000\n"; }' \
  'probe_os() { return 1; }' \
  'probe_vcpu() { return 1; }' \
  'probe_ram_kib() { return 1; }' \
  'probe_disk_kib() { return 1; }' \
  'probe_listening_ports() { return 1; }'; do
  output=$(good_host; eval "$override"; main "$data"); status=$?
  equals "single fault, exit: $override" 1 "$status"
  contains "single fault, count: $override" 'NOT READY, 1 automatic' "$output"
done

# --- The real script, run as a child process ---
bash "$script" --help >/dev/null; equals 'help: exit' 0 $?
bash "$script" --force >/dev/null 2>&1; equals 'unknown option: exit' 2 $?
bash "$script" '' >/dev/null 2>&1; equals 'empty path: exit' 2 $?
bash "$script" "$data" "$data" >/dev/null 2>&1; equals 'two paths: exit' 2 $?
(unset HOME; bash "$script" >/dev/null 2>&1); equals 'no HOME: exit' 2 $?

# Disk use can move between runs, so compare only the stable hardware lines.
hardware() { grep -E '\] +(OS|Architecture|CPU|RAM):'; }
clean=$(bash "$script" "$data" | hardware)
equals 'real run: four hardware lines' 4 "$(printf '%s\n' "$clean" | grep -c .)"
equals 'real run: piped through stdin' "$clean" "$(bash -s -- "$data" <"$script" | hardware)"

# Values and tools from the caller's environment must not change the result.
# The fake values match no real host, so using one always shows up.
mkdir "$work/bin"
printf '#!/bin/sh\necho Fake machine\n' >"$work/bin/uname"
printf '#!/bin/sh\necho 4096\n' >"$work/bin/nproc"
chmod +x "$work/bin/uname" "$work/bin/nproc"
equals 'environment: PATH shims ignored' "$clean" "$(PATH="$work/bin:$PATH" bash "$script" "$data" | hardware)"
equals 'environment: exported functions ignored' "$clean" "$(
  uname() { echo Fake machine; }
  nproc() { echo 4096; }
  probe_os() { echo ubuntu 0; }
  probe_vcpu() { echo 4096; }
  export -f uname nproc probe_os probe_vcpu
  bash "$script" "$data" | hardware
)"
# nproc obeys the OpenMP variables, so main must drop them first.
output=$(
  good_host
  probe_vcpu() { printf '%s\n' "${OMP_NUM_THREADS-${OMP_THREAD_LIMIT-8}}"; }
  export OMP_NUM_THREADS=4096 OMP_THREAD_LIMIT=4096
  main "$data"
)
contains 'environment: OpenMP variables ignored' '[FAIL]   CPU: 8 vCPU' "$output"
# shellcheck disable=SC2016
output=$(env MIN_VCPU=0 MIN_RAM_GB=0 MIN_DISK_GB=0 MIN_DISK_FREE_GB=0 REQUIRED_OS_ID=debian REQUIRED_OS_VERSION=12 \
  bash -c 'source "$1"; check_vcpu 1; check_ram 1; check_disk /data 1 1; check_os "debian 12"' _ "$script")
equals 'environment: thresholds cannot be lowered' 5 "$(printf '%s\n' "$output" | grep -c '^\[FAIL\]')"
equals 'real run: data path left untouched' '' "$(ls -A "$data")"

# --- Source guard: no network, privileged, mutating or file-writing commands ---
forbidden='(^|[|;&(])[[:space:]]*(command[[:space:]]+)?(sudo|curl|wget|nc|ncat|ssh|ping|dig|apt|apt-get|snap|systemctl|sysctl|ufw|iptables|mount|mkdir|rm|mv|cp|ln|dd|tee|touch|chmod|chown|eval|source)([[:space:]]|$)'
equals 'source: no forbidden command' '' "$(grep -nE "$forbidden" "$script")"
equals 'source: no socket device' '' "$(grep -nE '/dev/(tcp|udp)' "$script")"
equals 'source: no file redirection' '' "$(sed -e 's/2>\/dev\/null//g' -e 's/>&2//g' "$script" | grep -n '>')"

if [[ "$failed" -gt 0 ]]; then
  printf '%d of %d assertions failed\n' "$failed" "$tests" >&2
  exit 1
fi
printf 'preflight tests passed: %d assertions\n' "$tests"
