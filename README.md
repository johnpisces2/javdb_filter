# JavDB Filter (Userscript)

這個專案提供一個 Tampermonkey 使用者腳本，會在 `https://javdb581.com/`、`https://javdb582.com/` 和 `https://javdb.com/`（含子路徑）加入一個篩選面板。

## 目前版本
- `v0.2.5`

## 功能
- 預設篩選與蒐集參數：最低評分 4、最低評價人數 0、目標數量 300、最多掃描 30 頁
- 最低評分（0-5）
- 最低評價人數
- 含有字幕（勾選後只顯示有字幕）
- 跨頁蒐集：依你目前頁面的網址規則，自動掃描下一頁直到達到目標數量或頁數上限
- 結果以圖卡顯示（封面 + 片名 + 分數 + 評價人數 + 字幕資訊）
- 面板可隱藏/打開（右下角按鈕）
- `Ctrl + Shift + F` 快捷鍵強制顯示/隱藏面板
- 篩選不改動主網頁卡片顯示，只在插件面板內顯示結果

## 安裝
1. 安裝瀏覽器擴充套件 Tampermonkey。
2. 在 Tampermonkey 建立新腳本。
3. 貼上 `javdb-filter.user.js` 內容並儲存。
4. 開啟 `https://javdb581.com/`、`https://javdb582.com/` 或 `https://javdb.com/`。

## 支援網址
- `https://javdb581.com/*`
- `https://javdb582.com/*`
- `https://javdb.com/*`

## 備註
- 評分與評價人數用頁面文字解析，若站方改版可再調整 selector 或 regex。
- 封面優先用列表頁圖片，失敗時會嘗試到影片頁抓備援封面。

## 若看不到面板
1. 確認 Tampermonkey 腳本已啟用。
2. 重新整理 `https://javdb581.com/`、`https://javdb582.com/` 或 `https://javdb.com/`。
3. 按 `Ctrl + Shift + F`。
4. 開啟瀏覽器 Console，確認有 `[AVFilter] userscript loaded`。
