# Hyperliquid 主網非驗證節點

這份部署包僅供全新、專用的 Ubuntu 24.04 x86_64 主機。封裝和離線檢查不會安裝或啟動服務。安裝會下載主網軟體並編譯訂單簿，服務預設停用。另行啟動後才會持續同步並寫入磁碟。無需錢包、私鑰或交易權限。主網節點與訂單簿服務均由同一個一般使用者執行。

## 主機與網路

- [上游主機規格](https://github.com/hyperliquid-dex/node/tree/405cc08b17a727ee51b0f9128918955a84439915) 為 16 vCPU、128 GB RAM、500 GB SSD。建議額外預留磁碟容量，尤其是啟用逐單輸出後。上游估計預設日誌每日約 100 GB，實際寫入量視行情與設定而定。
- 本包將資料放在專用帳號的 `~/hl/data`。首次安裝要求至少 400 GB 可用空間。不要沿用已有節點的帳號。主機需具備 systemd 使用者服務、網路時間同步、Rust stable、Cargo、build-essential、pkg-config、libssl-dev、curl、GnuPG 和 CA 憑證。管理員需為專用帳號啟用 linger。
- 在雲端和主機防火牆放行節點所需的 4001、4002，限制 SSH 管理來源，禁止對外開放 3001 與 8000。安裝腳本不會修改防火牆。訂單簿只綁定 127.0.0.1。預檢不測試外網可達性或實體 SSD。
- [訂單簿伺服器](https://github.com/hyperliquid-dex/order_book_server/tree/8b4f237904f683aca2dba21a07d87e831ead2a97) 是上游提供的參考實作，支援永續合約。它在節點未同步、事件停止或一致性檢查失敗時可能退出，服務會重試。

## 本機封裝與離線驗證

從專案根目錄執行 `bash deploy/hyperliquid/test-offline.sh` 即可離線檢查腳本、主機預檢與校驗失敗處理。CI 僅執行這些測試，不會安裝或啟動節點。儲存庫保留部署原始檔，產生的壓縮包與上游原始碼留在本機。

已有 `amt-hl-mainnet.tar.gz` 和同名 `.sha256` 檔時，直接在這兩個檔案所在的目錄執行以下指令。使用新的空目錄，避免解壓時覆寫其他檔案。這一步不需要 SSH、主網連線或 systemd。

```bash
set -e
shasum -a 256 -c amt-hl-mainnet.tar.gz.sha256
mkdir -m 700 amt-hl-install
tar -xzf amt-hl-mainnet.tar.gz -C amt-hl-install
(cd amt-hl-install && shasum -a 256 -c SHA256SUMS && bash install.sh --verify-only && bash test-preflight.sh)
```

如需重建，在專案根目錄執行 `bash deploy/hyperliquid/prepare.sh`。它使用本機 gh 取得固定版本的公鑰與 Rust 原始碼，組裝並驗證 `deploy/hyperliquid/dist/` 中的封裝檔。若已備妥原始輸入檔，也可以離線執行 `bash deploy/hyperliquid/package.sh "$INPUTS"`。`INPUTS` 必須含 `book.tar.gz`、`pub_key.asc` 和 `revisions`。若上游重新產生的壓縮檔摘要不同，腳本會停止，請先審核來源差異。

## 日後安裝到專用主機

只在確認部署主機後執行。先核對 SSH 主機指紋，將 `HL_HOST` 設為專用帳號的 SSH 別名。在本機封裝檔目錄執行預檢，並查看所有手動檢查項目。

```bash
ssh "${HL_HOST:?請設定專用主機別名}" 'bash -s' < amt-hl-install/preflight.sh
```

預檢通過後才傳送。遠端目錄必須尚未存在。

```bash
set -e
ssh "${HL_HOST:?請設定專用主機別名}" 'mkdir -m 700 amt-hl-install'
scp amt-hl-mainnet.tar.gz amt-hl-mainnet.tar.gz.sha256 "$HL_HOST:amt-hl-install/"
ssh "$HL_HOST" 'cd amt-hl-install && sha256sum -c amt-hl-mainnet.tar.gz.sha256 && tar -xzf amt-hl-mainnet.tar.gz && sha256sum -c SHA256SUMS && bash install.sh --mainnet'
```

安裝程式會核對輸入摘要，在隔離的 GPG 目錄驗證主網 visor 簽章，使用 Cargo.lock 編譯訂單簿服務，並將上游公鑰匯入專用帳號供 visor 驗證後續節點更新。此步需要網路，完成後服務仍停用。

## 另行啟動

僅在決定上線、確認防火牆與儲存配置後，在遠端專用帳號執行以下指令。這會啟用開機自動啟動，同時開始主網同步。

```bash
systemctl --user enable --now amt-hl-node.service
```

## 驗收和維護

在主機確認區塊持續前進、輸出檔案持續寫入，並檢查監聽位址和防火牆。

```bash
systemctl --user status amt-hl-node amt-hl-book amt-hl-space.timer
journalctl --user -u amt-hl-node -u amt-hl-book -n 60
ss -lnt
df -h "$HOME/hl"
```

在終端電腦開啟 SSH 隧道並保持連線。

```bash
ssh -NT -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -L 127.0.0.1:8000:127.0.0.1:8000 "$HL_HOST"
```

在另一個終端於專案根目錄執行以下檢查。第一項要求 BTC 快照和後續區塊，最新區塊時間與本機相差不得超過 15 秒。第二項會以記憶體 SQLite 核對錄製末幀及斷線標記。兩者通過後，將相同的兩個變數放進後端執行環境並重啟後端，在 L3 逐筆委託確認 LIVE，回放確認錄製持續增加。

```bash
node --import tsx deploy/hyperliquid/check.mjs
export HYPERLIQUID_L4_WS_URL=ws://127.0.0.1:8000/ws
export HYPERLIQUID_L3_SYMBOLS=BTC
npm run smoke:order-sources
```

每分鐘檢查資料磁碟，低於 64 GiB 或無法判定空間時停機。此保護不會刪除任何節點資料。請另設容量告警和保留策略。釋放空間後可用 `systemctl --user start amt-hl-node.service` 恢復。完整停用使用 `systemctl --user disable --now amt-hl-node.service`，停止隧道並清除終端的端點設定。保留既有資料。
