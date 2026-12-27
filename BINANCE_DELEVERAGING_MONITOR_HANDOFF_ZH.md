# Binance Deleveraging Monitor — 中文開發交接文檔

> 這是 v0.1.0 的歷史紀錄。版本、倉庫狀態與啟動方式可能已變更。請先查看 [目前說明](README_ZH.md)、[更新紀錄](CHANGELOG.md) 和 [系統架構](docs/ARCHITECTURE.md)。

**Repository：** `Yamamoto789/binance-deleveraging-monitor`  
**目前版本：** `v0.1.0 — Research MVP`  
**Repository 可見性：** Private  
**Default branch：** `main`  
**目前狀態：** v0.1.0 已完成並凍結

---

## 1. 專案定位

Binance Deleveraging Monitor 是一個針對 **Binance USDT-M 永續合約市場** 的橫截面去槓桿、恢復與市場結構研究終端。

最初目標是取代人工逐一打開 TradingView 圖表的流程，當市場出現廣泛山寨幣下跌、清算或去槓桿事件後，可以批量回答：

- 哪些幣跌得最深；
- 哪些幣恢復最快；
- 哪些幣恢復後仍能守住；
- 哪些幣重新站上 EMA20 / EMA200；
- 哪些幣出現 EMA200 reclaim / rejection；
- 哪些幣相對 BTC / ETH / sector 更強；
- 哪些幣仍然處於結構性弱勢；
- 市場整體 recovery breadth 如何。

本專案目前定位為：

> **Research + Monitoring Terminal**

不是：

> 已驗證交易策略、Alpha 模型、自動交易系統。

---

## 2. v0.1.0 完成狀態

`v0.1.0` 已完成，工程上的初始目標已達成。

目前已實作：

- Binance USDT-M 永續合約 universe 動態發現；
- 真實 Binance 15m K 線資料；
- 只使用 closed candle 的分析流程；
- 市場廣度 / stress event detector；
- FOMO High；
- Wick Low；
- Structural Low；
- Crash severity；
- Recovery Ratio；
- Max Recovery；
- T25 / T50 / T80 / T100；
- Recovery Velocity；
- 1h / 2h / 4h Recovery Slope；
- Path Efficiency；
- EMA20 / EMA200；
- EMA200 Test / Reclaim / Rejection / Hold；
- BTC / ETH / Sector Relative Strength；
- Volume Z；
- Taker Buy Ratio；
- Overview；
- Rotation Scanner；
- Symbol Detail；
- Market Map；
- Historical Research Cache；
- Point-in-Time Universe；
- Multi-Event Replay；
- Event-Equal Factor Validation；
- Frozen OOS Validation；
- Deterministic Tests；
- HistoricalFeatureMatrix 效能優化。

目前沒有任何 Composite Rotation Score 被視為已驗證。

---

## 3. Frozen V1 研究結果

`v0.1.0` 的 Frozen V1 Primary 結果是不可修改的研究基線。

### Primary 設定

```text
Universe:
Top100 / PRE_ONSET

OOS Events:
21 detected
21 usable
```

### Primary Hypothesis

```text
Recovery Slope 2h
```

結果：

```text
FAILED_TO_REPLICATE
```

主要統計：

```text
Median Event IC:
-0.0823722457

Median Top-Bottom Spread:
-1.2912406486%
```

Secondary H2：

```text
failed
```

### Frozen identifiers

`specHash`

```text
ef7a3f576517256a7e88de35ce45ad02682e484bd942da350580773209a35bae
```

Original run-start source-tree hash：

```text
147b34309b5af4430e8f8c10e7c7516e078c2d27e944010b37417199a58d62be
```

Frozen V1 文件已在封版前後經過 hash audit，必須保持 byte-for-byte 不變。

---

## 4. Frozen V1 的研究含義

目前不能聲稱：

> 「暴跌後恢復越快的山寨，之後越容易繼續跑贏。」

目前 OOS 並沒有支持這個說法。

因此：

