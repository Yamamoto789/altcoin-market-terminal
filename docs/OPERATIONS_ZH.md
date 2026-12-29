# Altcoin Market Terminal 維運手冊（v1.0.2）

[English](OPERATIONS.md) · 繁體中文 · [简体中文](OPERATIONS_ZH_CN.md)

適用於單機安裝、從 v0.5.0、v1.0.0 或 v1.0.1 升級、SQLite 停機備份與還原、回退及故障排查。
部署背景與發版流程見 [DEPLOYMENT.md](DEPLOYMENT.md)，全部設定見
[.env.example](../.env.example)。

舊版使用者請保留原有的資料庫檔名、資料卷及路徑。映像已更名為 `altcoin-market-terminal`，容器名稱可沿用。若從原始碼安裝，請先確認 `origin` 指向官方倉庫，再以 `git remote set-url origin https://github.com/Yamamoto789/altcoin-market-terminal.git` 更新網址。

## 1. 使用前須知

- **只讀行情。** 系統只讀取 Binance、OKX、Bybit、Hyperliquid 的公開行情，
  不會下單，也不讀取帳戶。不需要任何交易所金鑰，請勿提供。
- **沒有登入機制。** 能連到 API 的人都能讀取全部資料，並修改自選清單與警報
  規則。API 只綁定本機。若要對外開放，必須在反向代理上對**整個網站**
  （頁面和 `/api`）啟用 TLS 與身分驗證。
- **一個資料庫只能有一個後端。** 不要讓兩個程序或容器共用同一個 SQLite 檔。
- API 映像**只含後端**。網頁由 `web.tar.gz` 另行提供。

| 項目 | 需求 |
|---|---|
| 發佈映像 | Linux amd64 與 Docker。映像已內含 Node.js 26 |
| 從原始碼執行（含 macOS） | Node.js 26，用 `node --version` 確認 |
| 記憶體 | 建議預留 2 GB 以上。長事件的合成測試曾達約 1.5 GB |
| 對外連線 | 交易所公開端點的 HTTPS 與 WSS |

以下沿用 `docs/DEPLOYMENT.md` 的名稱，容器為 `alt-monitor-backend`，
volume 為 `alt-monitor-data`。若你的名稱不同，請自行替換。

## 2. 安裝

### Linux amd64：API

