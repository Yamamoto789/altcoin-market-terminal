# Single-VPS Deployment

The production target is one Linux VPS running the public-data backend and a
persistent SQLite volume. It requires no exchange credentials, order permissions,
Kubernetes, or cloud-provider service. Put TLS and access policy in a conventional
reverse proxy if the API is exposed beyond localhost.

## Local development remains unchanged

```bash
npm ci
npm run dev
```

## Rust snapshot engine

With Node.js 26 alone the checkout runs the TypeScript implementation. To
build the native worker and portable Wasm module, install rustup, a C compiler
and Node.js 26 headers on macOS or Linux. The build looks under the installed
Node prefix in `include/node`. Set `NODE_INCLUDE_DIR` if the directory containing
`node_api.h` is elsewhere.

```bash
npm ci
rustup toolchain install 1.92.0 --profile minimal --target wasm32-unknown-unknown
RUSTUP_TOOLCHAIN=1.92.0 npm run verify:core
AMT_COMPUTE_ENGINE=native npm run verify
npm run build:demo
```

Use `npm run build:rust` to rebuild all three artifacts without the tests.
`npm run build:core` builds the server and browser Wasm modules.
`npm run build:native`
links the same Rust kernels into a Node-API addon for the current OS and CPU.
The complete verification command builds all three and runs the Rust and
parity tests. The Rust crate has no third-party dependencies. Docker builds both
artifacts from source and leaves the compiler out of the runtime stage.

The server reads `AMT_COMPUTE_ENGINE` at startup.

- `auto` (default) prefers native snapshots, then Wasm, then TypeScript as
  artifacts are available. A broken local build raises an error.
- `native` requires the Node-API addon for snapshots and research and the Wasm
  module for venue processing. Build both before starting the API.
- `wasm` requires the portable module. Historical feature extraction stays serial.
- `ts` bypasses compiled artifacts, including venue acceleration.

The build outputs `server/compute/market_core.node`,
`server/compute/market_browser.wasm` and
`server/compute/market_core.wasm` are local and ignored by Git. Rebuild after
changing Rust code or switching branches. Remove stale local artifacts when
returning to a source-only checkout. Restart the API after changing engines.
Check `compute.ready` in the startup log. In `GET /api/system/operations`,
`snapshot.operations.compute` reports the worker engine and latest reuse counters.
`collection.computeEngine` and `opportunities.operations.computeEngine` report
the venue and scanner engines. `collection.ingestion` includes queue pressure,
drains and the number of frames passed back to the TypeScript decoder.
The Operations page displays these counters in the first row of panels. Its
stream totals cover current connections and reset when streams are replaced.
To test all three locales offline, run `npm run build` followed by
`node scripts/smoke-operations.mjs` on a machine with Chrome installed.

The overview embeds the snapshot kernels from `market_browser.wasm`.
The lazy-loaded order book route embeds `market_core.wasm` for venue processing. The demo falls back to
TypeScript if WebAssembly is disabled or the module was absent at build time.
Inspect `document.documentElement.dataset.computeEngine` on the demo to check.
Rebuild the demo after rebuilding the portable module. See
[Performance](PERFORMANCE.md) for the offline profiles.

## Direct production process

Install Node.js 26, create a dedicated unprivileged user and writable data
directory, then run from a pinned checkout:

```bash
npm ci
npm run verify
NODE_ENV=production \
API_HOST=127.0.0.1 \
API_PORT=8787 \
DATABASE_PATH=/var/lib/alt-monitor/deleveraging-monitor.sqlite \
npm start
```

Use systemd or another process supervisor to restart failures and send `SIGTERM`
during deploys. Allow at least 90 seconds for the first public-data snapshot.
`SIGTERM` and `SIGINT` trigger ordered graceful shutdown. Check readiness at
`GET /api/health` and diagnose service/request state at
`GET /api/system/operations`.

Do not run two backend processes against the same SQLite path. Back up the database
after stopping the service, or use a SQLite-aware online backup tool that includes
WAL state. Test restore procedures on a separate path.

## Docker

Build and run on a Docker-capable host:

```bash
docker build -t altcoin-market-terminal:local .
docker volume create alt-monitor-data
docker run -d \
  --name alt-monitor-backend \
  --restart unless-stopped \
  -p 127.0.0.1:8787:8787 \
  -v alt-monitor-data:/app/data \
  altcoin-market-terminal:local
```

The image installs the lockfile with `npm ci --omit=dev`, runs as the built-in
non-root `node` user, persists SQLite under `/app/data`, and includes a readiness
healthcheck. The narrow `.dockerignore` excludes local databases, caches, research
outputs, Git history, frontend sources, and design artifacts from the build context.
The container intentionally runs the backend only; serve the `npm run build`
frontend output through a reverse proxy/static host and route `/api` to port 8787.