- Recovery；
- Retention；
- Give-back；
- Recovery Velocity；
- Recovery Slope；
- Milestone；
- EMA Structure；

目前都應視為：

> 市場狀態 / 橫截面結構 / 研究維度

而不是：

> 已驗證 Alpha。

這個負面結果必須保留，不應在未來 README、Release 或 marketing 中被改寫。

---

## 5. Sensitivity 狀態

以下 Frozen V1 sensitivity 尚未完成：

```text
Top50
Top200
ALL_ELIGIBLE
PRE_DETECTION
```

狀態：

```text
NOT COMPLETED
```

沒有部分結果可被解讀。

不要因其他功能開發而自動重新啟動 sensitivity suite。

如果未來恢復，必須：

- 保留 Frozen Primary；
- 不重跑 Primary；
- 不更改 Frozen threshold；
- 不更改 hypothesis；
- 不改寫 Primary 結論。

---

## 6. Live Architecture

```text
Binance USDT-M Futures
        ↓
Market Data Cache
        ↓
Analysis / Domain Engine
        ↓
Atomic Snapshot
        ↓
Fastify API
        ↓
RotationRepository
        ↓
React / TypeScript Terminal
```

重要原則：

> UI 不應直接依賴 Binance implementation。

`RotationRepository` 必須繼續作為 frontend 與 data layer 的邊界。

---

## 7. Research Architecture

```text
Binance Historical Data
        ↓
Local Research Cache
        ↓
HistoricalFeatureMatrix
        ↓
Point-in-Time Universe
        ↓
Stress Event Replay
        ↓
Factor Observations
        ↓
Event-Level Validation
        ↓
Frozen OOS Outputs
```

研究 pipeline 和 live terminal 是兩條相關但不同的路徑。

不要讓研究所需的長歷史資料拖慢 live terminal 啟動。

---

## 8. 技術棧

目前主要技術：

- TypeScript
- Node.js
- React
- Vite
- Fastify

目前刻意沒有加入：

- Python；
- Rust；
- Redis；
- PostgreSQL；
- Kafka；
- order execution engine。

如果沒有實際需求，不要為了「架構看起來更完整」而加入。

---

## 9. 重要目錄

新開發者建議優先閱讀：

```text
src/
  data/
  pages/
  components/

server/
  api/
  binance/
  config/
  domain/
  research/
  services/

handoff/
docs/
research/
scripts/
```

核心文檔：

```text
README.md
docs/ARCHITECTURE.md
docs/RESEARCH.md
docs/MODEL.md
CHANGELOG.md
```

Frozen research specification 及 compact research outputs 已保留在 repository 中。

大型原始資料和 cache 不進 Git。

---

## 10. 本地安裝

取得 Private GitHub repository 權限後：

```bash
git clone <repo>
cd binance-deleveraging-monitor
npm ci
```

啟動：

```bash
npm run dev
```

需要獨立啟動時：

```bash
npm run dev:web
npm run dev:api
```

驗證：

```bash
npm run verify
```

新開發者在修改程式前應先確認：

```text
npm ci
npm run verify
```

都能通過。

---

## 11. Environment

以：

```text
.env.example
```

為設定參考。

不要 commit：

```text
.env
.env.*
```

目前 Binance live market-data 主要使用 public endpoint，不需要 exchange trading credentials。

任何 private exchange API key 都不應進 frontend。

---

## 12. Git / Branch 規則

`v0.1.0` 是 frozen Research MVP。

禁止：

- rewrite `v0.1.0` tag；
- force-push main；
- 為排版重新生成 Frozen V1；
- 修改 Frozen OOS 結果；
- 修改 Frozen threshold；
- 修改 Frozen hypothesis；
- 把負面 OOS 改寫成正面結果。

建議：

```text
main
 ├─ v0.1.0  ← frozen
 │
 ├─ feature/...
 ├─ research/...
 └─ v0.2 development
```

多人協作時建議：

> Feature Branch → Pull Request → Review → main

不要讓所有開發者直接 push main。

---

