# Altcoin Market Terminal 运维手册（v1.0.2）

[English](OPERATIONS.md) · [繁體中文](OPERATIONS_ZH.md) · 简体中文

适用于单机安装、从 v0.5.0、v1.0.0 或 v1.0.1 升级、SQLite 停机备份与恢复、回滚及故障排查。
部署背景与发版流程见 [DEPLOYMENT.md](DEPLOYMENT.md)，全部设置见
[.env.example](../.env.example)。

旧版用户请保留原有的数据库文件名、数据卷及路径。镜像已更名为 `altcoin-market-terminal`，容器名称可沿用。若从源码安装，请先确认 `origin` 指向官方仓库，再以 `git remote set-url origin https://github.com/Yamamoto789/altcoin-market-terminal.git` 更新网址。

## 1. 使用前须知

- **只读行情。** 系统只读取 Binance、OKX、Bybit、Hyperliquid 的公开行情，
  不会下单，也不读取账户。不需要任何交易所密钥，请勿提供。
- **没有登录机制。** 能连到 API 的人都能读取全部数据，并修改自选列表与提醒
  规则。API 只绑定本地。若要对外开放，必须在反向代理上对**整个网站**
  （页面和 `/api`）启用 TLS 与身份验证。
- **一个数据库只能有一个后端。** 不要让两个进程或容器共用同一个 SQLite 文件。
- API 镜像**只含后端**。网页由 `web.tar.gz` 另行提供。

| 项目 | 需求 |
|---|---|
| 发布镜像 | Linux amd64 与 Docker。镜像已内含 Node.js 26 |
| 从源代码运行（含 macOS） | Node.js 26，用 `node --version` 确认 |
| 内存 | 建议预留 2 GB 以上。长事件的合成测试曾达约 1.5 GB |
| 对外连接 | 交易所公开端点的 HTTPS 与 WSS |

以下沿用 `docs/DEPLOYMENT.md` 的名称，容器为 `alt-monitor-backend`，
volume 为 `alt-monitor-data`。若你的名称不同，请自行替换。

## 2. 安装

### Linux amd64：API

