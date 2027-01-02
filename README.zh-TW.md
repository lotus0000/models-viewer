# models-viewer

**繁體中文** | [English](README.md)

在 3D 模型上圈出要改的地方，AI 就知道確切的位置。

![在手機架的線槽上畫圈，寫下「太窄」；AI 拿到座標和圖片；改好之後，頁面用紅色標出被移除的部分。](https://raw.githubusercontent.com/lotus0000/models-viewer/main/docs/images/demo.gif)

models-viewer 在瀏覽器裡顯示你 3D 列印專案的 STL，程式在你自己的電腦上執行。

## 先試試看

需要 Node.js 22.13 以上，不用寫設定檔：

```sh
npx models-viewer --demo          # 打開範例：一個手機架
npx models-viewer ~/my-models     # 打開一個資料夾裡的 STL
```

模型檔只會讀取，不會更動。用模型下方的紅色「刪除」按鈕刪除模型也一樣：只是不再顯示，可以從回收區放回。任務、標記、舊版和列印紀錄存在系統的應用程式資料夾，啟動時會印出位置。範例會先複製一份到那裡，可以放心修改。

只看模型的話，不用再裝別的程式。有些功能需要：

| 想要 | 請安裝 |
|---|---|
| 讓 AI 看到模型 | Chrome 或 Chromium |
| 調整尺寸、更新組裝圖 | [OpenSCAD](https://openscad.org) |
| 用指令切片（只支援 macOS） | Python 3.12 以上和 [Bambu Studio](https://bambulab.com/download/studio) |

## 可以做什麼

- **標記**：在模型上點位置或畫圈，存成任務交給 AI。
- **比較版本**：程式執行時看到檔案變了（按「更新」時，或每 5 分鐘）就會留一份，可以對照新舊差異。
- **看細節**：量尺寸、切剖面，或把組裝圖拆開來看。
- **調整尺寸**：拉滑桿就用專案的 OpenSCAD 設計重做零件，並下載新的 STL。
- **準備列印**：看切片檔的時間和用料，記下每次印出來的結果。
- **照習慣使用**：繁體中文或英文，mm、cm 或 m，電腦和手機版面都有。

<p>
<img src="https://raw.githubusercontent.com/lotus0000/models-viewer/main/docs/images/assembly.png" width="32%" alt="拆開的手機架，共兩個零件">
<img src="https://raw.githubusercontent.com/lotus0000/models-viewer/main/docs/images/section.png" width="32%" alt="手機架的剖面">
<img src="https://raw.githubusercontent.com/lotus0000/models-viewer/main/docs/images/sizes.png" width="32%" alt="調整線槽寬度和托架高度的滑桿">
</p>

## 和 AI 一起用

把 models-viewer 加進你的 AI，加一次就好，後面是放模型的資料夾：

```sh
claude mcp add models-viewer -- npx -y models-viewer mcp ~/my-models   # Claude Code
codex mcp add models-viewer -- npx -y models-viewer mcp ~/my-models    # Codex
```

Cursor 和其他用 `mcpServers` 設定檔的程式（例如 `~/.cursor/mcp.json`）：

```json
{ "mcpServers": { "models-viewer": { "command": "npx", "args": ["-y", "models-viewer", "mcp", "/放模型的資料夾"] } } }
```

接著就能問，例如：「我在手機架上標了什麼？線槽現在夠寬嗎？」想先用範例試試，把資料夾換成 `--demo`。

AI 可以：

- 列出模型，讀你的任務，拿到你標記的確切位置和圖片；
- 從各個方向看模型、切開看裡面、放大看一個位置，並和上一版比較；
- 新增任務，改好設計、重新匯出 STL 之後回報進度。

![AI 拿到的圖：同一比例的六個方向，加上一個斜角](https://raw.githubusercontent.com/lotus0000/models-viewer/main/docs/shot.png)

AI 會給你頁面的連結。AI 的程式開著，頁面就開著；你也可以自己執行 `models-viewer`。AI 不會透過 models-viewer 更動模型檔，改設計用的是它自己的工具。

不用 MCP 的話，`model-tasks` 指令也能讀寫同一份任務，說明見[詳細文件](docs/reference.zh-TW.md#給-ai-用mcp)。

## 限制

- **程式沒有登入功能。** 它只監聽 `127.0.0.1`。要從外面連線，請放在會驗證登入的反向代理後面，不要直接對外開放。
- 在 macOS 和 Linux 上測過。Windows 由 GitHub 執行一部分自動測試，都有通過。
- 顯示 STL。3MF 只有放在[自己指定的資料夾](docs/reference.zh-TW.md#放自己檔案的資料夾)裡才會連同顏色一起顯示，這要用設定檔。調整尺寸和組裝圖只支援 OpenSCAD 設計，每個專案要寫一小份設定。
- 動手改模型的是 AI，頁面本身不會修改模型檔。頁面可以刪除模型：模型會移到回收區，檔案留在原地。只有用自己的設定檔執行伺服器並打開 `trashDays` 時，才會在那個天數後永久刪除檔案，見[參考文件](docs/reference.zh-TW.md#刪除模型)。

其他功能，例如組裝圖、可調尺寸、會動的手辦、長期執行，請看[參考手冊](docs/reference.zh-TW.md)。

## 授權

[MIT](LICENSE)。`public/three.js` 內含 [three.js](https://github.com/mrdoob/three.js)，同為 MIT 授權，版權屬於 three.js 作者。
