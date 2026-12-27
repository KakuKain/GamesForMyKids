# 已安裝的舊版遊樂園

舊入口為 `https://kakukain.github.io/little-art-studio/`，新版來源為同網域的 `/GamesForMyKids/`。此目錄只提供部署檔案。單獨發布新版專案不會修復舊入口。

1. 先確認正式版的 `offline-shell.js` 所列檔案均已上線，且 `index.html` 的版本與清單一致。
2. 在舊路徑原位提供本目錄下 `little-art-studio/index.html` 和 `little-art-studio/sw.js`，分別對應舊首頁和 `/little-art-studio/sw.js`。使用 HTTPS、正確的 HTML 和 JavaScript MIME 類型，允許重新驗證快取。兩個網址都必須直接回傳 200，請勿重新導向。若要重新使用舊 GitHub 儲存庫名稱，先把既有開發環境的 Git 遠端改到 GamesForMyKids，以免推送到錯誤專案。
3. 保持舊入口可用。裝置連網從原圖示開啟時，舊作用域的 service worker 會先快取新版介面，啟用後由原網址提供內容。著色圖依需求讀取，首次使用需連網或已下載。若舊程式仍在使用中，回首頁或關閉再開啟，讓瀏覽器完成更新。之後每次發布要更新版本號。
4. 用有舊資料的測試裝置核對相簿、作品編輯、遊戲關卡和斷網重開。保留原 App 和網站資料。此流程沿用原本的 IndexedDB 與 localStorage，不會上傳、搬移或清除作品，也無法復原已被刪除的資料。系統保留原捷徑網址。

本機可在能載入 Playwright 且已安裝 Chromium 和 WebKit 的環境，從專案根目錄執行 `node tests/editor-interactions.cjs`。測試以暫時的本機 HTTP 伺服器模擬兩個路徑，使用隔離的瀏覽器資料。
