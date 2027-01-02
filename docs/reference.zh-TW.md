# models-viewer 參考手冊

**繁體中文** | [English](reference.md) | [回到 README](../README.zh-TW.md)

## 檔案

- `cli.mjs`：一行指令（`npx`）的入口。找出裝了哪些程式、產生設定檔，再啟動伺服器。
- `mcp.mjs`：給 AI 用的部分（`models-viewer mcp`），見下面。
- `tasks.mjs`：讀寫任務、標記和列印紀錄，網頁、`model-tasks` 和 `mcp.mjs` 共用。
- `shot.mjs`、`shot-page.mjs`：給 AI 看的圖，由網頁在隱藏的 Chrome 裡拍。
- `server.mjs`：只聽本機的 Node 伺服器，掃描 `config.json` 裡的資料夾。
- `drops.mjs`、`convert.mjs`、`slices.mjs`：放自己檔案的資料夾。`convert.mjs` 是獨立執行的程式，把 3MF 轉成頁面能顯示的樣子；`slices.mjs` 讀列印資訊。
- `public/`：網頁。旋轉、尺寸、顏色、可收合資料夾、任務面板、列印資訊與下載。
- `examples/`：`--demo` 打開的範例專案，有自己的設定。
- `docs/record.mjs`：重新產生 README 的圖片。
- `server.json`：登記到 MCP Registry 用的資料，版本要和 `package.json` 相同。
- `names.json`：檔名對應的中文名稱、資料夾、英文名稱（`en`），以及 `test`（試印件）或 `old`（舊版）。
- `slice.py`：用 Bambu Studio 的官方設定切片，用法看 `--help`。預設印表機是 P3C，可用 `--printer` 更改。App 不在 `/Applications` 時，用 `config.json` 的 `bambuStudio` 指定。
- `model-tasks.mjs`：AI 寫入任務用的指令，用法看 `--help`。資料在 `tasks.jsonl`，不進 git。

repo 裡的 `names.json`、`tune.json`、`layouts/` 是作者自己專案的設定，可當範例，請換成你的。用 `npx` 啟動時不會用到它們。

## 用 npx 啟動時

