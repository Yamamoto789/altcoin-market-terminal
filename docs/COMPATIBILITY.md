# 1.x compatibility · 1.x 相容性

[Operations](OPERATIONS.md) · [維運手冊](OPERATIONS_ZH.md) · [API](API.md)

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
- **Data and settings** from 0.5.0 remain usable in 1.0.0 with schema 5.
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
- **Research** scripts, diagnostic replay formats, V2 coverage and the demo
  fixtures may evolve independently. Frozen V1 identifies a research protocol
  by its own spec ID and hash. Software 1.0 makes no new out-of-sample claim.

## 繁體中文

1.x 支援桌面瀏覽器、單一 Node.js 26 API 與本機 SQLite。核心功能涵蓋市場監控、
事件復甦與快照、市場結構、相對價值比較、自選清單、本機警報及系統健康資訊。
資料覆蓋範圍取決於交易所，系統沒有下單功能。

- **軟體與 API** 採主版、次版、修補版。修補版修正缺陷，次版可增加端點、
  選填欄位與列舉值。用戶端應忽略額外欄位，遇見陌生狀態則顯示未知。
  API v1 維持文件所列 HTTP 路徑、必要參數、欄位型別、單位與缺值語意。
  移除或改變既有介面定義前會在版本紀錄預告，並於新主版提供遷移說明。
  內部 TypeScript 模組不在此承諾範圍內。
- **資料與設定** 從 0.5.0 升級到 1.0.0 可沿用原有環境設定與第 5 版資料庫。
  升級前先停機備份資料與私人設定。後續 1.x 的資料庫遷移會在啟動時執行。
  SQL 表格結構屬內部實作。回退時請一併還原相符的資料備份、前端與後端，
  確認儲存狀態正常後再恢復使用。
- **分析模型** 以 `recovery-1` 標識沿用自 0.5.0 的復甦定義。模型定義變更時
  另給識別碼。修復程式錯誤或修訂輸入也可能影響數值，重現結果時應保存軟體版本、
  參數、觀測時間、資料與樣本範圍。新研究摘要會記錄軟體及模型識別碼，舊檔保留原始紀錄。
- **研究範圍** 研究腳本、診斷重播格式、V2 覆蓋率與示範資料各自演進。
  Frozen V1 以獨立的規格 ID 與雜湊識別研究方案。軟體 1.0 沒有新增樣本外驗證結論。