從[同一個 Release](https://github.com/Yamamoto789/altcoin-market-terminal/releases/tag/v1.0.2)
下載 `api-linux-amd64.tar.gz`、`web.tar.gz` 和 `SHA256SUMS` 到同一目錄。
兩個壓縮檔都顯示 `OK` 才繼續。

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

請保留 `127.0.0.1:`。Docker 直接公開的連接埠可能繞過 ufw 等主機防火牆規則。
需要自訂設定時加上 `-e` 或 `--env-file`，但不要在容器中覆寫 `API_HOST` 和
`DATABASE_PATH`。

### Linux：網頁與反向代理

```bash
sudo mkdir -p /var/www/alt-monitor/v1.0.2
sudo tar -xzf web.tar.gz -C /var/www/alt-monitor/v1.0.2
sudo ln -sfn /var/www/alt-monitor/v1.0.2 /var/www/alt-monitor/current
```

nginx 設定範例，只在本機監聽：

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

執行 `sudo nginx -t` 通過後再重新載入。遠端使用時，最簡單的方式是 SSH 通道，
例如 `ssh -L 8080:127.0.0.1:8080 使用者@主機`，再開啟 `http://localhost:8080`。

- `proxy_pass` 結尾不要加 `/`，否則 `/api` 前綴會被移除。
- 發佈的網頁固定使用同源 `/api`，且必須放在網域根路徑，不支援子路徑。
- 代理若在容器內，它的 `127.0.0.1` 不是主機。請讓兩個容器加入同一個 Docker
  network，並代理到 `http://alt-monitor-backend:8787`。

### macOS：從原始碼執行

發佈映像是 amd64，在 Apple Silicon 上只能模擬執行。建議在 Mac 上使用原始碼。

```bash
git clone --branch v1.0.2 https://github.com/Yamamoto789/altcoin-market-terminal.git
cd altcoin-market-terminal
npm ci
npm run build
npm start
```

再開一個終端機，在同一目錄執行 `npm run preview`，然後開啟
`http://localhost:4173`。`preview` 只供本機使用，已包含 SPA 路由與 `/api` 代理。
開發時改用 `npm run dev`，網址為 `http://localhost:5173`。

- 資料庫預設為專案內的 `.data/deleveraging-monitor.sqlite`。
- Mac 睡眠時會停止收集。需要持續執行可改用 `caffeinate -i npm start`。
- `VITE_*` 在建置時寫入網頁，修改後必須重新 `npm run build`。

## 3. 確認狀態

```bash
curl -fsS http://127.0.0.1:8787/api/version
curl -fsS http://127.0.0.1:8787/api/health
docker logs --tail 50 alt-monitor-backend
```

`/api/version` 回傳 `softwareVersion`、`apiVersion`、`modelVersion` 和
`schemaVersion`。`schemaVersion` 為 `null` 代表資料庫未開啟。v0.5.0 沒有這個端點，
會回傳 404。

`/api/health` 只要程序存活就回傳 HTTP 200，**必須看內容**。外部監控應同時檢查
`ready` 和 `storage.enabled`。

| 狀態 | 意義 | 處理 |
|---|---|---|
| `ready: false`，`lastError: null` | 初始化中，尚無第一份行情 | 首次啟動至少等 90 秒 |
| `ready: false`，`lastError` 有內容 | 離線、交易所失敗或覆蓋率不足 | 後端最慢每 60 秒重試，先查網路 |
| `ready: true`，`modelReady: false` | 行情正常，目前沒有可用的復甦快照 | 通常是沒有活動事件，屬正常 |
| `storage.enabled: false` | 資料庫未開啟，**變更不會保存** | 立即停機，見第 7 節 |

第一份行情完成前，行情端點回傳 503 `MODEL_NOT_READY`。資料庫正常時，離線仍可
讀取事件存檔、自選清單和警報。

離線時 Docker 會在幾分鐘後顯示 `unhealthy`，這是預期結果，程序仍會繼續重試。
v1.0 映像也會檢查 `storage.enabled`。使用舊版映像時，即使 Docker 顯示
`healthy`，仍須另外確認此欄位。

網頁右上角的狀態：

- **連線中**：仍在等待第一份資料。
- **資料降級**：API 可用，但後端回報錯誤或行情覆蓋不足。離線啟動時常見。
- **資料過時**：行情停止更新，或剛與 API 失去連線。
- **已中斷**：瀏覽器連不到 API，先查代理和後端程序。
- **示範資料**：網頁以示範模式建置，並非真實行情。

**磁碟容量與回退**　「系統運行」會顯示可用空間，以及資料庫與 WAL 合計大小較上次檢查的變化。可用空間低於 `STORAGE_MIN_FREE_BYTES`（預設 2 GiB）時，服務會記錄 `storage.low_space`。升級前請先備份。新版會用 Zstandard 壓縮新增的大型快照，保留歷史事件。回退時請一併還原升級前的備份及對應版本的程式。

## 4. 停機備份

必須先停止後端。資料庫使用 WAL，**只複製主檔可能遺失資料**，要連同存在的
`-wal` 和 `-shm` 一起備份。

### Docker

先確認掛載到 `/app/data` 的 volume 名稱。若不是 `alt-monitor-data`，以下命令都要
改用實際名稱。

```bash
docker inspect --format '{{range .Mounts}}{{.Name}} -> {{.Destination}}{{println}}{{end}}' alt-monitor-backend
```

停止並備份。以下區塊請在同一個終端機執行：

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

結束碼應為 `0`，清單必須包含 `deleveraging-monitor.sqlite`。若結束碼為 `137`，
代表程序被強制終止，WAL 可能仍有資料，上述整個目錄的備份仍然適用。請記下最後
顯示的備份路徑。

**還原到全新的測試 volume 來驗證備份：**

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

應看到 `quick_check: 'ok'`。v0.5.0 的 `schemaVersion` 為 `5`。只做例行備份時，最後
執行 `docker start alt-monitor-backend` 恢復服務。

### macOS 或直接執行

在前景程序按 Ctrl+C，或透過 systemd 停止服務，然後在專案目錄執行：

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

`lsof` 必須沒有輸出才可複製。檢查結果應為 `ok` 和 `5`。若設定過
`DATABASE_PATH`，請改用該路徑。請記下最後顯示的備份路徑。

## 5. 從 v0.5.0、v1.0.0 或 v1.0.1 升級

資料庫遷移會在新版首次啟動時自動執行。停機期間的 K 線可以補回，即時清算資料無法
補回。跨版本變更請先看 [CHANGELOG.md](../CHANGELOG.md)。

### Docker

1. 先下載三個檔案、完成校驗並執行 `docker load`，縮短停機時間。
2. 記下原容器的 `-e`、`--env-file`、連接埠和 volume，並為舊映像加上回退標籤。
   這個標籤命令只在升級前執行一次。

   ```bash
   docker tag "$(docker inspect --format '{{.Image}}' alt-monitor-backend)" altcoin-market-terminal:rollback
   ```

3. 完成第 4 節的備份**與驗證**。
4. 移除舊容器，不要加 `-v`，然後以相同 volume 和原本的設定啟動新版。

   ```bash
   docker rm alt-monitor-backend
   docker run -d \
     --name alt-monitor-backend \
     --restart unless-stopped \
     -p 127.0.0.1:8787:8787 \
     -v alt-monitor-data:/app/data \
     altcoin-market-terminal:v1.0.2
   ```

5. 確認日誌有 `storage.ready`，沒有 `storage.disabled`。

   ```bash
   docker logs alt-monitor-backend 2>&1 | grep storage
   curl -fsS http://127.0.0.1:8787/api/version
   curl -fsS http://127.0.0.1:8787/api/health | grep -o '"storage":{"enabled":[^}]*}'
   ```

   `softwareVersion` 應為 `1.0.2`，`schemaVersion` 不可為 `null`，且 `storage` 應包含
   `"enabled":true`。
6. 依第 2 節解壓新版網頁到新目錄，切換 `current` 連結，再重新整理瀏覽器。
7. 檢查自選清單、警報規則和事件存檔。確認穩定前，保留備份、`rollback` 映像與
   舊版網頁目錄。

### macOS 或直接執行

停止服務並完成備份後，確認 `git status` 沒有未保存的修改，再執行：

```bash
git fetch --tags
git checkout v1.0.2
npm ci
npm run build
npm start
```

原有的 `.env` 和 `.data` 會保留。以 systemd 執行時，改為重新啟動服務，並把
`TimeoutStopSec` 設為至少 90 秒。

## 6. 回退與還原

**映像、網頁和資料庫備份必須一起回退。** v0.5.0 不會拒絕較新版本的資料庫，
沒有報錯不代表相容，因此不要讓舊版直接開啟升級後的資料庫。

升級後新增的自選、警報和事件不在備份內。請保留升級後的 volume，不要覆寫。

### Docker

把備份還原到**從未使用過**的 volume，再啟動舊映像。先將第一行換成第 4 節記下的
路徑：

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

加回原本的環境設定，將網頁 `current` 連結指回舊版目錄，再依第 3 節檢查
`storage.enabled` 和自選清單。

若只是還原資料、不回退版本，步驟相同，但把最後的映像換成
`altcoin-market-terminal:v1.0.2`。舊備份會在啟動時自動遷移。

### macOS 或直接執行

以下以回退到 v1.0.0 為例。請使用與備份相符的版本。先停止服務，並將第一行換成實際的備份路徑。現有檔案要**全部移開**，避免舊的
`-wal` 與還原的主檔混用。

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

只還原資料時，略過 `git checkout`、`npm ci` 和 `npm run build`。

## 7. 故障排查

先看 `docker logs --tail 80 alt-monitor-backend`、`/api/health` 和
`/api/system/operations`。

| 現象 | 常見原因與處理 |
|---|---|
| 日誌有 `storage.disabled` | 目錄不可寫、磁碟已滿、檔案損壞或遷移失敗。先停機並保留原檔，依錯誤訊息處理或還原備份。容器以 UID 1000 執行，bind mount 目錄必須讓它可寫 |
| `Unsupported storage migration sequence` | 資料庫來自較新的版本，v1.0 會拒絕開啟。改用較新的軟體，或還原相容的備份。不要修改 `schema_migrations` |
| 升級後自選或事件消失 | 掛錯 volume，或 `DATABASE_PATH` 改變。找不到檔案時程式會**建立新的空資料庫**。先停機，再核對掛載與日誌中的 `path` |
| 容器執行中但主機連不到 8787 | `--env-file` 帶入 `API_HOST=127.0.0.1`。移除該行，或加上 `-e API_HOST=0.0.0.0`，並保留 `-p 127.0.0.1:8787:8787` |
| 啟動即結束並出現 `EADDRINUSE` | 8787 已被占用。先確認不是另一個後端，再改連接埠 |
| 首頁正常，重新整理其他頁面卻 404 | 代理缺少 SPA fallback，應回傳 `/index.html` |
| API 回傳 HTML、404 或 502 | `/api` 未代理、前綴被移除，或後端未啟動。比較直連 8787 與經代理的 `/api/version` |
| 升級後頁面空白或模組載入失敗 | 瀏覽器仍使用舊頁面。強制重新整理，並確認 `index.html` 未被長期快取 |
| `exec format error` 或平台不符 | 主機不是 amd64。改用原始碼執行，或在該主機以 `docker build` 建置 |
| 找不到 `node:sqlite` 或無法執行 `.ts` | Node.js 版本錯誤。切換至 26 後重新執行 `npm ci` |
| HTTP 418 或 429 | 觸發限流。等待自動恢復，不要反覆重啟或調高並行數 |
| HTTP 403 或 451 | 交易所拒絕此 IP 或地區。確認主機所在網路可合法存取該服務 |
| 只有一家交易所降級 | 各交易所互相隔離，其餘功能會繼續運作。查看交易所狀態頁 |
| 淨價差顯示費率未知 | 預期行為。依自己的費率設定 `VENUE_TAKER_FEE_BPS_*`，不需要金鑰 |

**主機必須經 HTTP 代理才能上網時**，將以下變數設為真正的程序環境變數。
寫在專案 `.env` 內不會生效，因為 Node.js 啟動時就要讀取。

```bash
NODE_USE_ENV_PROXY=1
HTTPS_PROXY=http://proxy.example:3128
NO_PROXY=127.0.0.1,localhost
```

Docker 請用 `-e` 傳入，且代理位址不能是容器自己的 `127.0.0.1`。缺少 `NO_PROXY`
會讓容器健康檢查也走代理。此設定未經本專案的發版測試，WebSocket 是否可用請以
`/api/venues/status` 確認。

回報問題時請附上 `/api/version`、`/api/health` 和相關日誌，並先移除主機路徑、
代理帳密等私人資訊。
