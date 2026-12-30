# Altcoin Market Terminal

[English](README.md) · 繁體中文 · [简体中文](README_ZH_CN.md)

[**開啟即時行情 ↗**](https://yamamoto789.github.io/altcoin-market-terminal/?lang=zh-TW#/overview) · [訂單簿與回放](https://yamamoto789.github.io/altcoin-market-terminal/?lang=zh-TW#/books) · [下載 v1.0.2](https://github.com/Yamamoto789/altcoin-market-terminal/releases/tag/v1.0.2) · [安裝與升級](docs/OPERATIONS_ZH.md) · [相容性](docs/COMPATIBILITY.md)

Altcoin Market Terminal（AMT）是一套山寨幣市場研究終端。你可以用它觀察市場漲跌、追蹤板塊輪動，並比較不同交易所的價差、資金費率與持倉變化。遇到市場回撤時，AMT 也會追蹤各幣種收復跌幅的速度。

原始碼版的**[市場狀態 V2](docs/REGIME_V2.md)** 可切換 15 分、1 小時、4 小時與 24 小時。總覽分開呈現當前價量狀態與事件收復階段。完整版有同步資料時才會顯示個別合約的去槓桿等線索。Pages 的這個面板只使用價量資料。

手機從底部點選**訂單簿**，可切換 Binance、OKX、Bybit、Hyperliquid 的 BTC、ETH、SOL 永續合約 L2 深度。L3 逐單來自 Bitfinex R0，支援 BTC 和 ETH，其餘四家顯示「未連線」。頁面可見時自動錄製，選「L2 回放」或「L3 回放」即可查看。兩種紀錄在此瀏覽器各保留最近 8 MiB，儲存不可用時僅保留於分頁內，無法回補開啟前的行情。

[![市場總覽，顯示即時報價、市場廣度、跌幅與主動買賣量](docs/screens/zh-TW-overview.png)](https://yamamoto789.github.io/altcoin-market-terminal/?lang=zh-TW#/overview)

## 先看懂行情

**市場有多強？** 在[總覽](https://yamamoto789.github.io/altcoin-market-terminal/?lang=zh-TW#/overview)查看站上 EMA20 和 EMA200 的幣種比例。少數幣種大漲時，整體漲幅可能很亮眼，市場廣度卻未必跟著改善。

| [輪動排行](https://yamamoto789.github.io/altcoin-market-terminal/?lang=zh-TW#/rotation) | [市場地圖](https://yamamoto789.github.io/altcoin-market-terminal/?lang=zh-TW#/map) |
| --- | --- |
| [![各幣種的最新成交價與不同時段漲跌幅](docs/screens/zh-TW-rotation.png)](https://yamamoto789.github.io/altcoin-market-terminal/?lang=zh-TW#/rotation) | [![以顏色呈現各幣種過去 24 小時的漲跌幅](docs/screens/zh-TW-map.png)](https://yamamoto789.github.io/altcoin-market-terminal/?lang=zh-TW#/map) |
| 依成交額或漲跌幅排序。點選幣種，就能查看走勢。 | 顏色反映過去 24 小時的漲跌幅。回撤事件發生後，地圖會改為比較跌幅收復率與相對強弱。 |

**為什麼圖上的價格和頂端報價不同？** [打開 BTCUSDT 圖表](https://yamamoto789.github.io/altcoin-market-terminal/?lang=zh-TW#/symbol/BTCUSDT)就能看到，頂端顯示最新成交價，圖表只畫出已收盤的 15 分鐘 K 線。每根 K 線收盤後才會更新均線與市場指標。

[![BTCUSDT 的 15 分鐘 K 線、成交量、EMA20 與 EMA200](docs/screens/zh-TW-symbol.png)](https://yamamoto789.github.io/altcoin-market-terminal/?lang=zh-TW#/symbol/BTCUSDT)

### 線上版的資料範圍

- 瀏覽器直接讀取 Binance USDT-M 公開行情，免登入，也不需要 API 金鑰。頁面截圖取自實際行情，開啟時的數字會隨市場變動。
- 每次開啟頁面，系統會依過去 24 小時成交額選出最多 48 個符合條件的山寨幣永續合約，另以 BTC 和 ETH 為基準。重新整理會重選樣本並重設自選清單。
- 頂端分別顯示報價時間與最近一根 K 線的收盤時間。WS 表示正在接收即時推送，REST 表示定時查詢。超過 30 秒未更新的報價會留空，無法連線時不會改用模擬數據。
- 線上版最多分析最近 499 根已收盤 K 線，只顯示這段期間內最近一次可重建的事件。如需追蹤更多幣種、長期保留資料或比較不同交易所，請安裝完整版。

## 完整版功能

| 工作區 | 可以做什麼 |
| --- | --- |
| 市場監控 | 在 `/overview` 看市場廣度和壓力指標，在 `/market-structure` 對照價格、未平倉量、資金費率、清算與主動買賣量。 |
| 輪動與反彈 | 在 `/rotation`、`/map` 和 `/symbol/:symbol` 查看跌幅收復率、均線位置，以及相對 BTC、ETH 和所屬板塊的表現。 |
| 相對價值 | 在 `/basis`、`/funding` 和 `/arbitrage/*` 比較基差、資金費率與跨所價差，並試算手續費、滑價和可成交量。 |
| 個人工作區 | 在 `/watchlist` 管理自選清單，在 `/alerts` 設定條件並確認已觸發的警報。 |
| 歷史與維運 | 在 `/events` 開啟事件快照，在 `/venues` 查看資料來源，在 `/operations` 檢查連線、寫入與系統負載。 |

AMT 支援 Binance、OKX、Bybit 和 Hyperliquid 的公開行情。各交易所提供的市場與欄位不同，缺值會留空，實際為零才顯示零。系統不連接私人帳戶，也不會下單。即使掃描結果標為 `ACTIONABLE`，也只代表報價、單位、深度與成本等條件通過檢查，不保證能成交或獲利。

## 安裝與啟動

請使用 Node.js 26。在專案目錄中執行以下命令，即可安裝相依套件並啟動前後端。

```bash
npm ci
npm run dev
```

[Rust 計算核心](docs/DEPLOYMENT.md#rust-snapshot-engine) 支援原生常駐快照 Worker 和歷史特徵平行計算。交易所行情處理和網頁 Demo 使用 WebAssembly。備妥 Rust 和 C 編譯工具後，執行 `npm run verify:core` 建置並驗證兩種模組。Docker 會自動建置。只有原始碼時仍可執行 TypeScript 版本。

在連接後端的終端開啟 **交易所狀態 → L2 訂單簿**，切換合約可查看買賣各 20 檔、累計數量與同步狀態。[串流規格及測試](docs/STREAMING.md#incremental-l2-depth)

**L2 回放** 可選擇合約、拖曳時間軸、逐筆檢查或以 0.25 至 16 倍速播放。後端啟動後自動錄製四家交易所已同步的 L2 更新，預設共用 256 MiB 空間，接近上限時移除最舊紀錄。

**L3 逐筆委託** 預設使用 Bitfinex 的 BTC 永續合約公開 R0 行情，每側最多 100 筆。同價排序只反映本機觀測順序。[錄製及來源設定](docs/STREAMING.md#individual-orders-l3)

Binance、OKX、Bybit 需接入授權逐單行情轉接器。Hyperliquid 需接入支援 `l4Book` 的節點，按區塊結束時的狀態錄製。缺少來源的市場會標示**未連線**，不會從 L2 推算掛單。[四家來源設定與訊息範例](docs/STREAMING.md#optional-order-sources)

在 **L3 回放** 可按時間跳轉、逐筆檢查變更的委託 ID，或以 0.25 至 16 倍速重播。L3 另有獨立的 256 MiB 滾動儲存空間。關閉錄製仍可讀取保留的歷史。[L3 錄製設定](docs/STREAMING.md#recording-and-replaying-l3)

也可以在兩個終端機視窗分別執行 `npm run dev:api` 和 `npm run dev:web`。若只想離線檢查介面，執行 `VITE_DATA_SOURCE=mock npm run dev:web`。此設定只適用於本機開發。

只有需要調整預設值時，才將 `.env.example` 複製為 `.env`。後端啟動時會讀取專案根目錄中的設定，若系統環境變數已有同名設定，則優先採用系統的值。

**從舊版升級**　請先停機備份。v1.0.2 沿用第 5 版 SQLite 結構、原有資料庫路徑與設定。Docker 映像已改名為 `altcoin-market-terminal:v1.0.2`。請繼續掛載原本的資料卷，避免讀到空白資料庫。

[維運手冊](docs/OPERATIONS_ZH.md) · [安全設定](docs/SECURITY.md) · [部署與發版](docs/DEPLOYMENT.md) · [版本紀錄](CHANGELOG.md)

## 如何判讀回撤事件

1. **起跌時間**是回頭推估市場普遍轉弱的起點。**偵測時間**是第一根足以判定事件成立的 K 線收盤時間。研究時必須區分這兩個時間，才能避免用到當時還不知道的資訊。
2. 系統分別記錄跌幅中位數、尾端跌幅與重挫幣種占比的高峰。這三項指標可能在不同時間達到高峰。
3. **事件前高點**取自起跌前的回看區間。**下影線低點**是起跌後的盤中最低價。**結構低點**則須由後續收盤價確認，並作為計算反彈的起點。
4. **跌幅收復率**衡量價格從結構低點回到事件前高點的進度。假設高點為 100、結構低點為 60，價格回到 80 就是收復一半跌幅。若回到 100，收復率就是 100%。
5. 比較價格與 EMA200 的位置，區分靠近均線、重新站上、站穩與跌回均線下方等狀態。

`/api/health` 的 `ready` 表示行情時效與覆蓋率符合要求。`modelReady` 表示已有可讀取的反彈分析快照。若系統已偵測到市場壓力，但結構低點尚未確認，`pendingEventId` 會保留事件編號。此時仍可查看市場總覽，反彈排行暫時留空。

完整版預設保留起跌前 72 小時的資料。含這段基準期在內，即時分析最多回看 30 天，亦可透過 `MAX_EVENT_HISTORY_BARS` 調整。若資料已不足以重建基準，系統會標記 `eventHistoryLimited`，並暫停相關排名。

## 架構與驗證

完整版由後端定時收集行情，將 K 線與事件存入 SQLite。分析完成後，Fastify API 才會把同一時間點的快照提供給 React 介面。查看頁面不會額外向交易所發送行情請求。歷史研究使用獨立流程，不會阻塞即時查詢。

[系統架構](docs/ARCHITECTURE.md) · [資料儲存](docs/STORAGE.md) · [市場結構](docs/MARKET_STRUCTURE.md) · [API](docs/API.md)

```bash
npm run verify
npm run build:demo
node scripts/smoke-demo.mjs
node scripts/smoke-demo-books.mjs
node scripts/smoke-mobile.mjs
```

第一行會檢查型別、程式碼風格、資料處理、分析模型與研究回歸結果，並建置正式版。後兩行會建置線上版，並用 Chrome 檢查三種語言、斷線處理與頁面切換。以上測試不會重新執行樣本外研究。

若要檢查研究輸入，可執行 `npm run research:oos -- --preflight`。若要測試公開行情的長時間連線，可執行 `npm run soak`，預設使用獨立的暫存資料庫，詳見[長時間測試](docs/SOAK.md)。

## 研究結果與限制

首次預先登記的 Frozen V1 樣本外測試，使用每次事件起跌前已知的資料選出前 100 個標的。每個事件的權重相同，避免把同一次市場急跌中的多個幣種誤當成獨立事件。

**兩小時反彈斜率的預測效果未能在樣本外重現。** 21 次可用事件的資訊係數（IC）中位數為 −0.0824，最高組與最低組的報酬差中位數為 −1.291%。關於反彈延續性與能否站穩均線的次要假設也未通過驗證。這些指標可用來描述行情，尚不足以證明具有預測能力。

- 板塊分類由人工維護，部分幣種仍列為「其他」。歷史下架合約的可用時間依月度檔案推估，無法精確到當月的上架時間。
- 交易成本須自行設定。滑價依有限的訂單簿深度估算，跨所平倉試算假設價格收斂且相對深度不變。除非另有註明，研究結果未扣除交易成本。
- 目前不支援穩定幣換算、帳戶專屬費率、實際避險下單或回補本機錄製前的訂單簿。
- 原始研究紀錄保留在 `research/output/oos/frozen-v1/`，請勿覆寫。重播研究時，請使用獨立輸出目錄。歷史行情、快取與大型中間資料只保留在本機。

[研究方法](docs/RESEARCH.md) · [市場結構資料覆蓋率](docs/RESEARCH_V2.md) · [早期開發交接紀錄](ALTCOIN_MARKET_TERMINAL_HANDOFF_ZH.md)

本專案獨立開發，與 Binance 沒有隸屬關係，也未獲其官方認可。