- 啟動時會印出資料的位置：macOS 在 `~/Library/Application Support/models-viewer/`，Linux 在 `~/.local/share/models-viewer/`，Windows 在 `%LOCALAPPDATA%\models-viewer\`。每一組模型資料夾各自分開，`--demo` 用 `demo`。
- 裡面有 `tasks.jsonl`、`deleted.json`（回收區）、`marks/`、`versions/`、`printlog/`，還有一開始是空的 `names.json`、`tune.json`、`layouts/`，可以照下面的說明填。
- 裡面的 `config.json` 每次啟動都會重寫。
- 頁面跟著瀏覽器的語言。舊版的備份在清單顯示之後才做，所以大資料夾打開得比較快。
- 同一組資料夾再啟動一次，會打開已經在執行的頁面。

## 給 AI 用（MCP）

- `models-viewer mcp [資料夾 ...]` 用標準輸入和輸出跟 AI 的程式溝通。沒給資料夾就用啟動時所在的資料夾，`--demo` 用範例。
- 六個工具：`list_models`、`look_at_model`、`list_tasks`、`read_task` 只讀；`add_task`、`update_task` 會寫入任務清單。都不會改模型檔案。
- 這些資料夾的頁面已經打開時會直接用它；沒有的話，AI 的程式執行多久，頁面就開多久。每個資料夾固定用自己的埠號，連結不會變。
- 拍圖需要 Chrome 或 Chromium，找不到時用 `CHROME` 指定。沒有也能用其他功能。
- 在 Mac 上，每拍一次圖，Chrome 都會在 Dock 閃一下。Google 的 `chrome-headless-shell` 是沒有視窗的 Chrome，不會出現在 Dock，裝了就會優先使用：`npx @puppeteer/browsers install chrome-headless-shell@stable --path ~/.cache/puppeteer`（100 MB）。
- 支援 MCP 2026-07-28，以及 2024-11-05 之後的版本。
- 不用 MCP 時，clone 這個 repo 後用指令。`<資料位置>` 是啟動時印出的位置：

```sh
export MODEL_TASKS_FILE="<資料位置>/tasks.jsonl" MODELS_MARKS="<資料位置>/marks" MODELS_PRINTLOG="<資料位置>/printlog"
node model-tasks.mjs list       # 未完成的任務
node model-tasks.mjs show 1     # 一個任務和它的標記
node model-tasks.mjs log 1 --by Claude --type change --status review --text '線槽改成 12 mm'
node model-tasks.mjs shot lid                          # 拍網頁上的模型，用名稱找
node model-tasks.mjs shot path/to/lid.stl --cut x=12.5 # 任何 STL 檔，剖開來看；不用開著網頁
```

`shot` 會印出尺寸、體積、表面是否封閉，以及拍好的 PNG 圖片路徑。需要 `npm install` 和 Chrome，其他角度看 `shot --help`。網頁不在 port 8795 時，用 `MODELS_PORT` 指定。

## 用設定檔安裝

適合長期執行、用自己的設定。需要 Node.js 22.13 以上。組裝圖和調整尺寸需要 OpenSCAD。用 `slice.py` 切片需要 Bambu Studio 和 Python 3.12 以上，只支援 macOS。

```sh
npm install
cp config.example.json config.json   # 填入模型資料夾和網域
npm start                            # 預設 port 8795，可用 MODELS_PORT 更改
```

`config.json` 的 `skip` 是一份資料夾名稱清單，例如 `["examples"]`，不管在哪一層都會略過。改完要重新啟動。

`dropFolders` 可以指定放自己檔案的資料夾，見[下面](#放自己檔案的資料夾)。

`config.json` 有你的本機路徑和網域，已列在 `.gitignore`，不要提交。`tasks.jsonl`、`deleted.json`、`drops.json`、`versions/`、`printlog/`、`marks/` 也一樣。

這樣啟動時，頁面一開始是繁體中文，可以用搜尋旁的設定按鈕改成英文。

## 放自己檔案的資料夾

在 `config.json` 寫上一個或多個資料夾，放進去的 `.stl` 和 `.3mf` 就會自己出現在頁面上。預設沒有。

```json
"dropFolders": ["/path/to/我的模型"]
```

- 要寫完整路徑。寫成 `{ "dir": "/path/to/folder", "name": "下載" }` 可以讓群組用別的名稱。改完設定要重新啟動。資料夾還不存在也可以，建立後就會出現。
- 開著的頁面每 3 秒看一次，按「更新」會馬上看。檔案停止變動 1.5 秒後才會出現。隱藏檔、`~$…` 和沒下載完的檔案會略過，`skip` 裡的資料夾也是。
- 每個子資料夾是一個群組（`我的模型／玩具`）。顯示的名稱就是完整檔名，下載的就是原本的檔案。清單下面會寫資料夾在哪裡，旁邊的按鈕可以複製路徑。能打開頁面的人都看得到這個路徑。
- 3MF 會用耗材的顏色畫成 3D，每一盤都照檔案裡的位置擺放。切過片的會顯示時間、克數和耗材。
- 模型有手動塗的顏色、依高度換色、貼圖或漸層、負零件，或有自己耗材的修改器時，頁面改為顯示檔案裡的圖片，並寫明原因。檔案裡沒有圖片時，會畫出少了這些的 3D，也會寫明。耗材顏色支援 Bambu Studio 和 OrcaSlicer 的檔案，其他 3MF 用 3MF 標準裡的顏色。
- 上限：檔案 500 MB、解開後 800 MB、300 萬個三角形、64 種顏色、處理時間 2 分鐘。超過上限或壞掉的檔案會留在清單上並寫明原因，仍然可以下載。
- 在這些資料夾裡改檔名或搬移時，只要內容相同、原本的位置空了，任務、標記和列印紀錄就會跟著走，任務裡也會留一行說明。一個任務有好幾個模型時，全部搬到同一個資料夾才會跟著走。兩次檢查之間同時改了內容和檔名，就算新的模型。
- 內容相同的兩個檔案是兩個模型。
- 回收區和其他模型一樣。打開 `trashDays` 時，只會刪除檔案本身，以及刪完後已經空了的子資料夾。這個資料夾本身和其他種類的檔案一定會留著。在清空的位置再放檔案，算新的模型。
- 3MF 不保留舊版本。`model-tasks shot` 和 MCP 工具用檔名就能找到這些模型；只有圖片的 3MF 會給那張圖片，沒有尺寸。
- 哪個檔案是哪個模型，記在 `tasks.jsonl` 旁邊的 `drops.json`。轉換好的模型在 `versions/drops/`，可以刪除，會再做一次。

## 寫入與下載

- 模型檔案只會讀取，除非打開 `trashDays`（見下面「刪除模型」）。網頁可以新增任務、留言、改狀態，也可以把模型移到回收區。任務的內容記為「主人」（網站的使用者），寫入方式和 `model-tasks` 相同（`tasks.mjs`），和 AI 共用同一個鎖。
- 寫入只接受本站 `Origin` 的 JSON 請求。這不能代替登入驗證。
- 列印資訊讀自同專案的 `<STL 檔名>_*.gcode.3mf`；切片檔比 STL 舊時會提醒重新切片。同一個模型可以有多個切片檔（例如 1 件和 16 件）。
- `GET /api/models` 裡，模型的每個 `slices` 有 `filaments`：整個切片檔（所有盤加起來）每個顏色用幾克，例如 `[{ "type": "PLA", "color": "#00AE42", "grams": 45.49 }]`。同材質同顏色加在一起，`color` 是大寫的 `#RRGGBB`，`grams` 最多 2 位小數。切片檔沒寫，或有一部分讀不懂時，就沒有這個欄位。
- 模型在伺服器先轉成小檔（`mesh.mjs`，約為原本傳輸量的三分之一），以內容命名存在 `versions/mesh/`，瀏覽器永久保留。`three.js`、`app.js` 的網址帶內容碼，改了才會重抓。文字以 brotli 或 gzip 傳送，沒變就不重傳。
- `public/three.js` 是打包好的 three.js，只含頁面用到的部分。要多用一個 three 功能時，加到 `three-entry.js` 再執行 `npm run bundle`。
- 組裝圖的零件位置由伺服器直接讀專案的 OpenSCAD 設計檔，見下面「組裝圖同步」。零件改名或刪除時，頁面會列出缺少的零件。
- 縮圖由瀏覽器畫一次後存在本機，模型檔更新才重畫。

