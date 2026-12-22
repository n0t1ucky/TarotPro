# TarotPro v2 · Nocturne Atelier

> 一款不需要浏览器、直接在自己電腦上啟動的塔羅占卜桌面應用。  
> 以深夜藍、舊金與月相為視覺主軸，重新設計了主視窗、設定頁、獨立結果小窗與通知。

<p>
  <img src="docs/previews/03-reading-result.png" width="760" alt="主視窗：牌桌與結構化解讀結果" />
</p>

## 直接使用

- **免安裝的執行檔**：`release\TarotPro-2.0.0.exe`（由 `npm run build:win` 產生，Windows x64 portable）。
- 首次從原始碼啟動：

```powershell
cd .\TarotPro_v2
npm install
npm start
```

> 不需要 Chrome 或任何外掛瀏覽器。介面、字型、圖像、牌面全部隨應用程式在本機載入；
> 只有「解牌／深度解牌／總結」會連線到你在設定頁填寫的 OpenAI 相容 API。

### 系統需求

- Windows 10 / 11 x64
- 原始碼啟動：Node.js 22+（開發時使用 Node.js 24）
- 解牌功能：OpenAI 相容的 `BASE URL`、API Token 與模型名稱

## 這次重構做了什麼

### 1. 更清楚的桌面佈局

- **標準視窗（760×540）**：上方依序是視窗列、主要操作列、提問與祈求對象；
  下方是左側「牌桌」與右側「解讀卷軸」的雙欄工作區，所有控制項在預設尺寸內完整可見。
- **解讀卷軸**分為 `逐張`、`解讀`、`深解`、`總結` 四個分頁；內容自動切換到剛完成的結果，
  有內容的分頁會亮起金色提示點，仍保留原本的收合與獨立小窗按鈕。
- **窄視窗／緊湊模式（400×460 等）**：工具列自動換行，牌桌與解讀卷軸改為單欄，
  主內容可平滑捲動；320px 寬仍可操作。面板高度、字級與間距同步縮小。
- 空白狀態有明確引導：牌桌提供「抽第一張牌」；四個解讀分頁各有自己的提示文案。

### 2. 渲染效能最佳化

| 之前 | 現在 |
| --- | --- |
| 每次重繪都掃描、重建牌面 DOM | `Map` 快取每張牌的 DOM，只建立新牌、移除不存在的牌 |
| 每次拖曳都把整張 SVG `innerHTML` 重設 | 每條連線快取成獨立的 `<path>`，只更新有變動的 `d` |
| 子樹寬度重複遞迴 | `layoutTree()` 以子節點索引＋寬度快取計算，保留原本的座標規則 |
| 拖曳每個 `mousemove` 都直接重排 | Pointer Events＋`requestAnimationFrame` 節流，放開時才做最終整理 |
| `resize` 直接重建 | `requestAnimationFrame` 合併連續的視窗尺寸事件 |
| 卡牌位置使用 `left/top` | 以 `translate3d()` 交給合成層，位移有平滑過渡 |
| 解讀結果以純文字顯示原始 JSON | 安全 DOM 建構（`textContent`）＋共享的結構化排版元件 |

牌面連接線新增「描繪」動畫；新牌有輕量的發牌進場；重排時既有卡片平滑移動。
`prefers-reduced-motion` 會關閉所有非必要動畫。

### 3. UI / UX 與動畫

- **Nocturne Atelier 視覺系統**：統一 `tokens.css`，集中管理色彩、圓角、陰影、字型與動態曲線；
  標題採襯線體，內文採清晰無襯線體，深色底上維持足夠對比。
- 按鈕依用途分色（抽牌金、選牌紫、洗牌中性、解牌琥珀、保存翠綠、深解青、載入中性、結束玫瑰），
  加入 hover 抬升、按壓回饋、focus-visible 外框與忙碌中的旋轉指示。
- 載入解牌／深解時，對應分頁立即開啟並顯示載入中的 spinner；結果完成後無縫替換成排版內容。
- 卡片解牌後降低彩度、提高懸停辨識度；經典主題在卡面圖片載入前有占位星芒，
  並以淡入方式呈現牌面，逆位維持 180° 旋轉。
- 選牌視窗改為自適應格狀卡片，經典主題顯示縮圖、左鍵正位／右鍵逆位提示一目了然。
- 彈窗、歷史清單、結束占卜、設定頁、獨立結果小窗與通知列全部重新設計，並共用結果排版樣式。
- 設定頁的「今日解讀」、歷史記錄展開後的解讀、獨立結果小窗都會以相同的卡片／段落結構呈現，
  不再是未排版的 JSON 字串。

### 4. 原有功能與邏輯保留

- 所有原本的操作：抽牌、選牌（左鍵正位／右鍵逆位）、洗牌、解牌、保存、深度解牌、載入、結束占卜。
- 牌組（78 張）、牌名、主題路徑、Prompt 內容、JSON 解析與簡繁牌名對應、逐張／逐點配對邏輯均保留。
- 保存佇列、重試、內容指紋去重、原子寫入與完整快照規則不變；`history-store.js` 未變更。
- `main.js` 的 IPC 介面、視窗尺寸預設、托盤、通知、主題刷新與既有 userData 路徑不變，
  既有歷史紀錄與設定可直接沿用。
