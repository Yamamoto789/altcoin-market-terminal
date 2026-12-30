# Altcoin Market Terminal

[English](README.md) · [繁體中文](README_ZH.md) · 简体中文

[**打开实时行情 ↗**](https://yamamoto789.github.io/altcoin-market-terminal/?lang=zh-CN#/overview) · [订单簿与回放](https://yamamoto789.github.io/altcoin-market-terminal/?lang=zh-CN#/books) · [下载 v1.0.2](https://github.com/Yamamoto789/altcoin-market-terminal/releases/tag/v1.0.2) · [安装与升级](docs/OPERATIONS_ZH_CN.md) · [兼容性](docs/COMPATIBILITY.md)

Altcoin Market Terminal（AMT）是一套山寨币市场研究终端。你可以用它观察市场涨跌、跟踪板块轮动，并比较不同交易所的价差、资金费率与持仓变化。遇到市场回撤时，AMT 也会跟踪各币种收复跌幅的速度。

源码版的**[市场状态 V2](docs/REGIME_V2.md)** 可切换 15 分钟、1 小时、4 小时和 24 小时。总览分别显示当前价量状态和事件收复阶段。完整版有同步数据时才会显示单个合约的去杠杆等线索。Pages 的这个面板只使用价量数据。

手机从底部点选**订单簿**，可切换 Binance、OKX、Bybit、Hyperliquid 的 BTC、ETH、SOL 永续合约 L2 深度。L3 逐单来自 Bitfinex R0，支持 BTC 和 ETH，其余四家显示“未连接”。页面可见时自动录制，选“L2 回放”或“L3 回放”即可查看。两种记录在此浏览器各保留最近 8 MiB，存储不可用时仅保留在标签页内，无法补录打开前的行情。

[![市场总览，显示实时报价、市场宽度、跌幅与主动买卖量](docs/screens/zh-CN-overview.png)](https://yamamoto789.github.io/altcoin-market-terminal/?lang=zh-CN#/overview)

## 行情怎么看

**市场有多强？** 在[总览](https://yamamoto789.github.io/altcoin-market-terminal/?lang=zh-CN#/overview)查看站上 EMA20 和 EMA200 的币种比例。少数币种大涨时，整体涨幅可能很亮眼，市场宽度却未必跟着改善。

| [轮动排行](https://yamamoto789.github.io/altcoin-market-terminal/?lang=zh-CN#/rotation) | [市场地图](https://yamamoto789.github.io/altcoin-market-terminal/?lang=zh-CN#/map) |
| --- | --- |
| [![各币种的最新成交价与不同时段涨跌幅](docs/screens/zh-CN-rotation.png)](https://yamamoto789.github.io/altcoin-market-terminal/?lang=zh-CN#/rotation) | [![用颜色表示各币种过去 24 小时的涨跌幅](docs/screens/zh-CN-map.png)](https://yamamoto789.github.io/altcoin-market-terminal/?lang=zh-CN#/map) |
| 按成交额或涨跌幅排序。点击币种，就能查看走势。 | 颜色反映过去 24 小时的涨跌幅。回撤事件发生后，地图会改为比较跌幅收复率与相对强弱。 |

**为什么图上的价格和顶端报价不同？** [打开 BTCUSDT 图表](https://yamamoto789.github.io/altcoin-market-terminal/?lang=zh-CN#/symbol/BTCUSDT)就能看到，顶端显示最新成交价，图表只显示已收盘的 15 分钟 K 线。每根 K 线收盘后才会更新均线与市场指标。

[![BTCUSDT 的 15 分钟 K 线、成交量、EMA20 与 EMA200](docs/screens/zh-CN-symbol.png)](https://yamamoto789.github.io/altcoin-market-terminal/?lang=zh-CN#/symbol/BTCUSDT)

### 网页版的数据范围

- 浏览器直接读取 Binance USDT-M 公开行情，无需登录，也不需要 API 密钥。文中的截图来自真实行情，打开网页时价格可能已有变化。
- 每次打开页面，系统会按过去 24 小时成交额选出最多 48 个符合条件的山寨币永续合约，另以 BTC 和 ETH 为基准。刷新会重新选取样本并重设自选列表。
- 顶端分别显示报价时间与最近一根 K 线的收盘时间。WS 表示正在接收实时推送，REST 表示定时轮询。超过 30 秒未更新的报价会留空，无法连接时不会改用模拟数据。
- 网页版最多分析最近 499 根已收盘 K 线，只显示这段期间内最近一次可重建的事件。如需跟踪更多币种、长期保留数据或比较不同交易所，请安装完整版。

## 完整版功能

| 工作区 | 可以做什么 |
| --- | --- |
| 市场监控 | 在 `/overview` 看市场宽度和压力指标，在 `/market-structure` 对照价格、持仓量、资金费率、强平与主动买卖量。 |
| 轮动与反弹 | 在 `/rotation`、`/map` 和 `/symbol/:symbol` 查看跌幅收复率、均线位置，以及相对 BTC、ETH 和所属板块的表现。 |
| 相对价值 | 在 `/basis`、`/funding` 和 `/arbitrage/*` 比较基差、资金费率与跨所价差，并试算手续费、滑点和可成交量。 |
| 个人工作区 | 在 `/watchlist` 管理自选列表，在 `/alerts` 设置条件并确认已触发的提醒。 |
| 历史与运维 | 在 `/events` 打开事件快照，在 `/venues` 查看数据源，在 `/operations` 检查连接、写入与系统负载。 |

AMT 支持 Binance、OKX、Bybit 和 Hyperliquid 的公开行情。各交易所提供的市场与字段不同，缺值会留空，实际为零才显示零。系统不连接私人账户，也不会下单。即使扫描结果标为 `ACTIONABLE`，也只代表报价、单位、深度与成本等条件通过检查，不保证能成交或获利。

## 安装与启动

请使用 Node.js 26。在项目目录中运行以下命令，即可安装依赖包并启动前后端。

```bash
npm ci
npm run dev
```

[Rust 计算核心](docs/DEPLOYMENT.md#rust-snapshot-engine) 支持原生常驻快照 Worker 和历史特征并行计算。交易所行情处理和网页 Demo 使用 WebAssembly。准备好 Rust 和 C 编译工具后，运行 `npm run verify:core` 构建并验证两种模块。Docker 会自动构建。只有源代码时仍可运行 TypeScript 版本。

在连接后端的终端打开 **交易所状态 → L2 订单簿**，切换合约可查看买卖各 20 档、累计数量和同步状态。[数据流规格及测试](docs/STREAMING.md#incremental-l2-depth)

**L2 回放** 可选择合约、拖动时间轴、逐笔检查或以 0.25 至 16 倍速播放。后端启动后自动录制四家交易所已同步的 L2 更新，默认共用 256 MiB 空间，接近上限时移除最旧记录。

**L3 逐笔委托** 默认使用 Bitfinex 的 BTC 永续合约公开 R0 行情，每侧最多 100 笔。同价排序只反映本机观测顺序。[录制及来源设置](docs/STREAMING.md#individual-orders-l3)

Binance、OKX、Bybit 需接入授权逐单行情适配器。Hyperliquid 需接入支持 `l4Book` 的节点，按区块结束时的状态录制。缺少来源的市场会标示**未连接**，不会从 L2 推算挂单。[四家来源设置与消息示例](docs/STREAMING.md#optional-order-sources)

在 **L3 回放** 可按时间跳转、逐笔检查变更的委托 ID，或以 0.25 至 16 倍速重播。L3 另有独立的 256 MiB 滚动存储空间。关闭录制仍可读取保留的历史。[L3 录制设置](docs/STREAMING.md#recording-and-replaying-l3)

也可以在两个终端窗口分别运行 `npm run dev:api` 和 `npm run dev:web`。若只想离线查看界面，运行 `VITE_DATA_SOURCE=mock npm run dev:web`。此设置只适用于本地开发。

只有需要调整默认值时，才将 `.env.example` 拷贝为 `.env`。后端启动时会读取项目根目录中的设置，若系统环境变量已有同名设置，则优先使用系统环境变量。

**从旧版升级**　请先停机备份。v1.0.2 沿用第 5 版 SQLite 结构、原有数据库路径与设置。Docker 镜像已改名为 `altcoin-market-terminal:v1.0.2`。请继续挂载原本的数据卷，避免读到空白数据库。

[运维手册](docs/OPERATIONS_ZH_CN.md) · [安全设置](docs/SECURITY.md) · [部署与发版](docs/DEPLOYMENT.md) · [版本记录](CHANGELOG.md)

## 如何判读回撤事件

1. **起跌时间**是回头推估市场普遍转弱的起点。**检测时间**是第一根足以判定事件成立的 K 线收盘时间。研究时必须区分这两个时间，才能避免用到当时还不知道的信息。
2. 系统分别记录跌幅中位数、尾部跌幅与重挫币种占比的高峰。这三项指标可能在不同时间达到高峰。
3. **事件前高点**取自起跌前的回溯区间。**下影线低点**是起跌后的盘中最低价。**结构低点**则须由后续收盘价确认，并作为计算反弹的起点。
4. **跌幅收复率**衡量价格从结构低点回到事件前高点的进度。假设高点为 100、结构低点为 60，价格回到 80 就是收复一半跌幅。若回到 100，收复率就是 100%。
5. 比较价格与 EMA200 的位置，区分靠近均线、重新站上、站稳与跌回均线下方等状态。

`/api/health` 的 `ready` 表示行情时效与覆盖率符合要求。`modelReady` 表示已有可读取的反弹分析快照。若系统已检测到市场压力，但结构低点尚未确认，`pendingEventId` 会保留事件编号。此时仍可查看市场总览，反弹排行暂时留空。

完整版默认保留起跌前 72 小时的数据。含这段基准期在内，实时分析最多回看 30 天，也可以通过 `MAX_EVENT_HISTORY_BARS` 调整。若数据已不足以重建基准，系统会标记 `eventHistoryLimited`，并暂停相关排名。

## 架构与验证

完整版由后端定时收集行情，将 K 线与事件存入 SQLite。分析完成后，Fastify API 才会把同一时刻的快照提供给 React 界面。查看页面不会额外向交易所发送行情请求。历史研究使用独立流程，不会阻塞实时查询。

[系统架构](docs/ARCHITECTURE.md) · [数据保存](docs/STORAGE.md) · [市场结构](docs/MARKET_STRUCTURE.md) · [API](docs/API.md)

```bash
npm run verify
npm run build:demo
node scripts/smoke-demo.mjs
node scripts/smoke-demo-books.mjs
node scripts/smoke-mobile.mjs
```

第一行会检查类型、代码风格、数据处理、分析模型与研究回归结果，并构建正式版。后两行会构建网页版，并用 Chrome 检查三种语言、断线处理与页面切换。以上测试不会重新运行样本外研究。

若要检查研究输入，可运行 `npm run research:oos -- --preflight`。若要测试公开行情的长时间连接，可运行 `npm run soak`，默认使用独立的临时数据库，详见[长时间测试](docs/SOAK.md)。

## 研究结果与限制

首次预先登记的 Frozen V1 样本外测试，使用每次事件起跌前已知的数据选出前 100 个标的。每个事件的权重相同，避免把同一次市场急跌中的多个币种误当成独立事件。

**两小时反弹斜率的预测效果未能在样本外重现。** 21 次可用事件的信息系数（IC）中位数为 −0.0824，最高组与最低组的收益率之差中位数为 −1.291%。关于反弹延续性与能否站稳均线的次要假设也未通过验证。这些指标可用来描述行情，尚不足以证明具有预测能力。

- 板块分类由人工维护，部分币种仍列为“其他”。历史下架合约的可用时间依月度文件推估，无法精确到当月的上架时间。
- 交易成本须自行设置。滑点依有限的订单簿深度估算，跨所平仓试算假设价格收敛且相对深度不变。除非另有注明，研究结果未扣除交易成本。
- 目前不支持稳定币换算、账户专属费率、实际对冲下单或回补本机录制前的订单簿。
- 原始研究记录保留在 `research/output/oos/frozen-v1/`，请勿覆盖。复现研究时，请使用独立输出目录。历史行情、缓存与大型中间数据只保留在本地。

[研究方法](docs/RESEARCH.md) · [市场结构数据覆盖率](docs/RESEARCH_V2.md) · [早期开发交接记录](ALTCOIN_MARKET_TERMINAL_HANDOFF_ZH.md)

本项目独立开发，与 Binance 没有隶属关系，也未获其官方认可。