## 刪除模型

- 紅色的「刪除」在模型下方工具列的最後面，手機上是垃圾桶圖示；詳細資料的最下面也有同樣的按鈕。按了會先問一次，之後模型從清單消失，清單下面的「回收區」（一直都在）可以放回。任務、標記、列印紀錄和舊版都會保留，放回後照樣看得到。
- 回收區存在 `deleted.json`，和 `tasks.jsonl` 放在一起。它記的是模型的位置（專案資料夾和路徑），不是內容，所以重新匯出後仍然是刪除的。別的資料夾裡的同名模型不受影響；同一個專案的其他 worktree 裡的同一個檔案算同一個模型。
- 刪除組裝圖只會隱藏組裝圖，零件會留著。刪除零件後，組裝圖就不顯示那個零件。
- **預設不會刪除任何檔案。** `config.json` 的 `trashDays` 可以打開：設成 `"trashDays": 3`，放進回收區 3 天後就永久刪除檔案。不是大於 0 的數字都當作永不刪除。伺服器在啟動時和每小時檢查一次，每刪一個檔案就在記錄寫一行。
- 打開 `trashDays` 後，頁面會先列出哪些檔案會刪除、哪些因為別的模型還在用而留著、哪些找不到關聯而留著。會刪除的是：
  - 模型檔、它的切片檔、同資料夾同檔名的檔案（`.3mf`、`.step`、圖片、設計檔），頁面保留的舊版本，還有這些檔案放在 `archive` 資料夾裡的舊匯出檔（`stl/lid.stl` 對應 `archive/<任何名稱>/stl/lid.stl`）；
  - 寫明會輸出這個模型的設計檔，以及它引用的檔案，前提是沒有別的模型在用。回收區裡的模型也算在用，所以共用的檔案會跟著最後一個模型一起刪除。不屬於任何模型的設計檔或腳本，也會讓它引用或寫到的檔案留著：同專案的只在專案裡還有別的模型時算，別的專案的（只看 OpenSCAD）一直都算；
  - 你自己登記的檔案，見下一點。