## 13. 不應提交 Git 的內容

必須保持 ignored：

```text
.cache/
research/cache/
node_modules/
dist/
server-dist/
.env
.env.*
*.log
coverage/
.vite/
.DS_Store
```

尤其：

```text
.cache/research/binance/
.cache/research/data-vision/
```

可能有數 GB 歷史資料。

不要 commit。

Raw factor observations / feature rows 也應保持可重建，而不是進 source control。

---

## 14. 核心模型概念

### Market Event

系統區分：

```text
eventOnsetAt
eventDetectedAt
stressPeakAt
```

其中：

- `eventOnsetAt`：事後識別的 broad deterioration onset；
- `eventDetectedAt`：closed candle 完成後，系統真正能知道 stress event 存在的時間；
- `stressPeakAt`：事件期間最大 stress。

交易 / forward research 不得在 `eventDetectedAt` 之前使用 event signal。

---

### FOMO High

事件發生前的 recovery upper anchor。

---

### Wick Low

代表：

- liquidation severity；
- intrabar extreme；
- panic wick。

不作為 recovery anchor。

---

### Structural Low

close-based、經確認的 recovery anchor。

Recovery Ratio 必須以 Structural Low 計算，而不是 Wick Low。

---

### Recovery

主要描述維度：

```text
Recovery Ratio
Max Recovery
Give-back
Recovery Retention
T25
T50
T80
T100
Recovery Velocity
Recovery Slope 1h
Recovery Slope 2h
Recovery Slope 4h
Path Efficiency
```

這些目前都是研究 / 描述變量。

---

### EMA Structure

維持：

```text
EMA20
EMA200
```

以及：

```text
Test
Reclaim
Rejection
Hold
```

Current State 和 Historical Interaction 必須分開。

---

## 15. Research Rules

任何未來研究都必須維持：

- closed candle information timing；
- point-in-time universe；
- historical listing eligibility；
- no-lookahead；
- event-level inference；
- explicit null handling；
- development / OOS separation；
- frozen hypothesis before OOS。

禁止：

> OOS 跑完後調 threshold，再把新結果稱為 OOS。

---

# 16. 專案 Roadmap

目前：

```text
Phase 1
Product / Live MVP
✅ Done

Phase 2
Research Framework
✅ Done

Phase 2.5
Research Hardening
✅ Done

Phase 2.6
Frozen OOS
✅ Primary Done

v0.1.0
Research MVP
✅ Released
```

後續不再把 v0.1.0 當作未完成版本繼續堆功能。

---

# 17. 第三階段任務目標 — Market Structure Explanatory Data

第三階段的核心目標不是再繼續製造新的價格衍生公式。

核心問題改為：

> **暴跌後的價格恢復，究竟是新的風險資金重新建立，還是單純 short covering / deleveraging bounce？**

這一階段建議對應：

```text
v0.2 — Market Structure Explanatory Data
```

---

## 17.1 第三階段主要資料

優先加入：

### Open Interest

研究：

```text
Price ↑ + OI ↑
```

和：

```text
Price ↑ + OI ↓
```

是否代表完全不同的 recovery quality。

主要指標可以包括：

```text
OI change since structural low
OI change since event detection
OI normalized change
Price/OI state
```

---

### Funding

研究：

```text
Funding deeply negative → normalizes
```

是否只是 short-covering。

以及：

```text
Price ↑
OI ↑
Funding neutral
```

是否代表更健康的新 risk-taking。

不要直接假設正 funding bullish 或 negative funding bullish。

必須做 historical validation。

---

### Liquidation

研究：

- liquidation intensity；
- long liquidation；
- short liquidation；
- liquidation clustering；
- recovery 前後 liquidation imbalance。

核心問題：

> Recovery 是由 short liquidation 推動，還是由新的主動買盤推動？

---

### Taker / Aggressor Flow

現有 taker ratio 可以進一步升級。

研究：

```text
aggressive buy volume
aggressive sell volume
buy/sell imbalance
recovery-period aggressor flow
```

---

