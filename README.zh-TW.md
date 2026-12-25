# models-viewer

**繁體中文** | [English](README.md)

在 3D 模型上圈出要改的地方，AI 就知道確切的位置。

![在手機架的線槽上畫圈，寫下「太窄」；AI 拿到座標和圖片；改好之後，頁面用紅色標出被移除的部分。](docs/images/demo.gif)

models-viewer 在瀏覽器裡顯示你 3D 列印專案的 STL，程式在你自己的電腦上執行。

## 先試試看

需要 Node.js 22 以上和 git，不用寫設定檔：

```sh
npx github:lotus0000/models-viewer --demo          # 打開範例：一個手機架
npx github:lotus0000/models-viewer ~/my-models     # 打開一個資料夾裡的 STL
```

模型檔只會讀取，不會更動。任務、標記、舊版和列印紀錄存在系統的應用程式資料夾，啟動時會印出位置。範例會先複製一份到那裡，可以放心修改。

只看模型的話，不用再裝別的程式。有些功能需要：

| 想要 | 請安裝 |
|---|---|
| 儲存任務和標記 | Python 3.12 以上 |
| 調整尺寸、更新組裝圖 | [OpenSCAD](https://openscad.org) |
| 用指令切片（只支援 macOS） | Python 3 和 [Bambu Studio](https://bambulab.com/download/studio) |

## 可以做什麼

- **標記**：在模型上點位置或畫圈，存成任務交給 AI。
- **比較版本**：程式執行時看到檔案變了（按「更新」時，或每 5 分鐘）就會留一份，可以對照新舊差異。
- **看細節**：量尺寸、切剖面，或把組裝圖拆開來看。
- **調整尺寸**：拉滑桿就用專案的 OpenSCAD 設計重做零件，並下載新的 STL。
- **準備列印**：看切片檔的時間和用料，記下每次印出來的結果。
- **照習慣使用**：繁體中文或英文，mm、cm 或 m，電腦和手機版面都有。

<p>
<img src="docs/images/assembly.png" width="32%" alt="拆開的手機架，共兩個零件">
<img src="docs/images/section.png" width="32%" alt="手機架的剖面">
<img src="docs/images/sizes.png" width="32%" alt="調整線槽寬度和托架高度的滑桿">
</p>

## 和 AI 一起用

只要 AI 能在你的電腦上執行指令，就能讀任務。先 clone 這個 repo，再把啟動時印出的資料位置（`Data` 那一行）告訴 AI：

```sh
export MODEL_TASKS_FILE="<資料位置>/tasks.jsonl" MODELS_MARKS="<資料位置>/marks" MODELS_PRINTLOG="<資料位置>/printlog"
python3 model-tasks.py list       # 未完成的任務
python3 model-tasks.py show 1     # 一個任務和它的標記
python3 model-tasks.py log 1 --by Claude --type change --status review --text '線槽改成 12 mm'
```

每個標記都有零件名稱、位置（STL 檔自己的座標，單位 mm）、表面方向、該處厚度和一張圖片。AI 改好設計、重新匯出 STL 之後，在頁面按「更新」，就能看新版並和舊版比較。

## 限制

- **程式沒有登入功能。** 它只監聽 `127.0.0.1`。要從外面連線，請放在會驗證登入的反向代理後面，不要直接對外開放。
- 在 macOS 和 Linux 上測過。Windows 還沒有人測過，而且目前不能儲存任務和標記。
- 只顯示 STL。調整尺寸和組裝圖只支援 OpenSCAD 設計，每個專案要寫一小份設定。
- 動手改模型的是 AI，頁面本身不會寫入你的模型檔。

其他功能，例如組裝圖、可調尺寸、會動的手辦、長期執行，請看[參考手冊](docs/reference.zh-TW.md)。

## 授權

[MIT](LICENSE)。`public/three.js` 內含 [three.js](https://github.com/mrdoob/three.js)，同為 MIT 授權，版權屬於 three.js 作者。