- 這樣找不到的設計檔，可以登記在 `trashSources`：`{ "my-project/exports/lid.stl": ["my-project/cad/lid.scad"], "my-figure.3mf": "my-figure" }`。左邊是 STL 的 `專案/路徑`，或列印檔的檔名或系列名稱；右邊是一個檔案或資料夾，或一份清單，可以寫從模型資料夾開始的路徑或完整路徑。`versions/prints/` 裡的列印檔也可以改在它的 `.json` 寫 `sources`。模型資料夾以外的位置，要在 `trashFolders` 列出包含它的資料夾才會刪除。
- 列出的檔案改過、列出的資料夾多了檔案、硬碟沒接上，或檔案刪不掉時，什麼都不會刪除：模型留在回收區並寫明原因，伺服器之後再試。要接受這些變更，先放回再刪除一次。經由連結通到外面的檔案、模型資料夾本身、個人資料夾、整個硬碟和這個程式自己的資料夾，永遠不會刪除。
- 在 git 專案裡只刪除工作資料夾的檔案，不會提交。清單會標出哪些檔案在 git 裡，以及哪些儲存庫有別處沒有的內容。
- Lumina 作品庫裡的作品只會隱藏。`trashDays` 關著時放進回收區的模型永遠不會刪除檔案。

## 組裝圖同步

- `layouts/layouts.json` 列出每張組裝圖的零件：STL 檔名對應設計檔的 `part` 名稱（用來扣掉列印時的擺放方向）。
- `layouts/*.scad` 引入專案設計檔，把每個零件換成記號方塊；`layouts.mjs` 從 OpenSCAD 匯出的結構讀出位置，不計算形狀，也不改專案。
- 設計檔有變才重讀，下次讀清單就會更新。讀不到時保留上次的位置並在頁面提醒；設計新增了還沒對應的零件也會提醒。
- 只同步位置。零件形狀仍來自 STL，改設計後要重新匯出 STL。
- 色卡盒的設計檔沒有組裝圖，盒蓋位置照 `generate_swatch_box.py` 的公式，用 `swatch_box.scad` 的尺寸計算。兩個檔案的尺寸要一致。

## 標記給 AI 看

- 按「標記」後點模型，或切到「畫線」圈出範圍，寫一句要做什麼，再存成任務。一次最多 12 個標記。剖面、拆開和組裝圖上也能標。
- 每個標記記下零件、位置（模型檔自己的座標，mm）、表面方向和厚度，並附當時畫面的圖片，每個角度一張。
- AI 用 `model-tasks show <編號>` 讀位置和圖片路徑。網頁的任務裡按「在模型上看」，會回到標記時的角度、剖面、拆開狀態和姿勢。模型更新過會提醒位置可能不準。
- 還沒存的標記換模型不會消失，重新整理頁面才會。和舊版比較時不能標記，會先回到目前的模型。
- 資料存在 `marks/`（不進 git）。`MODELS_MARKS` 可改位置，測試時用。

## 設定

- 搜尋旁的設定按鈕可以改語言和尺寸單位，只存在目前的瀏覽器。改了之後頁面會重新載入，有沒存的標記或文字會先問。
- 每個可列印零件各自記一種預覽顏色，存在這個瀏覽器。舊的單一顏色仍當作還沒自訂的模型的預設。組裝圖裡每個零件用自己的顏色，深淺仍用來分辨零件；點選零件後色盤只改那一件，沒點選時改整張組裝圖的零件。手辦和疊色預覽維持原本的顏色。
- 「恢復預設」清掉語言、單位、各模型顏色和展開的選單；「清除暫存」清掉縮圖和試調的尺寸。兩者都不會動到伺服器上的資料。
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

