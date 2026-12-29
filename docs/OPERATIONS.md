# Altcoin Market Terminal operations manual (v1.0.2)

English · [繁體中文](OPERATIONS_ZH.md) · [简体中文](OPERATIONS_ZH_CN.md)

This manual covers single-host installation, the upgrade from v0.5.0, v1.0.0 or v1.0.1, offline SQLite
backup and restore, rollback, and troubleshooting. See
[DEPLOYMENT.md](DEPLOYMENT.md) for deployment background and the release process,
and [.env.example](../.env.example) for all settings.

Keep existing database names, volumes and paths. Only the image name changes to `altcoin-market-terminal`. For an existing source checkout with the upstream repository as `origin`, run `git remote set-url origin https://github.com/Yamamoto789/altcoin-market-terminal.git`.

## 1. Before you start

- **Read-only market data.** The system reads public market data from Binance, OKX,
  Bybit and Hyperliquid. It places no orders and reads no accounts. It needs no
  exchange keys, so do not supply any.
- **There is no login.** Anyone who can reach the API can read everything and change
  the watchlist and alert rules. Keep the API bound to localhost. To expose the
  service, enforce TLS and authentication at the reverse proxy for the **whole
  site**, both the pages and `/api`.
- **One backend per database.** Never let two processes or containers share a SQLite
  file.
- The API image contains **only the backend**. The web pages ship separately in
  `web.tar.gz`.

| Item | Requirement |
|---|---|
| Release image | Linux amd64 with Docker. The image includes Node.js 26 |
| Running from source, including macOS | Node.js 26. Check with `node --version` |
| Memory | Allow at least 2 GB. A synthetic long event peaked near 1.5 GB |
| Outbound network | HTTPS and WSS to the public exchange endpoints |

The commands use the names from `docs/DEPLOYMENT.md`: container
`alt-monitor-backend` and volume `alt-monitor-data`. Replace them if yours differ.

## 2. Install

### Linux amd64: API