## 17.2 第三階段最重要的狀態分類

希望能區分：

### Case A — Risk Rebuild

```text
Price ↑
OI ↑
Funding neutral / controlled
Aggressive Buy ↑
```

可能代表：

> 新 exposure 正在建立。

---

### Case B — Short Covering Bounce

```text
Price ↑
OI ↓
Funding rapidly normalizes
Short liquidation ↑
```

可能代表：

> 去槓桿後的機械性反彈。

---

### Case C — Leveraged Chase

```text
Price ↑
OI sharply ↑
Funding sharply ↑
```

可能代表：

> 新多頭槓桿快速追價。

這不一定是 bullish，需要驗證是否更容易後續回撤。

---

### Case D — Failed Recovery

```text
Price flat/down
OI ↑
Funding positive
Aggressive sell ↑
```

可能代表：

> 槓桿堆積但價格承接失敗。

---

## 17.3 第三階段研究目標

不要立刻建立新 Composite Score。

先驗證：

```text
OI Δ
Funding Δ
Liquidation imbalance
Taker imbalance
```

能否改善：

```text
Recovery
Velocity
EMA structure
```

的解釋力。

主要問題：

1. Price ↑ + OI ↑ 是否比 Price ↑ + OI ↓ 更容易持續？
2. Short-covering recovery 是否更容易 give-back？
3. Funding normalization 是否具有解釋力？
4. Liquidation-driven bounce 和 organic buy recovery 是否有不同 forward outcome？
5. OI/Funding 是否能解釋 Frozen V1 價格因子為何失敗？
6. Market-structure factor 是否比純 price-derived factor 更穩定？

---

## 17.4 第三階段完成條件

第三階段不以「找到 Alpha」作為完成標準。

完成條件應是：

```text
可靠資料源
        ↓
統一 timestamp
        ↓
point-in-time historical storage
        ↓
OI/Funding/Liquidation/Flow features
        ↓
multi-event validation
        ↓
明確知道哪些只是 explanatory
哪些可能具有 predictive information
```

---

# 18. 第四階段任務目標 — Multi-Exchange / Arbitrage Research

第四階段才開始進入跨交易所。

建議拆成：

```text
v0.3 — Multi-Exchange Market Data

v0.4 — Cross-Exchange Opportunity Scanner
```

不要一開始就直接做自動套利 execution。

---

## 18.1 第四階段第一部分：Multi-Exchange Market Data

目標：

> 把目前 Binance-only research terminal 升級成可比較多交易所市場結構的數據層。

優先考慮：

```text
Binance
OKX
Bybit
Hyperliquid
```

但應逐個加入，不要求一次全部完成。

---

## 18.2 建立統一 Market Data Schema

必須先解決：

```text
symbol naming
contract multiplier
quote currency
funding interval
funding timestamp
mark price
index price
OI units
volume units
tick size
lot size
```

不同交易所不能直接拿 raw field 比。

需要 normalized domain model。

---

## 18.3 Cross-Exchange Price Spread

研究：

```text
Binance perp
vs
OKX perp
vs
Bybit perp
```

同 asset 是否存在：

```text
persistent spread
temporary dislocation
event-driven spread
```

不要只看 last price。

真正 scanner 應考慮：

```text
best bid
best ask
depth
fees
slippage
transfer constraints
```

---

## 18.4 Funding Arbitrage

建立：

```text
same asset
different venue
funding differential
```

研究：

```text
long low/negative funding venue
short high funding venue
```

的理論收益。

但必須納入：

```text
trading fee
funding timestamp mismatch
basis risk
mark/index methodology
position limit
liquidity
ADL
exchange risk
```

不要只用：

```text
Funding A - Funding B
```

就稱為 arbitrage profit。

---

## 18.5 Spot–Perp / Perp–Perp Basis

後續可以研究：

```text
spot vs perpetual
perpetual vs perpetual
future vs perpetual
```

的 basis。

目的：

> 建立真正的 cross-market relative-value opportunity scanner。

---

## 18.6 Arbitrage Scanner