先用 `npm install` 裝開發用的套件。測試會用到 OpenSCAD 和 Chrome，位置可用 `MODELS_OPENSCAD`、`CHROME` 指定。

`npm test` 會在暫存資料夾開一份假的網站，檢查伺服器、模型轉檔、組裝同步，並用隱藏的 Chrome 操作網頁（含手機版面），不會動到正式資料。執行一次 `git config core.hooksPath .githooks` 後，每次 push 前會自動測試。

## 快速鍵

↑↓ 換模型、1–5 視角、0 回到預設視角、M 量尺寸、N 標記、S 剖面、A 拆開、P 姿勢、T 扭動、R 更新、/ 搜尋。雙擊組裝圖的零件會打開它，雙擊其他地方回到預設視角。

## 任務顯示規則

- 選模型：顯示指定給該模型的任務，以及同資料夾裡沒有指定模型的任務。
- 點資料夾：顯示整個資料夾的任務。
- 「看全部」：顯示所有任務。
- 手辦的任務用 `--model <series>` 指定是哪一個。
- `--next` 是給使用者看的一句白話，顯示在標題下面；AI 寫的細節收在「詳細紀錄」裡。改狀態時要給新的一句。
- `--ask` 讓任務帶一張尺寸表格，在網頁上填，用 `model-tasks list` 讀。沒有指定資料夾的任務到處都會顯示。
- 「還不能印」：`model-tasks log <編號> … --hold '<模型>=<原因>'` 會在清單和下載按鈕上方標出來，`--ready <模型>` 或任務改成完成就取消。

## 更新程式

改 `server.mjs`、`mesh.mjs`、`layouts.mjs`、`tune.mjs`、`tasks.mjs`、`trash.mjs`、`drops.mjs`、`slices.mjs` 或 `zip.mjs` 後要重新啟動；改了 `convert.mjs` 做出來的東西時，也要把它的 `MADE` 加 1，才會重做；改 `public/` 或 `layouts/` 不用。`package.json` 的 `start` 帶有省記憶體的參數，用 launchd 等背景服務執行時請用同一組。

## Lumina 疊色

- `config.json` 的 `lumina`：`library` 是作品庫、`cache` 是縮圖快取、`output` 是 Lumina 的 `output/models`。全部只讀；資料庫先複製再開。
- 作品庫只有在 Lumina 按「在切片軟體開啟」時才會新增，這類有 3D 彩色預覽。只下載的列印檔從 `output` 收，並留一份在 `versions/prints/`，只有圖片。旁邊放同名的 `.glb` 就有 3D 預覽，放 `.gcode.3mf`（用 `slice.py 檔案.3mf --out versions/prints` 切）就有切片資訊，重啟後生效；`.json` 可加 `label`、`note`，網站上的範例就是這樣放的，刪掉同名檔案再重啟就會消失。

## 手辦