从[同一个 Release](https://github.com/Yamamoto789/altcoin-market-terminal/releases/tag/v1.0.2)
下载 `api-linux-amd64.tar.gz`、`web.tar.gz` 和 `SHA256SUMS` 到同一目录。
两个压缩包都显示 `OK` 才继续。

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

请保留 `127.0.0.1:`。Docker 直接公开的端口可能绕过 ufw 等主机防火墙规则。
需要自定义设置时加上 `-e` 或 `--env-file`，但不要在容器中覆盖 `API_HOST` 和
`DATABASE_PATH`。

### Linux：网页与反向代理

```bash
sudo mkdir -p /var/www/alt-monitor/v1.0.2
sudo tar -xzf web.tar.gz -C /var/www/alt-monitor/v1.0.2
sudo ln -sfn /var/www/alt-monitor/v1.0.2 /var/www/alt-monitor/current
```

nginx 配置示例，只在本地监听：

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

运行 `sudo nginx -t` 通过后再重新加载。远程使用时，最简单的方式是 SSH 隧道，
例如 `ssh -L 8080:127.0.0.1:8080 用户名@主机`，再打开 `http://localhost:8080`。

- `proxy_pass` 结尾不要加 `/`，否则 `/api` 前缀会被移除。
- 发布的网页固定使用同源 `/api`，且必须放在域名根路径，不支持子路径。
- 代理若在容器内，它的 `127.0.0.1` 不是主机。请让两个容器加入同一个 Docker
  network，并代理到 `http://alt-monitor-backend:8787`。

### macOS：从源代码运行

发布镜像是 amd64，在 Apple Silicon 上只能模拟运行。建议在 Mac 上使用源代码。

```bash
git clone --branch v1.0.2 https://github.com/Yamamoto789/altcoin-market-terminal.git
cd altcoin-market-terminal
npm ci
npm run build
npm start
```

再开一个终端，在同一目录运行 `npm run preview`，然后打开
`http://localhost:4173`。`preview` 只供本地使用，已包含 SPA 路由与 `/api` 代理。
开发时改用 `npm run dev`，网址为 `http://localhost:5173`。

- 数据库默认为项目内的 `.data/deleveraging-monitor.sqlite`。
- Mac 睡眠时会停止收集。需要持续运行可改用 `caffeinate -i npm start`。
- `VITE_*` 在构建时写入网页，修改后必须重新 `npm run build`。

## 3. 确认状态

```bash
curl -fsS http://127.0.0.1:8787/api/version
curl -fsS http://127.0.0.1:8787/api/health
docker logs --tail 50 alt-monitor-backend
```

`/api/version` 返回 `softwareVersion`、`apiVersion`、`modelVersion` 和
`schemaVersion`。`schemaVersion` 为 `null` 代表数据库未打开。v0.5.0 没有这个端点，
会返回 404。

`/api/health` 只要进程存活就返回 HTTP 200，**必须看内容**。外部监控应同时检查
`ready` 和 `storage.enabled`。

| 状态 | 意义 | 处理 |
|---|---|---|
| `ready: false`，`lastError: null` | 初始化中，尚无第一份行情 | 首次启动至少等 90 秒 |
| `ready: false`，`lastError` 有内容 | 离线、交易所失败或覆盖率不足 | 后端最慢每 60 秒重试，先查网络 |
| `ready: true`，`modelReady: false` | 行情正常，目前没有可用的复苏快照 | 通常是没有活动事件，属正常 |
| `storage.enabled: false` | 数据库未打开，**变更不会保存** | 立即停机，见第 7 节 |

第一份行情完成前，行情端点返回 503 `MODEL_NOT_READY`。数据库正常时，离线仍可
读取事件存档、自选列表和提醒。

离线时 Docker 会在几分钟后显示 `unhealthy`，这是预期结果，进程仍会继续重试。
v1.0 镜像也会检查 `storage.enabled`。使用旧版镜像时，即使 Docker 显示
`healthy`，仍须另外确认此字段。

网页右上角的状态：

- **连接中**：仍在等待第一份数据。
- **数据降级**：API 可用，但后端返回错误或行情覆盖不足。离线启动时常见。
- **数据过期**：行情停止更新，或刚与 API 失去连接。
- **已中断**：浏览器连不到 API，先查代理和后端进程。
- **示范数据**：网页以示范模式构建，并非真实行情。

**磁盘空间与回滚**　「系统运行」会显示可用空间，以及数据库与 WAL 的总大小较上次检查的变化。可用空间低于 `STORAGE_MIN_FREE_BYTES`（默认 2 GiB）时，服务会记录 `storage.low_space`。升级前请先备份。新版会用 Zstandard 压缩新增的大型快照，保留历史事件。回滚时请同时恢复升级前的备份和对应版本的程序。

## 4. 停机备份

必须先停止后端。数据库使用 WAL，**只拷贝主文件可能遗失数据**，要连同存在的
`-wal` 和 `-shm` 一起备份。

### Docker

先确认挂载到 `/app/data` 的 volume 名称。若不是 `alt-monitor-data`，以下命令都要
改用实际名称。

```bash
docker inspect --format '{{range .Mounts}}{{.Name}} -> {{.Destination}}{{println}}{{end}}' alt-monitor-backend
```

停止并备份。以下区块请在同一个终端运行：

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

结束码应为 `0`，列表必须包含 `deleveraging-monitor.sqlite`。若结束码为 `137`，
代表进程被强制终止，WAL 可能仍有数据，上述整个目录的备份仍然适用。请记下最后
显示的备份路径。

**还原到全新的测试 volume 来验证备份：**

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

应看到 `quick_check: 'ok'`。v0.5.0 的 `schemaVersion` 为 `5`。只做例行备份时，最后
运行 `docker start alt-monitor-backend` 恢复服务。

### macOS 或直接运行

在前景进程按 Ctrl+C，或通过 systemd 停止服务，然后在项目目录运行：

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

`lsof` 必须没有输出才可拷贝。检查结果应为 `ok` 和 `5`。若设置过
`DATABASE_PATH`，请改用该路径。请记下最后显示的备份路径。

## 5. 从 v0.5.0、v1.0.0 或 v1.0.1 升级

数据库迁移会在新版首次启动时自动运行。停机期间的 K 线可以补回，实时强平数据无法
补回。跨版本变更请先看 [CHANGELOG.md](../CHANGELOG.md)。

### Docker

1. 先下载三个文件、完成校验并运行 `docker load`，缩短停机时间。
2. 记下原容器的 `-e`、`--env-file`、端口和 volume，并为旧镜像加上回滚标签。
   这个标签命令只在升级前运行一次。

   ```bash
   docker tag "$(docker inspect --format '{{.Image}}' alt-monitor-backend)" altcoin-market-terminal:rollback
   ```

3. 完成第 4 节的备份**与验证**。
4. 移除旧容器，不要加 `-v`，然后以相同 volume 和原本的设置启动新版。

   ```bash
   docker rm alt-monitor-backend
   docker run -d \
     --name alt-monitor-backend \
     --restart unless-stopped \
     -p 127.0.0.1:8787:8787 \
     -v alt-monitor-data:/app/data \
     altcoin-market-terminal:v1.0.2
   ```

5. 确认日志有 `storage.ready`，没有 `storage.disabled`。

   ```bash
   docker logs alt-monitor-backend 2>&1 | grep storage
   curl -fsS http://127.0.0.1:8787/api/version
   curl -fsS http://127.0.0.1:8787/api/health | grep -o '"storage":{"enabled":[^}]*}'
   ```

   `softwareVersion` 应为 `1.0.2`，`schemaVersion` 不可为 `null`，且 `storage` 应包含
   `"enabled":true`。
6. 依第 2 节解压新版网页到新目录，切换 `current` 链接，再刷新浏览器。
7. 检查自选列表、提醒规则和事件存档。确认稳定前，保留备份、`rollback` 镜像与
   旧版网页目录。

### macOS 或直接运行

停止服务并完成备份后，确认 `git status` 没有未保存的修改，再运行：

```bash
git fetch --tags
git checkout v1.0.2
npm ci
npm run build
npm start
```

原有的 `.env` 和 `.data` 会保留。以 systemd 运行时，改为重启服务，并把
`TimeoutStopSec` 设为至少 90 秒。

## 6. 回滚与还原

**镜像、网页和数据库备份必须一起回滚。** v0.5.0 不会拒绝较新版本的数据库，
没有报错不代表兼容，因此不要让旧版直接打开升级后的数据库。

升级后添加的自选、提醒和事件不在备份内。请保留升级后的 volume，不要覆盖。

### Docker

把备份还原到**从未使用过**的 volume，再启动旧镜像。先将第一行换成第 4 节记下的
路径：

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

加回原本的环境设置，将网页 `current` 链接指回旧版目录，再依第 3 节检查
`storage.enabled` 和自选列表。

若只是还原数据、不回滚版本，步骤相同，但把最后的镜像换成
`altcoin-market-terminal:v1.0.2`。旧备份会在启动时自动迁移。

### macOS 或直接运行

以下以回滚到 v1.0.0 为例。请使用与备份相符的版本。先停止服务，并将第一行换成实际的备份路径。现有文件要**全部移开**，避免旧的
`-wal` 与还原的主文件混用。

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

只还原数据时，略过 `git checkout`、`npm ci` 和 `npm run build`。

## 7. 故障排查

先看 `docker logs --tail 80 alt-monitor-backend`、`/api/health` 和
`/api/system/operations`。

| 现象 | 常见原因与处理 |
|---|---|
| 日志有 `storage.disabled` | 目录不可写、磁盘已满、文件损坏或迁移失败。先停机并保留原文件，根据错误信息处理或还原备份。容器以 UID 1000 运行，bind mount 目录必须让它可写 |
| `Unsupported storage migration sequence` | 数据库来自较新的版本，v1.0 会拒绝打开。改用较新的软件，或还原兼容的备份。不要修改 `schema_migrations` |
| 升级后自选或事件消失 | 挂错 volume，或 `DATABASE_PATH` 改变。找不到文件时程序会**创建新的空数据库**。先停机，再核对挂载与日志中的 `path` |
| 容器运行中但主机连不到 8787 | `--env-file` 带入 `API_HOST=127.0.0.1`。移除该行，或加上 `-e API_HOST=0.0.0.0`，并保留 `-p 127.0.0.1:8787:8787` |
| 启动即结束并出现 `EADDRINUSE` | 8787 已被占用。先确认不是另一个后端，再改端口 |
| 首页正常，刷新其他页面却 404 | 代理缺少 SPA fallback，应返回 `/index.html` |
| API 返回 HTML、404 或 502 | `/api` 未代理、前缀被移除，或后端未启动。比较直连 8787 与经代理的 `/api/version` |
| 升级后页面空白或模块加载失败 | 浏览器仍使用旧页面。强制刷新，并确认 `index.html` 未被长期缓存 |
| `exec format error` 或平台不符 | 主机不是 amd64。改用源代码运行，或在该主机以 `docker build` 构建 |
| 找不到 `node:sqlite` 或无法运行 `.ts` | Node.js 版本错误。切换至 26 后重新运行 `npm ci` |
| HTTP 418 或 429 | 触发限流。等待自动恢复，不要反复重启或调高并行数 |
| HTTP 403 或 451 | 交易所拒绝此 IP 或地区。确认主机所在网络可合法访问该服务 |
| 只有一家交易所降级 | 各交易所互相隔离，其余功能会继续运作。查看交易所状态页 |
| 净价差显示费率未知 | 预期行为。依自己的费率设置 `VENUE_TAKER_FEE_BPS_*`，不需要密钥 |

**主机必须经 HTTP 代理才能上网时**，将以下变量设为真正的进程环境变量。
写在项目 `.env` 内不会生效，因为 Node.js 启动时就要读取。

```bash
NODE_USE_ENV_PROXY=1
HTTPS_PROXY=http://proxy.example:3128
NO_PROXY=127.0.0.1,localhost
```

Docker 请用 `-e` 传入，且代理地址不能是容器自己的 `127.0.0.1`。缺少 `NO_PROXY`
会让容器健康检查也走代理。此设置未经本项目的发版测试，WebSocket 是否可用请以
`/api/venues/status` 确认。

回报问题时请附上 `/api/version`、`/api/health` 和相关日志，并先移除主机路径、
代理帐密等私人信息。
