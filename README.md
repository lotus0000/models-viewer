# models-viewer

**繁體中文** | [English](README.en.md)

[![授權：MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) ![Node.js 22 以上](https://img.shields.io/badge/node-%E2%89%A522-339933.svg)

自架的 3D 列印模型檢視網頁：在瀏覽器看自己專案裡的 STL，並附一份人與 AI 共用的任務清單。

- 看模型：旋轉、量尺寸、剖面、組裝圖、版本比較。
- 在模型上點位置或畫線，存成任務，AI 就知道要改哪裡。
- 準備列印：顯示切片資訊、下載檔案、線上調整尺寸、記錄列印結果。
- 介面有繁體中文和英文，尺寸可用 mm、cm 或 m。
- 模型檔案一律唯讀，網頁不會改到專案。

這是為個人使用寫的工具，在 macOS 上開發和執行。repo 只有程式，不含模型、列印檔和任務資料。`names.json`、`tune.json`、`layouts/` 是作者自己專案的設定，可當範例，請換成你的。

> **注意：程式沒有登入功能。** 它只聽 `127.0.0.1`。要從外面連線，請放在有登入驗證的反向代理後面（例如 Cloudflare Access），不要直接對外開放。

## 檔案

- `server.mjs`：只聽本機的 Node 伺服器，掃描 `config.json` 裡的資料夾。
- `public/`：網頁。旋轉、尺寸、顏色、可收合資料夾、任務面板、列印資訊與下載。
- `names.json`：檔名對應的中文名稱、資料夾、英文名稱（`en`），以及 `test`（試印件）或 `old`（舊版）。
- `slice.py`：用 Bambu Studio 的官方設定切片，用法看 `--help`。預設印表機是 P3C，可用 `--printer` 更改。App 不在 `/Applications` 時，用 `config.json` 的 `bambuStudio` 指定。
- `model-tasks.py`：AI 寫入任務用的指令，用法看 `--help`。資料在 `tasks.jsonl`，不進 git。

## 安裝

需要 Node.js 22 以上和 Python 3.14（用最新修正版）。組裝圖和調整尺寸需要 OpenSCAD，切片需要 Bambu Studio。

```sh
npm install
cp config.example.json config.json   # 填入模型資料夾和網域
npm start                            # 預設 port 8795，可用 MODELS_PORT 更改
```

`config.json` 有你的本機路徑和網域，已列在 `.gitignore`，不要提交。`tasks.jsonl`、`versions/`、`printlog/`、`marks/` 也一樣。

## 寫入與下載

- 模型檔案一律唯讀。網頁只能新增任務、留言和改狀態，記為「主人」（網站的使用者），並透過 `model-tasks.py` 寫入，和 AI 共用同一個檔案鎖。
- 寫入只接受本站 `Origin` 的 JSON 請求。這不能代替登入驗證。
- 列印資訊讀自同專案的 `<STL 檔名>_*.gcode.3mf`；切片檔比 STL 舊時會提醒重新切片。同一個模型可以有多個切片檔（例如 1 件和 16 件）。
- 模型在伺服器先轉成小檔（`mesh.mjs`，約為原本傳輸量的三分之一），以內容命名存在 `versions/mesh/`，瀏覽器永久保留。`three.js`、`app.js` 的網址帶內容碼，改了才會重抓。文字以 brotli 或 gzip 傳送，沒變就不重傳。
- `public/three.js` 是打包好的 three.js，只含頁面用到的部分。要多用一個 three 功能時，加到 `three-entry.js` 再執行 `npm run build`。
- 組裝圖的零件位置由伺服器直接讀專案的 OpenSCAD 設計檔，見下面「組裝圖同步」。零件改名或刪除時，頁面會列出缺少的零件。
- 縮圖由瀏覽器畫一次後存在本機，模型檔更新才重畫。
- `config.json` 的 `python` 可指定執行 `model-tasks.py` 的 Python（3.14，預設 `/opt/homebrew/bin/python3.14`）。

## 組裝圖同步

- `layouts/layouts.json` 列出每張組裝圖的零件：STL 檔名對應設計檔的 `part` 名稱（用來扣掉列印時的擺放方向）。
- `layouts/*.scad` 引入專案設計檔，把每個零件換成記號方塊；`layouts.mjs` 從 OpenSCAD 匯出的結構讀出位置，不計算形狀，也不改專案。
- 設計檔有變才重讀，下次讀清單就會更新。讀不到時保留上次的位置並在頁面提醒；設計新增了還沒對應的零件也會提醒。
- 只同步位置。零件形狀仍來自 STL，改設計後要重新匯出 STL。
- 色卡盒的設計檔沒有組裝圖，盒蓋位置照 `generate_swatch_box.py` 的公式，用 `swatch_box.scad` 的尺寸計算。兩個檔案的尺寸要一致。

## 標記給 AI 看

- 按「標記」後點模型，或切到「畫線」圈出範圍，寫一句要做什麼，再存成任務。一次最多 12 個標記。剖面、拆開和組裝圖上也能標。
- 每個標記記下零件、位置（模型檔自己的座標，mm）、表面方向和厚度，並附當時畫面的圖片，每個角度一張。
- AI 用 `model-tasks show <編號>` 讀位置和圖片路徑。網頁的任務裡按「在模型上看」，會回到標記時的角度、剖面和拆開狀態。模型更新過會提醒位置可能不準。
- 還沒存的標記換模型不會消失，重新整理頁面才會。和舊版比較時不能標記，會先回到目前的模型。
- 資料存在 `marks/`（不進 git）。`MODELS_MARKS` 可改位置，測試時用。

## 設定

- 搜尋旁的設定按鈕可以改語言和尺寸單位，只存在目前的瀏覽器。改了之後頁面會重新載入，有沒存的標記或文字會先問。
- 「恢復預設」清掉語言、單位、顏色和展開的選單；「清除暫存」清掉縮圖和試調的尺寸。兩者都不會動到伺服器上的資料。
- 層高和「調整尺寸」固定用 mm，體積用 cm³。
- 程式裡直接寫中文，用 `t("…")` 包起來，英文放在 `public/en.js`。少翻一句，測試就不會過。
- 任務、備註和列印步驟是人寫的內容，不翻譯。

## 調整尺寸

- `tune.json` 列出哪些模型可以調哪些數字、範圍、間隔，以及對應設計檔的變數。目前的數字直接從設計檔讀，不用另外維護。
- 放開滑桿時，`tune.mjs` 用專案的 OpenSCAD 設計在暫存資料夾產生零件（約 0.1 秒），檢查是否封閉、一整塊、貼平底部、在印表機範圍內，以及 `empty` 指定的形狀沒有體積（例如鍵槽沒有切進手把槽）。
- 不改專案，也不留檔案；網址帶著數字，下載時重新產生。每個瀏覽器記得自己上次的數字。
- 只接受範圍內、符合間隔的數字，一次只算一個，最多排 6 個。
- 確定的數字仍要寫回設計檔再重新匯出和切片。`MODELS_TUNE` 可改位置，測試時用。

## 測試

`npm test` 會在暫存資料夾開一份假的網站，檢查伺服器、模型轉檔、組裝同步，並用隱藏的 Chrome 操作網頁（含手機版面），不會動到正式資料。執行一次 `git config core.hooksPath .githooks` 後，每次 push 前會自動測試。

## 快速鍵

↑↓ 換模型、1–5 視角、0 回到預設視角、M 量尺寸、N 標記、S 剖面、A 拆開、R 更新、/ 搜尋。雙擊組裝圖的零件會打開它，雙擊其他地方回到預設視角。

## 任務顯示規則

- 選模型：顯示指定給該模型的任務，以及同資料夾裡沒有指定模型的任務。
- 點資料夾：顯示整個資料夾的任務。
- 「看全部」：顯示所有任務。
- 手辦的任務用 `--model <series>` 指定是哪一個。
- `--next` 是給使用者看的一句白話，顯示在標題下面；AI 寫的細節收在「詳細紀錄」裡。改狀態時要給新的一句。
- `--ask` 讓任務帶一張尺寸表格，在網頁上填，用 `model-tasks list` 讀。沒有指定資料夾的任務到處都會顯示。
- 「還不能印」：`model-tasks log <編號> … --hold '<模型>=<原因>'` 會在清單和下載按鈕上方標出來，`--ready <模型>` 或任務改成完成就取消。

## 更新程式

改 `server.mjs`、`mesh.mjs`、`layouts.mjs` 或 `tune.mjs` 後要重新啟動；改 `public/` 或 `layouts/` 不用。`package.json` 的 `start` 帶有省記憶體的參數，用 launchd 等背景服務執行時請用同一組。

## Lumina 疊色

- `config.json` 的 `lumina`：`library` 是作品庫、`cache` 是縮圖快取、`output` 是 Lumina 的 `output/models`。全部只讀；資料庫先複製再開。
- 作品庫只有在 Lumina 按「在切片軟體開啟」時才會新增，這類有 3D 彩色預覽。只下載的列印檔從 `output` 收，並留一份在 `versions/prints/`，只有圖片。旁邊放同名的 `.glb` 就有 3D 預覽，放 `.gcode.3mf`（用 `slice.py 檔案.3mf --out versions/prints` 切）就有切片資訊，重啟後生效；`.json` 可加 `label`、`note`，網站上的範例就是這樣放的，刪掉同名檔案再重啟就會消失。

## 手辦

- 和疊色範例放在同一個地方：`versions/prints/<3MF 的 sha256>` 加 `.3mf`、`.glb`、`.png`、`.json`，不進 git（別人的作品不可散布）。
- `.json` 用 `title: "手辦"`、`figure: true`、`source`、`series`（哪一個手辦，同名的收在「手辦」裡的同一個資料夾）、`label`、`note`、`colors`、`steps`（列印步驟，一行一步）、`plates`（每盤的 `name` 和 `seconds`，有才顯示列印進度）、`view`（打開時的視角，例如 `above`）。顏色在 GLB 裡，不跟網站的顏色變；GLB 沒有法線時頁面會自己算。
- 要能「拆開」，GLB 裡每個零件各一個 mesh：`name` 是點零件時顯示的名稱，`extras.apart` 是拆開時移動的距離 `[x, y, z]`（mm，Z 朝上）。
- 列印進度打的勾存在 `printlog/plates.json`，用 3MF 的 sha256 當鍵。換新的 3MF 會從零開始；盤沒變的話，重啟前把鍵改成新的 sha256。
- 只換 GLB 時，把 `.json` 的 `at` 改成現在的時間（毫秒）再重啟，瀏覽器才會重新下載。

## 列印紀錄與更新

- 紀錄存在 `printlog/log.json`，照片在同一資料夾（不進 git）。照片上傳前會縮小並去掉拍攝位置。AI 用 `model-tasks prints` 讀，`model-tasks list` 也會列出最近一次不合用的模型。`MODELS_PRINTLOG` 可改位置，測試時用。
- 頁面不會自己更新，按搜尋旁的「更新」才會重抓模型、任務和正在看的模型。「新」和「有新版」是這個瀏覽器還沒打開過的版本。

## 量尺寸、剖面、版本比較

- 畫面上的尺寸預設用 cm，可在設定更改（模型檔本身是 mm）。
- 量尺寸：點兩點得到距離，靠近角落或剖面邊線時會自動對準；第一點會顯示該處厚度。
- 剖面：切面靠畫出外殼的內側面來填滿，所以模型必須水密。
- 版本：伺服器每 5 分鐘和每次讀清單時檢查 STL，內容變了就壓縮存進 `versions/`（不進 git）。標示「從 git 重做」的是用舊提交重新匯出的，不是當時的原檔。`MODELS_VERSIONS` 可改位置，測試時用。
- `public/compare.js` 把表面切小後逐塊比對，誤差 0.02 mm 內算相同。

## 授權

程式以 [MIT](LICENSE) 授權。`public/three.js` 內含 [three.js](https://github.com/mrdoob/three.js)，同為 MIT 授權，版權屬於 three.js 作者。
