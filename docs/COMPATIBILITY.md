# 1.x compatibility · 1.x 相容性

[Operations](OPERATIONS.md) · [維運手冊](OPERATIONS_ZH.md) · [简体中文运维手册](OPERATIONS_ZH_CN.md) · [API](API.md)

## English

The supported application is a desktop-browser research terminal with a
single Node.js 26 API and local SQLite. Its core covers market monitoring,
event recovery and snapshots, market structure, relative-value inspection,
watchlists, local alerts and operational health. Feed coverage depends on
the venue. The software has no order execution capability.

- **Software** follows major.minor.patch. Patches fix defects. Minor versions
  can add endpoints, optional fields and enum values. Ignore extra fields
  and display unfamiliar states as unknown. Within API v1 the documented HTTP
  routes, required inputs, field types, units and missing-value conventions
  remain compatible. Removing or redefining a supported field or route
  requires a new major release and migration notes. A deprecation is announced
  in the changelog before removal. Internal TypeScript modules are outside this contract.
- **Data and settings** from 0.5.0, 1.0.0 and 1.0.1 remain usable in 1.0.2 with schema 5.
  Existing environment settings remain valid. Back up the stopped service's
  data and private settings before upgrading. Future 1.x migrations run on
  startup. The SQL layout is internal. Restore the matching backup, web client
  and backend together when rolling back. Check storage health before resuming use.
- **Analysis** uses `recovery-1` to name the recovery definitions carried
  forward from 0.5.0. A change in model definitions gets a new model identifier.
  Record the software build too, since bug fixes and input revisions can affect
  numbers. Keep the configuration, observation times, data and universe with
  each result. New research summaries include both identifiers. Historical
  archives retain their original metadata.
- **Research** scripts, diagnostic replay formats, V2 coverage and local test
  fixtures may evolve independently. Frozen V1 identifies a research protocol
  by its own spec ID and hash. Software 1.0 makes no new out-of-sample claim.

## 繁體中文

1.x 版在桌面瀏覽器中執行，後端使用單一 Node.js 26 服務與本機 SQLite 資料庫。你可以監看市場、查看事件快照與跌後反彈走勢、分析市場結構、比較跨所價差、管理自選清單與本機警報，並檢查系統狀態。可取得的行情因交易所而異。系統不提供下單功能。

- **軟體與 API** 採用「主版本號.次版本號.修補版本號」。修補版用於修正錯誤，次版可新增 API 端點、選填欄位與列舉值。用戶端應忽略多出的欄位，並將無法辨識的狀態顯示為「未知」。API v1 會維持文件所列的 HTTP 路徑、必要參數、欄位型別、單位及缺值的含義。若要移除或重新定義既有欄位或路徑，會先在更新紀錄中預告，再於新的主版本提供遷移說明。內部 TypeScript 模組不在此相容性承諾內。
- **資料與設定** 從 0.5.0、1.0.0 或 1.0.1 升級至 1.0.2，可沿用原有的環境設定與第 5 版資料庫結構。升級前請先停止服務，備份資料與私人設定。後續 1.x 版本若需調整資料庫結構，會在啟動時自動執行。請勿依賴內部 SQL 資料表結構。若需退回舊版，請一併還原相符的資料備份、前端及後端，並確認資料庫運作正常。
- **分析模型** `recovery-1` 沿用 0.5.0 的跌幅收復計算方式。若計算方式改變，會另訂模型代號。修正程式錯誤或更新輸入資料也可能影響結果，因此請一併保存軟體版本、參數、觀測時間、資料與樣本範圍。新的研究摘要會記錄軟體版本及模型代號，歷史檔案保留原始紀錄。
- **研究範圍** 研究腳本、診斷回放格式、V2 資料涵蓋範圍與本機測試資料可各自更新。Frozen V1 以獨立的規格 ID 和雜湊值識別研究方案。軟體 1.0 並未新增任何樣本外驗證結論。

## 简体中文

1.x 版在桌面浏览器中运行，后端使用单个 Node.js 26 服务和本地 SQLite 数据库。你可以监控行情、查看事件快照和下跌后的反弹走势、分析市场结构、比较跨交易所价差、管理自选列表和本地提醒，还可以检查系统状态。行情覆盖范围取决于交易所。系统不支持下单。

- **软件和 API** 采用“主版本号.次版本号.修订号”。修订版用于修复错误，次版本可以新增 API 端点、可选字段和枚举值。客户端应忽略多出的字段，将无法识别的状态显示为“未知”。API v1 会保持文档列出的 HTTP 路径、必填参数、字段类型、单位和缺失值的含义不变。移除或重新定义现有字段或路径前，会先在更新日志中预告，再随新的主版本发布迁移说明。内部 TypeScript 模块不在兼容性承诺范围内。
- **数据和配置** 从 0.5.0、1.0.0 或 1.0.1 升级到 1.0.2 时，可以继续使用原有的环境配置和第 5 版数据库结构。升级前请先停止服务，备份数据和私有配置。后续 1.x 版本如需迁移数据库，会在启动时自动执行。请勿依赖内部 SQL 表结构。回滚时请同时恢复配套的数据备份、前端和后端，确认数据库运行正常后再恢复使用。
- **分析模型** `recovery-1` 沿用 0.5.0 的跌幅收复计算方式。计算方式发生变化时，系统会采用新的模型 ID。修复程序错误或更新输入数据也可能影响结果。为便于复现，请同时保存软件版本、参数、观测时间、数据和样本范围。新的研究摘要会记录软件版本和模型 ID，历史文件保留原始记录。
- **研究范围** 研究脚本、诊断回放格式、V2 数据覆盖范围和本地测试数据可以独立更新。Frozen V1 使用独立的规范 ID 和哈希值标识研究方案。软件 1.0 没有新增任何样本外验证结论。
