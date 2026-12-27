# Binance Deleveraging Monitor

[English](README.md) | 繁體中文

一套針對 Binance USDT-M 永續合約市場的研究終端，用於偵測廣泛的山寨幣去槓桿事件，並比較崩跌後的恢復狀況與市場結構。

部分介面仍可能使用原始產品名稱 **Altcoin Rotation Intelligence**。本 repository 是研究與監控系統，不是已驗證的交易策略，也不是交易執行引擎。

**v0.5.0** 改善復甦追蹤、歷史資料完整性和跨所成本估算。升級前請參閱[版本紀錄](CHANGELOG.md)和[自動驗證與發版流程](docs/DEPLOYMENT.md#ci-and-release)。

## 功能

- 從橫截面回撤與崩跌廣度偵測全市場壓力。
- 即使目前沒有 deleveraging event，也提供以已收盤 15m K 線計算的 always-on
  市場狀態、breadth、symbol、EMA、volume、taker-flow 與 stress 資料。
- 測量 FOMO High、Wick Low、已確認的 Structural Low、恢復幅度、里程碑與恢復速度。
- 追蹤 EMA20／EMA200 結構，包括測試、收復、守穩與跌回。
- 比較相對 BTC、ETH 與維護中 sector taxonomy 的恢復強度。
- 提供監控終端，涵蓋 current market、event recovery、market
  structure、relative value、alerts 與 operations 工作區。
- 支援歷史事件重播、point-in-time universe、event-equal factor validation 與 frozen out-of-sample research。
- 使用本機 SQLite 保存 instruments、已收盤 K 線、events、snapshots、diagnostics、
  watchlists、market-structure observations、venue health、alerts 與 opportunity states。
- Backend restart 後仍可讀取 durable event archive，以及各 event 最新的 overview、
  rotation、map 與 symbol snapshots。新事件會一併保存同一根 K 線的市場結構和實際觀測時間。舊事件若無存檔，畫面保留缺值。
- 保存 watchlists 與 deterministic alert rules/events，並支援 acknowledgement。
- 收集 Binance 官方 OI、Funding、live liquidation snapshots 與 closed-kline
  taker flow，並提供明確的 point-in-time／coverage semantics。
- 以透明且 deterministic 的規則，將 cached market structure 分為 risk rebuild、
  short covering、leveraged chase、failed recovery、neutral 或 incomplete；
  completeness confidence 並不是交易預測。
- 提供獨立的 Research V2 point-in-time feature／coverage pipeline，檢查 OI、
  Funding、Liquidation、Taker 與 M6 states，但不進行 outcome mining。
- 統一 Binance、OKX、Bybit 與 Hyperliquid 的公開 instruments／market-data
  capabilities，涵蓋 spot、perpetual 與官方支援的 dated futures。
- 維護彼此隔離的公開 WebSocket／REST venue feeds、同單位 relative value、
  bounded order-book walking。跨所掃描按相同數量估算進出場成本和資金費，預設持有 60 分鐘，另列單腿失敗損失。收斂價格和未來深度為假設，詳見[試算方法](docs/ARBITRAGE.md)。
- 執行 `npm run research:oos -- --preflight` 可離線檢查研究輸入。執行 `npm run soak` 可啟動 24 小時公開行情測試，會使用獨立暫存資料庫，詳見[長測說明](docs/SOAK.md)。
- 清楚區分 theoretical 與 actionable-quality；未知費率、stale／misaligned
  data、單位不符或 depth 不足時不得標為 actionable。
  `ACTIONABLE` 只表示所需 inputs 與 modeled costs 已具備；不代表保證獲利，
  也不是交易建議。

## 畫面與介面

- **市場監控** — Overview（`/overview`）、Market Structure
  （`/market-structure`）、Rotation（`/rotation`）與 Market Map（`/map`）。
- **相對價值** — Basis（`/basis`）、Funding（`/funding`），以及
  `/arbitrage/*` 下的 Cross-Exchange、Funding、Basis scanner 分頁。
- **我的工作區** — 整合式 Watchlist（`/watchlist`）與 deterministic alert
  rules／events（`/alerts`）。
- **系統** — Venue Health（`/venues`）、Operations（`/operations`）與
  durable Event Archive（`/events`）。
- **情境詳情** — Unified Symbol Detail（`/symbol/:symbol`）會分別判斷
  current price／recovery、market structure、positioning、event context 與
  relative value 是否有資料；Opportunity Detail 位於
  `/arbitrage/:kind/:id`。

所有 frontend read 都透過 repository seam 讀取 backend 已完成的 cached
snapshot；GET 不會觸發 exchange request。Missing、stale、partial、empty、error
與 unsupported 狀態彼此獨立，缺少的欄位不會被改成零。所有路由均提供英文與
繁體中文。里程碑與驗證紀錄請參閱
[docs/FRONTEND_COMPLETION_STATUS.md](docs/FRONTEND_COMPLETION_STATUS.md)。

原始介面參考資料保留為 `*.dc.html`、`canvas.json` 與 `handoff/` 內的文件。本版本沒有捏造或嵌入不存在的產品截圖。

## 架構

```text
Binance Futures
      ↓
Market Data Cache + SQLite History
      ↓
Analysis Engine
      ↓
Atomic Snapshot
      ↓
Fastify API
      ↓
TerminalRepository
      ↓
React Terminal
```

```text
Binance Historical Data
      ↓
Research Cache
      ↓
Point-in-Time Universe
      ↓
Event Replay
      ↓
Factor Validation
      ↓
Frozen OOS
```

Live terminal 與 research pipeline 的邊界請參閱 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。
SQLite 設定、migrations 與 restart continuity 請參閱 [docs/STORAGE.md](docs/STORAGE.md)。
Binance explanatory feeds 請參閱 [docs/MARKET_STRUCTURE.md](docs/MARKET_STRUCTURE.md)。

## 核心概念

- **Event onset** — 對廣泛惡化開始時間的回溯估計。
- **Event detection** — 設定的廣度／壓力條件首次在已收盤 K 線上成為可知資訊的時間。
- **Stress peak** — 分別保留 median、tail 與 severe-breadth peak，不將它們混成單一隱藏分數。
- **FOMO High** — 設定回看區間內、事件前的最高 high。
- **Wick Low** — onset 後最低的盤中 low；它是描述性數值，不是 recovery anchor。
- **Structural Low** — onset 後最低且獲得後續收盤價確認的 close。
- **Recovery** — 從 Structural Low 返回 FOMO High 的恢復進度。
- **EMA200 interaction** — 區分對慢速趨勢線的測試、收復、守穩與跌回。

## 目前研究結果

**本專案是監控與研究系統，不是已驗證的交易策略。**

首次預先註冊的 Frozen V1 OOS 測試採用 Top-100、PRE_ONSET 的 point-in-time universe。開發樣本中的 Recovery Slope 2h hypothesis 未能在 OOS replicate：

```text
Usable OOS events:         21
Median event IC:           -0.0824
Median top-bottom spread:  -1.291%
Primary result:            FAILED_TO_REPLICATE
```

Secondary retention／EMA-hold hypothesis 同樣失敗。這些負面結果不會否定終端在監控市場狀態、恢復幾何與橫截面結構方面的描述性用途；但它們表示目前沒有證據支持被測試的 predictive Alpha claim。

詳細方法請參閱 [docs/RESEARCH.md](docs/RESEARCH.md)，不可變更的研究 artifacts 位於 `research/output/oos/frozen-v1/`。
Market-structure coverage 方法另見 [docs/RESEARCH_V2.md](docs/RESEARCH_V2.md)。

## 安裝

請使用 Node.js 26。後端使用內建 SQLite 和 Worker Threads。

```bash
npm ci
```

不需要 Binance credentials。Backend 使用公開的 USD-M Futures endpoints。

## 開發

同時啟動 API 與 Web application：

```bash
npm run dev
```

前端預設讀取本機 API。API 會在啟動時載入專案根目錄的 `.env`，同名的程序環境變數優先。行情連線失敗時，前端會顯示狀態並保留上次的資料時間。

只想使用固定的示範資料時，執行以下命令。

```bash
VITE_DATA_SOURCE=mock npm run dev:web
```

或分開啟動：

```bash
npm run dev:web
npm run dev:api
```

只有需要本機 override 時才將 `.env.example` 複製為 `.env`。所有 `.env` 檔案均已被忽略。

需要直接 production process，或使用 non-root Docker、persistent SQLite 與
healthcheck 部署時，請參閱 [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)。
Public-data credential 與禁止 execution 的邊界請參閱
[docs/SECURITY.md](docs/SECURITY.md)。

## 如何判讀事件狀態

- `/api/health` 的 `ready` 表示市場資料符合時間與覆蓋率要求。`modelReady` 表示已有可讀取的復甦快照。
- 偵測到壓力但尚無符合條件的結構低點時，`pendingEventId` 會保留事件編號。此時市場總覽仍可使用，復甦排名暫時留空。
- 活動事件會保留起跌前 72 小時的基準。含基準在內的即時運算窗口預設上限為 30 天，超過時會標示 `eventHistoryLimited` 並暫停缺少基準的復甦排名。可用 `MAX_EVENT_HISTORY_BARS` 調整。
- SQLite 第 5 版遷移新增主動買入報價金額。升級前可依 [部署文件](docs/DEPLOYMENT.md) 備份資料庫。

## 驗證

```bash
npm run verify
```

此命令會執行 frontend／backend typecheck、lint、deterministic repository tests、model tests、legacy-versus-feature-matrix research regression 與 production build。它不會下載歷史資料，也不會啟動 Frozen OOS 或 sensitivity suite。

## 資料來源

Live backend 使用公開的 Binance USD-M Futures exchange information、ticker 與 15 分鐘 K 線資料。歷史研究可以使用 Binance 公開歷史資料 archives。本專案與 Binance 沒有附屬或官方認可關係。

本地 market-data cache、historical contract cache、build output、dependencies 與大型 raw research rows 均不提交至 Git。Development reports 可透過 `package.json` 中明確的 `research:*` commands 重新產生。長時間執行的 Frozen OOS command 刻意排除在 `npm run verify` 之外；由於 repository 內的 Frozen V1 artifacts 不可變更，這類工作只能在 disposable clone 或獨立 output workflow 執行。

## 研究方法

Development period 與 OOS period 由 `research/specs/frozen-v1.json` 中的 frozen specification 分隔。Historical universe 只能使用相關事件 anchor 前可取得的資訊。Evaluation 從 `eventDetectedAt` 開始，而 event-equal aggregate 可避免把單次崩跌中的大量 symbols 誤當成大量獨立 macro observations。

Repository 只保留精簡的 Frozen V1 integrity artifacts。大型 factor-observation tables、完整 stress diagnostics、historical candles 與 caches 維持 local-only。

## 限制

- Sector taxonomy 是靜態維護，許多 symbols 仍分類為 `Other`。
- 歷史下架合約的 eligibility 是從 archive month availability 重建，並非精確到月內 listing timestamp。
- 系統不執行交易。Scanner fee 由 operator 明確設定，而 book-walk slippage
  只是有界 snapshot estimate，不是成交保證。
- Stablecoin／quote conversion、authenticated fee tier、private account state、
  hedge execution 與 historical multi-venue books 目前不可用。跨所平倉試算假設價格收斂且相對深度不變。
- Recovery-derived factors 在獨立驗證前都屬描述性指標；Frozen V1 並未將 Recovery Slope 2h 驗證為 Alpha。
- 除非 artifact 明確說明，研究結果不包含 execution cost。

## Roadmap

- **v0.1** — Research MVP。
- **v0.2** — Market-structure explanatory data。
- **v0.3** — Multi-exchange research。
- **v0.4 — 已完成** — 涵蓋 market structure、relative value、個人工作區、
  venue health 與 operations 的完整監控終端。
- **v0.5** — 背景復甦分析、事件同期結構存檔與自動化發版。

此 roadmap 不代表任何獲利承諾。

## 中文開發交接

更完整的專案狀態、Frozen V1 保護規則與後續開發邊界，請參閱 [BINANCE_DELEVERAGING_MONITOR_HANDOFF_ZH.md](BINANCE_DELEVERAGING_MONITOR_HANDOFF_ZH.md)。