To apply a new image, stop and replace the container while retaining the named
volume. Docker sends `SIGTERM`; allow 90 seconds (`docker stop -t 90`) for Fastify, streams,
timers, and SQLite to close. Never bake `.env` into an image. Supply non-secret
configuration with `--env-file` or individual `-e` flags; any future credentials
must be server-side runtime variables only.

## Network and capacity

- Bind to `127.0.0.1` when a reverse proxy is on the same VPS; otherwise restrict
  port 8787 with the host firewall.
- Outbound HTTPS/WSS access is needed for public Binance, OKX, Bybit, and
  Hyperliquid data. Venue failures degrade independently.
- See `.env.example` for bounded requests and retention, `docs/NETWORK.md` for
  retry/circuit semantics, `docs/PERFORMANCE.md` for storage sizing, and
  `docs/OBSERVABILITY.md` for operational fields.
- The Docker definition can be verified structurally with
  `npm run test:deployment`; perform the actual `docker build` on a host with a
  Docker daemon. `npm run smoke:production` is the explicit public-network process
  startup and graceful-shutdown smoke command.

## CI and release

GitHub Actions runs on pull requests into `main`, pushes to `main`, version
tags and manual checks. A clean Node.js 26 install runs `npm run verify`.
The runner then builds the Dockerfile and starts the API with no external
network. It checks non-root execution, HTTP availability, SQLite and graceful
shutdown. Exchange readiness and the [public-feed soak](SOAK.md) are separate
checks. The container test can also run locally.

```bash
docker build -t altcoin-market-terminal:test .
bash scripts/smoke-container.sh altcoin-market-terminal:test
```

For a release, update the package version, lockfile and changelog, then land the
reviewed commit on `main`. After its CI passes, push an annotated `vX.Y.Z` tag
on that commit. Only a matching tag on main's history can run the publishing
job. A manual workflow run only verifies the build. The publishing job receives
the tested artifacts and uses the repository token with contents write access.
No personal token, exchange key or deployment host is required.

Download all three files from the same GitHub Release and check them before use.
For example, on a Linux amd64 host with a new, empty web directory:

```bash
sha256sum --check SHA256SUMS
docker load -i api-linux-amd64.tar.gz
mkdir web
tar -xzf web.tar.gz -C web
```

The image is tagged `altcoin-market-terminal:vX.Y.Z`. Use it with the volume and
loopback binding described above. Serve the extracted files with an SPA fallback
to `index.html` and proxy `/api`. Publication does not alter a running server.
Back up the closed SQLite database before an upgrade. For rollback, restore
the previous image, frontend and compatible database backup together.

## Standalone demo

[GitHub Pages](https://yamamoto789.github.io/altcoin-market-terminal/) hosts
only the files from `demo-dist/`. Enable GitHub Actions as the Pages source.
Use `?lang=en`, `?lang=zh-TW` or `?lang=zh-CN` before the route (for example,
`?lang=zh-CN#/overview`). Without that parameter the terminal uses the saved
language, defaulting to English.
Verified pushes to main deploy this directory. Release tags package the separate
API-backed frontend in `dist/`. The Pages build excludes the mock repository.

The browser reads exchangeInfo, 24-hour tickers, time and 15-minute klines
from `https://fapi.binance.com/fapi/v1/`. It subscribes to the Binance
[all-market ticker stream](https://developers.binance.com/docs/derivatives/usds-margined-futures/websocket-market-streams/All-Market-Tickers-Streams).
When streaming fails it reconnects with backoff and polls tickers every 15 seconds.
Access depends on the visitor's network, jurisdiction and IP rate limits.
A full reload selects up to 48 liquid altcoins and two benchmarks. Subsequent
bar updates fetch only missing closed bars under normal conditions. Event history
is bounded by the current 499-bar sample. The [order books](STREAMING.md#browser-recording) use direct public feeds and
local IndexedDB. No application server, API keys or remote database are needed.
Below 1200 CSS pixels, the demo moves navigation to the bottom, stacks panels
and confines horizontal scrolling to individual wide tables.

After `npm ci`, install Google Chrome if needed. CI intercepts the exchange
requests with test responses outside the application. The optional live checks
require public Binance access and the screenshot command requires Chinese fonts.

```bash
npm run build:demo
node scripts/smoke-demo.mjs
node scripts/smoke-mobile.mjs
node scripts/smoke-demo-books.mjs
node scripts/smoke-demo-books.mjs --ts
node scripts/smoke-demo-books.mjs --live
node scripts/smoke-demo-books.mjs --published
node scripts/smoke-demo.mjs --live
node scripts/smoke-demo.mjs --screenshots
node scripts/smoke-demo.mjs --published
```