Download `api-linux-amd64.tar.gz`, `web.tar.gz` and `SHA256SUMS` from the
[same release](https://github.com/Yamamoto789/altcoin-market-terminal/releases/tag/v1.0.2)
into one directory. Continue only if both archives report `OK`.

```bash
sha256sum --check SHA256SUMS
docker load -i api-linux-amd64.tar.gz
docker volume create alt-monitor-data
docker run -d \
  --name alt-monitor-backend \
  --restart unless-stopped \
  -p 127.0.0.1:8787:8787 \
  -v alt-monitor-data:/app/data \
  altcoin-market-terminal:v1.0.2
```

Keep the `127.0.0.1:` prefix. Ports that Docker publishes on all interfaces can
bypass host firewall rules such as ufw. Pass custom settings with `-e` or
`--env-file`, but do not override `API_HOST` or `DATABASE_PATH` in the container.

### Linux: web pages and reverse proxy

```bash
sudo mkdir -p /var/www/alt-monitor/v1.0.2
sudo tar -xzf web.tar.gz -C /var/www/alt-monitor/v1.0.2
sudo ln -sfn /var/www/alt-monitor/v1.0.2 /var/www/alt-monitor/current
```

Example nginx configuration, listening on localhost only:

```nginx
server {
    listen 127.0.0.1:8080;
    root /var/www/alt-monitor/current;

    location /api/ {
        proxy_pass http://127.0.0.1:8787;
    }
    location /assets/ {
        try_files $uri =404;
    }
    location = /index.html {
        add_header Cache-Control "no-cache";
    }
    location / {
        try_files $uri /index.html;
    }
}
```

Reload nginx after `sudo nginx -t` passes. The simplest remote access is an SSH
tunnel such as `ssh -L 8080:127.0.0.1:8080 user@host`, then open
`http://localhost:8080`.

- Do not end `proxy_pass` with `/`. That strips the `/api` prefix.
- The released pages always call `/api` on the same origin and must be served from
  the domain root. Subpaths are not supported.
- If the proxy runs in a container, its `127.0.0.1` is not the host. Put both
  containers on one Docker network and proxy to `http://alt-monitor-backend:8787`.

### macOS: run from source

The release image is amd64, so Apple Silicon can only run it under emulation. Running
from source is recommended on a Mac.

```bash
git clone --branch v1.0.2 https://github.com/Yamamoto789/altcoin-market-terminal.git
cd altcoin-market-terminal
npm ci
npm run build
npm start
```

In a second terminal, run `npm run preview` in the same directory and open
`http://localhost:4173`. `preview` is for local use only and already handles SPA
routes and the `/api` proxy. For development, use `npm run dev` and open
`http://localhost:5173`.

- The database defaults to `.data/deleveraging-monitor.sqlite` in the project.
- Collection stops while the Mac sleeps. Use `caffeinate -i npm start` to keep it
  awake.
- `VITE_*` values are baked into the pages at build time. Run `npm run build` again
  after changing them.

## 3. Check status

```bash
curl -fsS http://127.0.0.1:8787/api/version
curl -fsS http://127.0.0.1:8787/api/health
docker logs --tail 50 alt-monitor-backend
```

`/api/version` returns `softwareVersion`, `apiVersion`, `modelVersion` and
`schemaVersion`. A `null` `schemaVersion` means the database is not open. v0.5.0 does
not have this endpoint and returns 404.

`/api/health` returns HTTP 200 whenever the process is alive, so **read the body**.
External monitoring should check both `ready` and `storage.enabled`.

| State | Meaning | Action |
|---|---|---|
| `ready: false`, `lastError: null` | Initializing, no first market snapshot yet | Allow at least 90 seconds on first start |
| `ready: false`, `lastError` set | Offline, exchange failure or insufficient coverage | The backend retries at least every 60 seconds. Check the network first |
| `ready: true`, `modelReady: false` | Market data is fine, but no recovery snapshot is available | Usually means no active event, which is normal |
| `storage.enabled: false` | The database is not open and **changes are not saved** | Stop immediately and see section 7 |

Market endpoints return 503 `MODEL_NOT_READY` until the first snapshot completes. If
the database is healthy, the event archive, watchlist and alerts remain readable
offline.

When offline, Docker reports `unhealthy` after a few minutes. This is expected, and
the process keeps retrying. The v1.0 image also checks `storage.enabled`. With older
images, check this field separately even if Docker reports `healthy`.

The status at the top right of the web page means:

- **CONNECTING**: still waiting for the first data.
- **DEGRADED**: the API responds, but the backend reports an error or low market
  coverage. This is common after an offline start.
- **STALE**: market data stopped updating, or the API connection was just lost.
- **DISCONNECTED**: the browser cannot reach the API. Check the proxy and backend.
- **DEMO**: the pages were built in demo mode and show no real market data.

**Disk space and rollback.** Operations shows available space and the change in database plus WAL size since the previous check. Below `STORAGE_MIN_FREE_BYTES` (default 2 GiB), the service logs `storage.low_space`. Back up before upgrading. New large snapshots use Zstandard compression. To roll back, restore the pre-upgrade backup with its matching binary. Historical events are retained.

## 4. Offline backup

Stop the backend first. The database uses WAL, so **copying only the main file can
lose data**. Include the `-wal` and `-shm` files whenever they exist.

### Docker

Find the volume mounted at `/app/data`. If it is not `alt-monitor-data`, use the
actual name in every command below.

```bash
docker inspect --format '{{range .Mounts}}{{.Name}} -> {{.Destination}}{{println}}{{end}}' alt-monitor-backend
```

Stop and back up. Run the following blocks in the same terminal:

```bash
docker stop -t 90 alt-monitor-backend
docker inspect --format '{{.State.ExitCode}}' alt-monitor-backend
IMAGE=$(docker inspect --format '{{.Image}}' alt-monitor-backend)
BACKUP="$HOME/alt-monitor-backups/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP"
chmod 700 "$BACKUP"
docker run --rm --network none --user 0 \
  -v alt-monitor-data:/data:ro --entrypoint tar \
  "$IMAGE" -C /data -czf - . > "$BACKUP/data.tar.gz"
tar -tzf "$BACKUP/data.tar.gz"
echo "$BACKUP"
```

The exit code should be `0`, and the listing must include
`deleveraging-monitor.sqlite`. Exit code `137` means the process was killed and the
WAL may still hold data. This whole-directory backup is still valid in that case.
Note the backup path printed at the end.

**Verify the backup by restoring it to a new scratch volume:**

```bash
docker volume create alt-monitor-data-check
docker run --rm -i --network none --user 0 \
  -v alt-monitor-data-check:/data --entrypoint tar \
  "$IMAGE" -C /data -xzpf - < "$BACKUP/data.tar.gz"
docker run --rm --network none \
  -v alt-monitor-data-check:/app/data --entrypoint node \
  "$IMAGE" --input-type=module -e '
  import { DatabaseSync } from "node:sqlite"
  const db = new DatabaseSync("/app/data/deleveraging-monitor.sqlite")
  console.log(db.prepare("PRAGMA quick_check").get())
  console.log(db.prepare("SELECT max(version) AS schemaVersion FROM schema_migrations").get())
  db.close()
'
docker volume rm alt-monitor-data-check
```

Expect `quick_check: 'ok'`. The `schemaVersion` for v0.5.0 is `5`. For a routine
backup, finish with `docker start alt-monitor-backend` to resume service.

### macOS or a direct process

Press Ctrl+C in the foreground process or stop the systemd service. Then run this in
the project directory:

```bash
lsof .data/deleveraging-monitor.sqlite
BACKUP="$HOME/alt-monitor-backups/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP"
cp -p .data/deleveraging-monitor.sqlite* "$BACKUP"/
CHECK=$(mktemp -d)
cp -p "$BACKUP"/deleveraging-monitor.sqlite* "$CHECK"/
sqlite3 "$CHECK/deleveraging-monitor.sqlite" 'PRAGMA quick_check; SELECT max(version) FROM schema_migrations;'
rm -r "$CHECK"
echo "$BACKUP"
```

Copy only when `lsof` prints nothing. The check should print `ok` and `5`. If you set
`DATABASE_PATH`, use that path instead. Note the backup path printed at the end.

## 5. Upgrade from v0.5.0, v1.0.0 or v1.0.1

Database migrations run automatically the first time the new version starts. Candles
missed during the downtime can be backfilled, but live liquidations cannot. Read
[CHANGELOG.md](../CHANGELOG.md) for the changes between versions first.

### Docker

1. Download the three files, verify them and run `docker load` in advance to keep the
   downtime short.
2. Record the old container's `-e`, `--env-file`, port and volume settings, and tag
   the old image for rollback. Run this tag command only once, before the upgrade.

   ```bash
   docker tag "$(docker inspect --format '{{.Image}}' alt-monitor-backend)" altcoin-market-terminal:rollback
   ```

3. Complete the backup **and its verification** in section 4.
4. Remove the old container without `-v`, then start the new version with the same
   volume and your existing settings.

   ```bash
   docker rm alt-monitor-backend
   docker run -d \
     --name alt-monitor-backend \
     --restart unless-stopped \
     -p 127.0.0.1:8787:8787 \
     -v alt-monitor-data:/app/data \
     altcoin-market-terminal:v1.0.2
   ```

5. Confirm that the log contains `storage.ready` and not `storage.disabled`.

   ```bash
   docker logs alt-monitor-backend 2>&1 | grep storage
   curl -fsS http://127.0.0.1:8787/api/version
   curl -fsS http://127.0.0.1:8787/api/health | grep -o '"storage":{"enabled":[^}]*}'
   ```

   `softwareVersion` should be `1.0.2`, `schemaVersion` must not be `null`, and
   `storage` should contain `"enabled":true`.
6. Extract the new web pages into a new directory as in section 2, switch the
   `current` link and refresh the browser.
7. Check the watchlist, alert rules and event archive. Keep the backup, the
   `rollback` image and the old web directory until you are satisfied.

### macOS or a direct process

Stop the service and complete the backup. Confirm that `git status` shows no unsaved
changes, then run:

```bash
git fetch --tags
git checkout v1.0.2
npm ci
npm run build
npm start
```

Your `.env` and `.data` are kept. Under systemd, restart the service instead of
running `npm start`, and set `TimeoutStopSec` to at least 90 seconds.

## 6. Rollback and restore

**Roll back the image, web pages and database backup together.** v0.5.0 does not
reject a database from a newer version, so the absence of an error does not prove
compatibility. Do not let the old version open the upgraded database.

Watchlist entries, alerts and events added after the upgrade are not in the backup.
Keep the upgraded volume and do not overwrite it.

### Docker

Restore the backup to a volume that has **never been used**, then start the old image.
Replace the first line with the path you noted in section 4:

```bash
BACKUP="$HOME/alt-monitor-backups/YYYYMMDD-HHMMSS"
docker stop -t 90 alt-monitor-backend
docker rm alt-monitor-backend
docker volume create alt-monitor-data-rollback
docker run --rm -i --network none --user 0 \
  -v alt-monitor-data-rollback:/data --entrypoint tar \
  altcoin-market-terminal:rollback -C /data -xzpf - < "$BACKUP/data.tar.gz"
docker run -d \
  --name alt-monitor-backend \
  --restart unless-stopped \
  -p 127.0.0.1:8787:8787 \
  -v alt-monitor-data-rollback:/app/data \
  altcoin-market-terminal:rollback
```

Add back your original settings, point the web `current` link to the old directory,
then check `storage.enabled` and the watchlist as in section 3.

To restore data without changing versions, follow the same steps but use
`altcoin-market-terminal:v1.0.2` as the final image. An older backup is migrated on startup.

### macOS or a direct process

Stop the service first and replace the first line with your backup path. **Move all
current files aside** so that an old `-wal` file is never combined with the restored
main file. This example rolls back to v1.0.0. Use the tag matching your backup.

```bash
BACKUP="$HOME/alt-monitor-backups/YYYYMMDD-HHMMSS"
ASIDE=".data/replaced-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$ASIDE"
mv .data/deleveraging-monitor.sqlite* "$ASIDE"/
cp -p "$BACKUP"/deleveraging-monitor.sqlite* .data/
git checkout v1.0.0
npm ci
npm run build
npm start
```

To restore data only, skip `git checkout`, `npm ci` and `npm run build`.

## 7. Troubleshooting

Start with `docker logs --tail 80 alt-monitor-backend`, `/api/health` and
`/api/system/operations`.

| Symptom | Likely cause and action |
|---|---|
| The log contains `storage.disabled` | The directory is not writable, the disk is full, the file is damaged or a migration failed. Stop, keep the original files, then act on the error message or restore a backup. The container runs as UID 1000, which must be able to write to a bind-mounted directory |
| `Unsupported storage migration sequence` | The database comes from a newer version, which v1.0 refuses to open. Use the newer software or restore a compatible backup. Do not edit `schema_migrations` |
| Watchlist or events are missing after an upgrade | The wrong volume is mounted or `DATABASE_PATH` changed. If the file does not exist, the backend **creates a new empty database**. Stop, then compare the mount with `path` in the log |
| The container runs but the host cannot reach 8787 | `--env-file` supplied `API_HOST=127.0.0.1`. Remove that line or add `-e API_HOST=0.0.0.0`, and keep `-p 127.0.0.1:8787:8787` |
| The process exits at once with `EADDRINUSE` | Port 8787 is in use. Rule out a second backend before changing the port |
| The home page works, but refreshing another page gives 404 | The proxy lacks an SPA fallback. It should return `/index.html` |
| The API returns HTML, 404 or 502 | `/api` is not proxied, its prefix is stripped or the backend is down. Compare `/api/version` directly on 8787 and through the proxy |
| Blank page or module load failure after an upgrade | The browser still uses the old page. Force a refresh and make sure `index.html` is not cached long term |
| `exec format error` or a platform mismatch | The host is not amd64. Run from source or use `docker build` on that host |
| `node:sqlite` is missing or `.ts` files will not run | Wrong Node.js version. Switch to 26 and run `npm ci` again |
| HTTP 418 or 429 | Rate limited. Wait for automatic recovery. Do not restart repeatedly or raise concurrency |
| HTTP 403 or 451 | The exchange refuses this IP or region. Confirm that the host's network may lawfully access the service |
| Only one exchange is degraded | Exchanges are isolated and the rest keeps working. Check the Venue Health page |
| Net edge reports an unknown fee | Expected. Set `VENUE_TAKER_FEE_BPS_*` to your own rates. No key is needed |

**If the host can only reach the internet through an HTTP proxy**, set the following
as real process environment variables. They have no effect in the project's `.env`
because Node.js reads them at startup.

```bash
NODE_USE_ENV_PROXY=1
HTTPS_PROXY=http://proxy.example:3128
NO_PROXY=127.0.0.1,localhost
```

With Docker, pass them with `-e`, and do not use the container's own `127.0.0.1` as
the proxy address. Without `NO_PROXY`, the container health check can also go through
the proxy. This setup is not covered by the project's release tests. Check
`/api/venues/status` to see whether WebSocket feeds work.

When reporting a problem, include `/api/version`, `/api/health` and the relevant log
lines. Remove private details such as host paths and proxy credentials first.
