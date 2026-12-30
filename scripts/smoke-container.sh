#!/usr/bin/env bash
set -euo pipefail

# Use a disposable anonymous data volume. Never expose a port or contact venues.
image=${1:?Pass the locally built image name}
container=$(docker run --detach --network none "$image")
cleanup() {
  if [ "$?" -ne 0 ]; then docker logs --tail 80 "$container" >&2 || true; fi
  docker rm --force --volumes "$container" >/dev/null
}
trap cleanup EXIT

docker exec "$container" node --input-type=module -e '
  import { readFileSync } from "node:fs"
  import { setTimeout as delay } from "node:timers/promises"
  if (process.getuid() === 0) throw new Error("API image must run as a non-root user")
  const deadline = Date.now() + 30000
  for (;;) {
    const response = await fetch("http://127.0.0.1:8787/api/health", {
      signal: AbortSignal.timeout(2000)
    }).catch(() => null)
    if (response?.ok) {
      const body = await response.json()
      if (!body.storage?.enabled) throw new Error("SQLite unavailable")
      const version = await (await fetch("http://127.0.0.1:8787/api/version", { signal: AbortSignal.timeout(2000) })).json()
      if (version.softwareVersion !== JSON.parse(readFileSync("package.json", "utf8")).version ||
          version.apiVersion !== 1 || !version.modelVersion || !(version.schemaVersion > 0)) {
        throw new Error("Unexpected version metadata")
      }
      const status = await (await fetch("http://127.0.0.1:8787/api/system/operations", { signal: AbortSignal.timeout(2000) })).json()
      if (status.snapshot?.operations?.compute?.engine !== "native" ||
          status.collection?.computeEngine !== "rust-wasm" ||
          status.opportunities?.operations?.computeEngine !== "rust-wasm") {
        throw new Error("Expected native snapshot and Wasm venue engines")
      }
      break
    }
    if (Date.now() >= deadline) throw new Error("API startup timed out")
    await delay(250)
  }
'
docker stop --time 30 "$container" >/dev/null
test "$(docker inspect --format '{{.State.ExitCode}}' "$container")" = 0
docker logs "$container" 2>&1 | grep -F 'server.shutdown.completed' >/dev/null
