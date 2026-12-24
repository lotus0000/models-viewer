# models-viewer

models.noidea.work 的原始碼：STL 檢視網頁，附主人與 AI 共用的任務清單。

- `server.mjs`：只聽本機的 Node 伺服器，掃描 `config.json` 裡的資料夾。登入由前面的 Cloudflare Access 負責，不要直接對外開放。
- `public/`：網頁。旋轉、尺寸、顏色、可收合資料夾、任務面板、列印資訊與下載。
- `names.json`：檔名對應的中文名稱、資料夾，以及 `test`（試印件）或 `old`（舊版）。
- `slice.py`：用 Bambu Studio 的官方設定切片，用法看 `--help`。App 位置由 `config.json` 的 `bambuStudio` 指定。
- `model-tasks.py`：AI 寫入任務用的指令，用法看 `--help`。資料在 `tasks.jsonl`，不進 git。

## 安裝

```sh
npm install
cp config.example.json config.json   # 填入模型資料夾和網域
npm start                            # 預設 port 8795，可用 MODELS_PORT 更改
```

## 寫入與下載

- 模型檔案一律唯讀。網頁只能新增任務、留言和改狀態，記為「主人」，並透過 `model-tasks.py` 寫入，和 AI 共用同一個檔案鎖。
- 寫入只接受本站 `Origin` 的 JSON 請求。登入驗證靠 Cloudflare Access。
- 列印資訊讀自同專案的 `<STL 檔名>_*.gcode.3mf`；切片檔比 STL 舊時會提醒重新切片。同一個模型可以有多個切片檔（例如 1 件和 16 件）。
- 3D 程式的網址含版本號，瀏覽器長期保留；頁面和 STL 用 ETag 檢查，沒變就不重傳；文字和 STL 以 gzip 傳送。
- 組裝圖的零件位置寫在 `public/assemblies.json`：`at` 是位置（mm）、`rot` 是角度、`apart` 是拆開時的位移。位置抄自各專案的組裝設計，**專案改了排列或尺寸，這裡要一起改**。零件改名或刪除時，頁面會列出缺少的零件。
- 縮圖由瀏覽器畫一次後存在本機，模型檔更新才重畫。
- `config.json` 的 `python` 可指定執行 `model-tasks.py` 的 Python（3.9 以上）。

## 任務顯示規則

- 選模型：顯示指定給該模型的任務，以及同資料夾裡沒有指定模型的任務。
- 點資料夾：顯示整個資料夾的任務。
- 「看全部」：顯示所有任務。

正式環境由 LaunchAgent `com.lotus.models-viewer` 執行。改 `server.mjs` 後要重新啟動；改 `public/` 只要重新整理網頁。

## Lumina 疊色

- `config.json` 的 `lumina`：`library` 是作品庫、`cache` 是縮圖快取、`output` 是 Lumina 的 `output/models`。全部只讀；資料庫先複製再開。
- 作品庫只有在 Lumina 按「在切片軟體開啟」時才會新增，這類有 3D 彩色預覽。只下載的列印檔從 `output` 收，並留一份在 `versions/prints/`，只有圖片。旁邊放同名的 `.glb` 就有 3D 預覽，放 `.gcode.3mf`（用 `slice.py 檔案.3mf --out versions/prints` 切）就有切片資訊，重啟後生效；`.json` 可加 `label`、`note`，網站上的範例就是這樣放的，刪掉同名檔案再重啟就會消失。

## 列印紀錄與自動更新

- 紀錄存在 `printlog/log.json`，照片在同一資料夾（不進 git）。照片上傳前會縮小並去掉拍攝位置。AI 用 `model-tasks prints` 讀，`model-tasks list` 也會列出最近一次不合用的模型。`MODELS_PRINTLOG` 可改位置，測試時用。
- 頁面每 20 秒檢查一次。正在看的模型不會自己換掉，會出現提示讓人選擇載入。「新」和「有新版」是這個瀏覽器還沒打開過的版本。

## 量尺寸、剖面、版本比較

- 畫面上的尺寸用 cm（模型檔本身是 mm；層高照切片軟體用 mm）。
- 量尺寸：點兩點得到距離，靠近角落或剖面邊線時會自動對準；第一點會顯示該處厚度。
- 剖面：切面靠畫出外殼的內側面來填滿，所以模型必須水密。
- 版本：伺服器每 5 分鐘和每次讀清單時檢查 STL，內容變了就壓縮存進 `versions/`（不進 git）。標示「從 git 重做」的是用舊提交重新匯出的，不是當時的原檔。`MODELS_VERSIONS` 可改位置，測試時用。
- `public/compare.js` 把表面切小後逐塊比對，誤差 0.02 mm 內算相同。