- 和疊色範例放在同一個地方：`versions/prints/<3MF 的 sha256>` 加 `.3mf`、`.glb`、`.png`、`.json`，不進 git（別人的作品不可散布）。
- `.json` 用 `title: "手辦"`、`figure: true`、`source`、`series`（哪一個手辦，同名的收在「手辦」裡的同一個資料夾）、`label`、`note`、`colors`、`steps`（列印步驟，一行一步）、`plates`（每盤的 `name` 和 `seconds`，知道的話再加 `filaments`：每個顏色的克數，格式和 `slices` 的一樣；有 `plates` 才顯示列印進度）、`view`（打開時的視角，例如 `above`）。顏色在 GLB 裡，不跟網站的顏色變；GLB 沒有法線時頁面會自己算。
- 要能「拆開」，GLB 裡每個零件各一個 mesh：`name` 是點零件時顯示的名稱，`extras.apart` 是拆開時移動的距離 `[x, y, z]`（mm，Z 朝上）。
- 關節會動的手辦，在 GLB 最外層的 `extras` 放 `joints`（和 `poses`），頁面才會出現「扭動」和「姿勢」：
  - `joints`：`{ "左前大腿": { "on": "掛在哪個關節", "at": [x, y, z], "turns": [{ "name": "前後擺", "axis": [1, 0, 0], "min": -45, "max": 45 }] } }`。沒寫 `on` 就是掛在身體上。`turns` 從外層寫到內層，角度用度，`min` 和 `max` 要是實物真的能轉的範圍。球頭加 `"round": true`，前兩個方向共用一個圓形範圍。一格一格轉的關節，在那個方向加 `"step": 9`。
    - 球頭的範圍不是圓的，就加上量出來的 `room`：`[[第三個方向的角度, [前兩個方向的中心], [從中心往四周各能轉多遠]], …]`。四周平均分，24 個數字就是每 15° 一個，從第一個方向的正向開始，往第二個方向的正向數。中間的角度頁面會自己補。
  - `chains`：管線這類一節一節、兩端接在不同零件上的東西。`{ "左管線": { "from": { "on": "左管線座", "at": [x, y, z] }, "to": { "on": "頭", "at": [x, y, z] }, "axis": [1, 0, 0], "hinges": [[x, y, z], …], "min": -6, "max": 11 } }`。`hinges` 從頭寫到尾，每個接點都繞 `axis` 彎一樣多；`min`、`max` 是接點能再彎幾度（從檔案裡的樣子算起），`min` 是拉直。它的 mesh 用 `extras.chain` 寫名稱，每一節是一個 primitive，用 `extras.link` 從 0 編號。
  - `poses`：`{ "走路": { "turned": { "左前大腿": [20] }, "body": [12 個數字] } }`。`body` 是身體位置的 3×4 矩陣，一列一列寫，可以不寫。
  - 每個 mesh 用 `extras.joint` 寫它跟著哪個關節，沒寫就跟著身體；`"still": true` 的零件（例如底座）不動。
- 列印進度打的勾存在 `printlog/plates.json`，用 3MF 的 sha256 當鍵。換新的 3MF 會從零開始；盤沒變的話，重啟前把鍵改成新的 sha256。
- 只換 GLB 時，把 `.json` 的 `at` 改成現在的時間（毫秒）再重啟，瀏覽器才會重新下載。

## 列印紀錄與更新

- 紀錄存在 `printlog/log.json`，照片在同一資料夾（不進 git）。照片上傳前會縮小並去掉拍攝位置。AI 用 `model-tasks prints` 讀，`model-tasks list` 也會列出最近一次不合用的模型。`MODELS_PRINTLOG` 可改位置，測試時用。
- 除了[放自己檔案的資料夾](#放自己檔案的資料夾)，頁面不會自己更新，按搜尋旁的「更新」才會重抓模型、任務和正在看的模型。「新」和「有新版」是這個瀏覽器還沒打開過的版本。

## 量尺寸、扭動、剖面、版本比較

- 畫面上的尺寸預設用 cm，可在設定更改（模型檔本身是 mm）。
- 量尺寸：點兩點得到距離，靠近角落或剖面邊線時會自動對準；第一點會顯示該處厚度。
- 扭動：拖零件會轉它的關節，轉到底就停；想精準就用滑桿。零件互相穿過時變紅並提醒，表示實物轉不到那裡；相鄰關節的零件本來就接在一起，不檢查。管線會跟著彎，不夠長時也變紅提醒，但不檢查它有沒有碰到別的零件。計算都在 `public/twist.js`。
- 剖面：切面靠畫出外殼的內側面來填滿，所以模型必須水密。
- 版本：伺服器每 5 分鐘和每次讀清單時檢查 STL，內容變了就壓縮存進 `versions/`（不進 git）。標示「從 git 重做」的是用舊提交重新匯出的，不是當時的原檔。`MODELS_VERSIONS` 可改位置，測試時用。
- `public/compare.js` 把表面切小後逐塊比對，誤差 0.02 mm 內算相同。