- 唯一向後相容的擴充：`open-popup` 的 payload 多了可選的 `kind` 欄位，用來讓獨立小窗套用同一套結果排版；
  沒有 `kind` 的舊呼叫仍會自動判斷。
- 祈求對象鎖定、Ctrl+滾輪牌桌縮放、模組折疊、完成後鎖定牌桌、按 Enter 解牌等行為保留。

## 預覽

| 標準牌桌（空白狀態） | 解讀分頁 |
| --- | --- |
| ![標準牌桌](docs/previews/01-empty-standard.png) | ![解讀分頁](docs/previews/02-reading-summary.png) |

| 經典主題與懸停牌意 | 經典主題選牌 |
| --- | --- |
| ![經典主題懸停牌意](docs/previews/05-classic-tooltip.png) | ![經典主題選牌](docs/previews/06-classic-picker.png) |

| 緊湊模式 | 緊湊模式解讀 |
| --- | --- |
| ![緊湊模式空白狀態](docs/previews/07-compact-empty.png) | ![緊湊模式解讀](docs/previews/08-compact-reading.png) |

更多截圖：

- [深解分頁](docs/previews/04-reading-deep.png)
- [設定頁頂部](docs/previews/09-settings-top.png)
- [設定頁：展開歷史解讀](docs/previews/10-settings-history.png)
- [設定頁：解牌日誌](docs/previews/11-settings-log.png)
- [獨立結果小窗](docs/previews/12-reading-popup.png)

## 專案結構

```text
TarotPro_v2/
├─ index.html                 主視窗語意結構
├─ renderer.js                主視窗控制器（牌桌、解牌流程、分頁、拖曳）
├─ styles/
│  ├─ tokens.css              設計變數
│  ├─ base.css                重設、共用圖示、捲軸
│  ├─ shell.css               視窗框、工具列、提問、狀態列
│  ├─ board.css               模組標題、牌桌、卡牌、連線、經典主題
│  ├─ result-content.css      共用結果排版（主視窗＋設定＋小窗）
│  ├─ reading.css             分頁卷軸與空狀態
│  ├─ overlays.css            選牌、Modal、歷史清單
│  ├─ animations.css          動效與 reduced-motion
│  └─ responsive.css          窄視窗／短視窗
├─ compact.css                緊湊模式細節
├─ lib/
│  ├─ tarot-core.js           無畫面的牌組、牌名與 JSON 解析
│  └─ result-view.js          把 AI 回覆安全排版成閱讀版面
├─ settings.html / .css / .js 設定視窗
├─ popup.html / .css / .js    獨立結果小窗
├─ toast*.css / .js / .html   通知列
├─ preload*.js                最小權限的 IPC 橋接
├─ main.js                    Electron 主行程（沿用原邏輯）
├─ history-store.js           歷史儲存（沿用原邏輯）
├─ scripts/start.js           啟動器（處理 ELECTRON_RUN_AS_NODE 等環境問題）
├─ test-*.js                  自動化測試
└─ docs/previews/             README 使用的實際介面截圖
```

## 測試

```powershell
npm test
```

共 **37 項**自動化檢查：

- `test-history-store.js` — 12 項：保存佇列、合併規則、原子寫入、損毀復原
- `test-main-ipc.js` — 7 項：IPC 保存流程、回傳格式、找不到記錄
- `test-renderer-save.js` — 9 項：完整快照、手動／自動保存、失敗重試、載入補回、
  **DOM／SVG path 快取重用與連線增量更新**
- `test-result-view.js` — 9 項：JSON 結構化、HTML 跳脫、深解、逐張、總結、載入／錯誤／清除狀態

開發期間另以真正的 Electron 執行環境（獨立測試 profile）驗證了：

- 11 項互動流程：抽牌、選牌左右鍵、子節點與問題、分頁與收合、對象鎖定、保存、
  第一層上限、刪除子樹、結束對話框、洗牌重設。
- 10 項完整解讀流程：以 mock API 驅動初始解牌、深度解牌、結束總結、進度狀態、
  自動切換分頁、歷史保存、日誌、獨立小窗 IPC，以及 760×540／400×460 的實際排版截圖。

## 打包

```powershell
npm run build:win
```

會輸出 `release\TarotPro-2.0.0.exe`。`package.json` 的 `build.files` 已補齊原版漏列的執行期檔案：
`history-store.js`、`toast-window.*`、`toast-preload.js`，以及新的 `styles/`、`lib/`、`popup.css`。

## 已知取捨

- 主視窗寬度低於 660px 時，牌桌與解讀卷軸改為上下堆疊；在 400×460 的緊湊預設下，
  下方卷軸需要向下捲動。這是為了讓上方的提問區與牌桌保持可用高度。
- 牌桌沿用原本的自動樹狀佈局與手動拖曳規則：新增／刪除／載入牌組會重新自動排列；
  手動拖曳的位置在該輪的自動保存中會保留，直到下一次佈局事件。
- 介面文字沿用原本的繁體中文，避免改動既有操作語彙與 Prompt 對應。
- 正式 API 金鑰只存在原本的 localStorage 位置，不會被写入任何新增檔案或日誌。