第四階段的第一個產品目標不是 execution bot。

而是：

```text
Opportunity Scanner
```

例如：

```text
Asset
Venue A
Venue B
Bid/Ask spread
Funding differential
Net expected edge
Available depth
Estimated fees
Slippage
Risk flags
```

先把「可不可以做」算對，再談「自動做」。

---

## 18.7 Execution Engine 放到更後面

只有當：

```text
scanner
historical simulation
paper execution
risk model
```

都成熟後，再研究：

```text
two-leg execution
partial fill handling
leg risk
cancel/replace
position reconciliation
exchange outages
rate limits
ADL
capital allocation
```

不要在第四階段一開始就自動下單。

---

## 18.8 第四階段與 v0.1 的關係

v0.1 的 Recovery Terminal 不需要被推翻。

它可以成為：

```text
Market Stress / Rotation Layer
```

第四階段再疊上：

```text
Cross-Exchange Opportunity Layer
```

兩者共用：

```text
market data
risk normalization
symbol metadata
research infrastructure
```

但：

> Rotation / Recovery Score 和 Arbitrage Opportunity Score 不應混成同一個分數。

---

# 19. 第三、第四階段整體 Roadmap

```text
v0.1
Binance Deleveraging / Recovery Terminal
✅ 完成
│
├─ stress detection
├─ recovery
├─ EMA structure
├─ relative strength
└─ frozen research
        ↓
v0.2
Market Structure Explanatory Data
│
├─ OI
├─ Funding
├─ Liquidation
├─ Aggressor Flow
└─ Price × Positioning research
        ↓
v0.3
Multi-Exchange Market Data
│
├─ Binance
├─ OKX
├─ Bybit
├─ Hyperliquid
└─ normalized market schema
        ↓
v0.4
Cross-Exchange Opportunity Scanner
│
├─ perp-perp spread
├─ funding differential
├─ basis
├─ fees
├─ depth
└─ slippage-adjusted edge
        ↓
Later
Execution / Portfolio
│
├─ two-leg execution
├─ reconciliation
├─ capital allocation
└─ risk management
```

---

## 20. 明確不應偷偷擴展的功能

未經獨立 specification，不要把專案直接擴成：

- 自動交易 bot；
- portfolio manager；
- exchange execution engine；
- high-frequency arbitrage engine；
- machine-learning signal miner；
- marketed AI trading strategy。

每一項都需要新的 milestone 和獨立驗證。

---

## 21. 新開發者 Onboarding Checklist

開始前：

1. 接受 GitHub Private Repo 權限；
2. 讀 `README.md`；
3. 讀 `docs/ARCHITECTURE.md`；
4. 讀 `docs/RESEARCH.md`；
5. 讀 `docs/MODEL.md`；
6. 讀本文件；
7. `npm ci`；
8. `npm run verify`；
9. 確認本地能啟動；
10. 確認理解 `v0.1.0` Frozen V1 不可重寫；
11. 建立 feature branch。

PR 前：

1. 跑 deterministic verification；
2. 確認沒有 `.env`；
3. 確認沒有 cache；
4. 確認沒有歷史 raw data；
5. 說明 PR 是否改：
   - UI；
   - Live Data；
   - Domain Semantics；
   - Research Semantics；
6. 如果改 Research Semantics，必須建立新版本定義；
7. 不得重寫 Frozen V1；
8. 不要在同一 PR 做無關 refactor。

---

## 22. 交接結論

目前狀態：

```text
v0.1.0
=
已完成並凍結的 Research MVP
```

下一位開發者不需要：

- 重建初始架構；
- 重新跑 Frozen Primary；
- 重新證明 v0.1.0；
- 重新設計 UI。

下一個正式開發邊界：

```text
v0.2+
=
新功能與新研究
```

建議優先：

```text
第三階段：
Market Structure Explanatory Data

第四階段：
Multi-Exchange / Arbitrage Research
```

並繼續保持：

> 先驗證資料與研究假設，再做產品化與 execution。
