# FocusFlow Unity 場景

本機專案使用 Unity **6000.3.30f1**（6.3 LTS），需安裝相同版本的 Web Build Support。
從 Unity Hub 開啟此資料夾，使用 `Assets/Scenes/Campus.unity` 或 `Studio.unity`。
`CampusDesign` / `StudioDesign` 保留可在編輯器檢視的美術配置；執行場景由 `WorldPreview` 建立人物、家具與碰撞。

## 最新網站相容性

2026-12-14 核對本機、GitHub main 與雲端 `/srv/focusflow`，均為 `3b64dde`。
保留現有學分幣、商店家具、交流信箱、作品展覽與留言、通知刪除、老師端與管理員功能。
已在登入中的線上課程地圖實際開啟 AI 提問、交流信箱、工作室入口與佈置面板，確認目前互動流程；未提交提問、購買家具或儲存線上房間變更。
登入、API 授權、活動面板與儲存仍由現有 React 網站負責。Unity 只接收場景狀態、已授權圖片與操作指令，不接收登入憑證。

Unity 功能目前預設關閉。`frontend/src/world/unityConfig.js` 以
`VITE_FOCUSFLOW_UNITY_WORLD=/unity-world/index.html` 選用同來源 iframe。
**未完成 Web 遊玩驗收前，不設定正式環境開關，不推送或部署本次變更。**

## 已實作與本機驗證

- 校園與個人工作室、舊版柔和色系、較大人物；地圖原圖最大匯入尺寸 4096，不作有損紋理壓縮。
- 玩家與三位 NPC 的四方向走路、待機，以及對話動作。每張動作圖集 6×4，共 24 格，以 24 fps 選取；畫面以 60 fps 為目標，實際速度仍受裝置負載影響。
- 點地移動、鍵盤移動、接近互動、家具快速拖曳、腳底碰撞與 A* 繞路；家具依腳底深度排序，工作室側牆有前景遮擋層。
- 網站橋接包含位置記憶、活動暫停、中文地點按鈕、其他使用者位置、工作室商品圖片／作品圖與現有儲存流程。
- 工作室全螢幕使用 Unity 鏡頭縮放，接上網站已有的手機／桌面縮放記憶，避免用 CSS 放大整張 Unity 畫面。此橋接仍需 Web 驗收。

本機 Editor 實際驗證：Play 成功、地圖切換、NPC 對話、點地到達、拖動椅子、選取後點地放置，且人物不被帶走，Console 無編譯錯誤。
`Tools > FocusFlow > Validate feet navigation` 已通過 9 項斷言，涵蓋直走、繞家具、逐段腳底淨空、不可達位置、完整封牆、家具移動後開路與地圖邊界。
前端既有 world 測試 21 項通過，預設模式 production build 成功；Unity 橋接的 lint 通過。
`Tools/Test-ActorAtlases.ps1`（PowerShell 7）實際解碼每張圖集、逐格取雜湊，確認 42 組動作各有 24 張不同影格，共 1,008 張；不是僅依圖檔尺寸或播放設定判定。
**以上不能替代 Web 驗收**：手機雙指操作、瀏覽器焦點、API 圖片、多人同步、影片／AI 面板往返與實際 Web 效能尚待可執行的 Web 成品驗證。

## Web 建置阻礙

Unity 選單 `Tools > FocusFlow > Build Web preview` 輸出至 `Build/Web`，採用同專案的 `FocusFlowEmbed` 模板及 gzip 解壓後備。
2026-12-14 在 Editor 直接建置仍失敗：

```text
System.IO.FileLoadException / 0x800711C7
Editor/Data/PlaybackEngines/WebGLSupport/Bee/Unity.IL2CPP.Bee.BuildLogic.WebGL.dll
An Application Control policy has blocked this file.
```

6.3.30f1 已可執行編譯器與 Editor Play，因此原先 NiceIO 阻礙已越過；整條 Web 工具鏈尚未通過 Windows 信任檢查。
測試紀錄：6.7.0f1 的 NiceIO 被擋；6.0.87f1 啟動元件被擋；2022.3.76f1 需要現有 Personal 不包含的 Extended LTS 授權；2022.3.62f3 的 WebGLPlayerBuildProgram.exe 被擋。
上述四個無法使用的 Editor 已移除，目前保留 Unity Hub 4.0.3 與 6.3.30f1。6.3.0f1 官方候選安裝檔下載逾時、尚未完整取得或安裝，不算已驗證版本。
維持 Defender 即時防護、防竄改與 Smart App Control 開啟；未修改或替換官方建置 DLL，未提交 Microsoft 審查。

## 上線前驗收

1. 在 Windows 防護不變的前提下，取得能完整執行 Web 建置的官方工具鏈；建置必須成功產生 loader、wasm、data、framework。
2. 從本機同來源網站載入 Unity，確認登入直入全螢幕地圖、24 格動作、鏡頭與中文互動。
3. 驗證影片不重置、AI／教學弟面板、工作室拖曳與重開後持久化、授權圖片、多人的存在，以及手機搖桿／縮放。
4. 檢查最新遠端版本並保留其他人的更新，再提交、推送與部署。
