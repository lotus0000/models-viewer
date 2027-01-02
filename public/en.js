// English for the page. Keys are the Chinese in the code; {n|mark|marks} picks one or many.
export const words = {
  // index.html
  "我的 3D 模型": "My 3D models", "搜尋模型或專案": "Search", "更新": "Refresh", "設定": "Settings", "載入中…": "Loading…", "任務": "Tasks",
  "剖面位置": "Section position", "左右": "Left–right", "前後": "Front–back", "上下": "Up–down", "換邊": "Flip", "模型顏色": "Model colour",
  "視角": "Views", "斜角": "Angled", "上面": "Top", "下面": "Bottom", "正面": "Front", "側面": "Side", "任務的標記": "Marks of the task",
  "標記": "Mark", "點位置": "Point", "畫線": "Draw", "復原": "Undo", "要 AI 做什麼": "What should the AI do", "要 AI 做什麼？例如：1 太薄，2 加圓角": "E.g. 1 too thin, 2 rounder", "存成任務": "Save as task",
  "量尺寸": "Measure", "剖面": "Section", "拆開": "Explode", "姿勢": "Pose", "姿勢：{name}": "Pose: {name}", "自訂": "custom", "扭動": "Twist", "拖曳零件，它的關節就會跟著轉": "Drag a part and its joint turns with it", "轉回原位": "Reset", "（到底）": " (end)", "身體": "Body",
  "{a}碰到{b}，實物轉不到這裡": "{a} runs into {b}; the real one cannot turn this far", "{a}拉緊了，實物轉不到這裡": "{a} is pulled tight; the real one cannot turn this far", "（還有 {n} 處）": " (and {n} more {n|place|places})", "顏色": "Colour", "列印紀錄": "Print records", "快速鍵 {key}": "Shortcut {key}",
  // settings
  "關閉": "Close", "語言": "Language", "尺寸單位": "Units", "公釐 mm": "Millimetres (mm)", "公分 cm": "Centimetres (cm)", "公尺 m": "Metres (m)",
  "層高和「調整尺寸」固定用 mm，和切片軟體、設計檔一致。": "Layer height and “Adjust size” always use mm, like slicers and the design files.",
  "重置": "Reset", "恢復預設": "Restore defaults", "語言、單位、各模型顏色和展開的選單": "Language, units, each model's colour and open menus", "清除暫存": "Clear cache", "縮圖和上次試調的尺寸，縮圖會自動重畫": "Thumbnails and the last sizes you tried. Thumbnails are drawn again.",
  "設定只存在這個瀏覽器。重置不會動到模型、任務、標記和列印紀錄。": "Settings are kept in this browser only. Resetting never touches models, tasks, marks or print records.",
  "還沒存的標記和文字會不見，要繼續嗎？": "Unsaved marks and text will be lost. Continue?",
  // colours
  "藍": "Blue", "白": "White", "灰": "Grey", "黑": "Black", "紅": "Red", "橘": "Orange", "黃": "Yellow", "綠": "Green", "紫": "Purple", "粉": "Pink", "自訂顏色": "Custom colour",
  // details of a model
  "{h} 小時 {m} 分": "{h} h {m} min", "{m} 分": "{m} min", "還沒有切片檔，無法估計列印時間": "Not sliced yet, so there is no print time", "。": ". ", "{n} 件：": "{n} {n|copy|copies}: ", "列印約 {time}": "Prints in about {time}",
  "{n} 層壁": "{n} {n|wall|walls}", "{n} 層底": "{n} bottom {n|layer|layers}", "層高 {n} mm": "{n} mm layers", "要支撐": "supports", "免支撐": "no supports", "切片檔比模型舊，請重新切片再印": "The sliced file is older than the model. Slice again before printing.",
  "下載列印檔": "Download print file", "下載切片檔": "Download sliced file", "下載舊切片檔": "Download old sliced file", "（{n} 件）": " ({n} {n|copy|copies})", "下載 STL": "Download STL",
  "長": "Length", "寬": "Width", "高": "Height", "載入 {name}…": "Loading {name}…", "打不開 {name}：{why}": "Could not open {name}: {why}", "{n} 種耗材": "{n} {n|filament|filaments}", "換色 {n} 次": "{n} colour {n|change|changes}",
  "這件作品沒有 3D 預覽，只顯示圖片": "This work has no 3D preview, only a picture", "列印步驟": "Print steps", "打開這個零件": "Open this part", "點畫面上的零件看名稱，點下面的按鈕打開零件": "Click a part in the view for its name, or a button below to open it",
  "按「拆開」看零件怎麼接，點零件看名稱和在第幾盤": "Press Explode to see how the parts join. Click a part for its name and plate.", "按「扭動」再拖零件，關節會跟著轉；按「姿勢」換成擺好的姿勢": "Press Twist and drag a part to turn its joint. Pose shows ready-made poses.",
  "缺少 {n} 種零件：{names}": "{n} {n|part is|parts are} missing: {names}", "、": ", ", "試印件": "Test prints", "舊版": "Old versions", "組裝圖": "Assembly",
  // files that somebody put in the drop folder
  "把 STL 或 3MF 放進這個資料夾，就會出現在上面：": "Put STL or 3MF files in this folder, and they appear above:", "複製": "Copy", "複製資料夾位置": "Copy the folder's path", "已複製": "Copied", "已選取": "Selected", "找不到這個資料夾": "This folder does not exist", "讀不到這個資料夾": "This folder cannot be read", "有 {n} 個檔案讀不到": "{n} {n|file|files} cannot be read",
  "下載 3MF": "Download 3MF", "正在準備 3D 畫面，好了會自己出現": "Getting the 3D view ready. It appears by itself.", "{why}，所以這裡顯示檔案裡的圖片，不是 3D": "{why}, so this is the picture in the file and not a 3D view", "{why}，檔案裡也沒有圖片可以顯示": "{why}, and there is no picture in the file to show", "{why}，畫不出來": "{why}, so it cannot be drawn",
  "{what}，這裡的 3D 沒有畫出來": "{what}; the 3D view here leaves that out", "這是疊色，畫面是預測的成品顏色": "Colours made of thin layers: this is how the print is expected to look", "這是疊色，但檔案裡沒有圖片，所以畫面是線材原色，不是成品顏色": "Colours made of thin layers, but there is no picture in the file, so this shows the filaments' own colours and not those of the print",
  "檔案裡有 {n} 盤": "{n} plates in this file", "檔案裡有 {n} 盤，圖片是第一盤": "{n} plates in this file; the picture shows the first",
  // errors
  "檔案已更新或不存在，請按「更新」": "The file changed or is gone. Press Refresh.", "伺服器錯誤 {n}": "Server error {n}", "伺服器錯誤": "Server error", "模型是空的": "The model is empty", "檔案已不存在，請重新整理": "The file is gone. Reload the page.", "預覽檔格式不對": "The preview file is not in the right format",
  "連線失敗，登入可能已過期，請重新整理": "No connection. Your login may have expired; reload the page.", "連線失敗，請重新整理": "No connection. Reload the page.", "連線失敗，登入可能已過期，請重新載入頁面": "No connection. Your login may have expired; reload the page.", "無法載入清單，請重新整理（登入可能已過期）": "Could not load the list. Reload the page (your login may have expired).",
  // measuring
  "點模型上的第一點": "Click the first point on the model", "這裡厚 {size}。": "{size} thick here. ", "再點第二點量距離": "Click a second point for the distance", "距離 {size}（左右 {x}、前後 {y}、上下 {z}）": "Distance {size} (left–right {x}, front–back {y}, up–down {z})",
  // comparing and trying sizes
  "差異": "Differences", "只看新版": "New only", "只看舊版": "Old only", "形狀沒有差異": "The shapes are the same", "綠色：新版才有的表面，紅色：已移除的表面": "Green: only in the new version. Red: removed.",
  "只看調整後": "Adjusted only", "只看原本": "Original only", "和原本一樣": "Same as the original", "綠色：調整後才有的表面，紅色：已移除的表面": "Green: only after adjusting. Red: removed.",
  "比較中…": "Comparing…", "產生中…": "Making it…", "外框尺寸沒變": "Outer size unchanged", "外框 {old} → {now}": "Outer size {old} → {now}", "體積 {old} → {now} cm³（{change}%）": "Volume {old} → {now} cm³ ({change}%)", "無法比較：{why}": "Could not compare: {why}",
  "原本 {size}。{hint}": "Originally {size}. {hint}", "下載調整後的 STL": "Download adjusted STL", "回到原本": "Back to original", "調整尺寸": "Adjust size", "套用上次的數字": "Use the last numbers",
  "還沒有舊版可比較，之後有更新會自動保留": "No earlier version to compare yet. Future changes are kept.", "和舊版比較…": "Compare with an earlier version…", "{time} 的版本": "Version of {time}", "（{note}）": " ({note})", "和舊版比較": "Compare with an earlier version",
  // list
  "有新版": "Updated", "新": "New", "切片過期": "Slice again", "還不能印": "Don't print yet",
  "填尺寸": "Enter the size", "已填 {size}，等 AI 改模型": "{size} entered; an AI still has to change the model", "選一個": "Choose", "儲存尺寸": "Save sizes", "還差 {n} 個": "{n} to go", "詳細紀錄（給 AI 看）": "Details (for the AIs)",
  "列印進度": "Progress", "{n}／{all} 盤": "{n}/{all} plates", "已印 {plates}，還剩約 {time}": "{plates} printed, about {time} to go", "全部印好了": "All printed", "第 {n} 盤": "Plate {n}", "{n} 件": "{n} {n|part|parts}", "找不到符合的模型": "No models match", "沒有 STL 模型": "There are no STL models",
  "這個模型的檔案已移除或搬走": "This model's file was removed or moved", "這個模型有新版": "This model has a new version", "載入": "Load", "更新中…": "Refreshing…", "已更新": "Refreshed", "更新失敗": "Refresh failed",
  // tasks
  "進行中": "Doing", "待 review": "To review", "待辦": "To do", "完成": "Done", "新增": "Add", "修改": "Change", "備註": "Note", "沒有儲存：{why}": "Not saved: {why}", "寫意見（可留空，只改狀態）": "Comment (may stay empty to change only the status)", "意見": "Comment",
  "維持「{status}」": "Keep “{status}”", "改成「{status}」": "Change to “{status}”", "狀態": "Status", "儲存": "Save", "要做什麼？": "What needs doing?", "任務標題": "Task title", "說明（可留空）": "Details (optional)", "說明": "Details",
  "加到：{where}": "Add to: {where}", "（整個資料夾）": " (whole folder)", "新增任務": "Add task", "任務 {n}": "Tasks {n}", "全部任務": "All tasks", "取消": "Cancel", "只看選取的": "Selected only", "看全部": "Show all", "沒有未完成的任務": "No open tasks", "已完成": "Done", "任務（讀取失敗）": "Tasks (could not load)", "主人": "Owner",
  // print records
  "合用": "Fits", "要調整": "Needs changes", "失敗": "Failed", "列印紀錄（{n}）": "Print records ({n})", "最近一次：{result}": "Latest: {result}", "（印的是舊版）": " (an older version)", "「{name}」打不開，請用 JPG 或 PNG": "Could not open “{name}”. Use JPG or PNG.", "結果如何？": "How did it turn out?", "結果": "Result",
  "備註，例如用了什麼材料、哪裡太緊（可留空）": "Notes, such as the material used or what was too tight (optional)", "照片，最多 4 張": "Photos, up to 4", "照片（最多 4 張）": "Photos (up to 4)", "一次最多 4 張照片": "At most 4 photos at a time", "列印紀錄｜{name}": "Print records | {name}",
  "刪除": "Delete", "刪除這筆紀錄和照片？": "Delete this record and its photos?", "沒有刪除：{why}": "Not deleted: {why}", " · 舊版模型": " · older version", "列印照片": "Photo of the print", "還沒有紀錄": "No records yet",
  // deleting
  "刪除這個模型": "Delete this model", "刪除這張組裝圖": "Delete this assembly", "把「{name}」移到回收區？": "Move “{name}” to the recycle bin?", "{n} 個舊版會一起移過去。": "{n} old {n|version goes|versions go} with it.",
  "檔案不會刪除，隨時可以放回。": "The file is not deleted. You can put it back at any time.", "零件會留著，隨時可以放回。": "The parts stay. You can put it back at any time.", "移到回收區": "Move to recycle bin", "已移到回收區：{name}": "Moved to the recycle bin: {name}", "放回": "Put back", "沒有放回：{why}": "Not put back: {why}",
  "{n} 天後，下面列的檔案會從電腦永久刪除。在那之前可以放回。": "After {n} {n|day|days} the files listed below are deleted from the computer for good. Until then you can put the model back.",
  "會刪除": "Will be deleted", "先留著，別的模型還在用": "Stays for now: other models use it", "沒有關聯，會留著": "Not linked, stays", "變空的資料夾": "folder that becomes empty", "整個資料夾，{n} 個檔案": "whole folder, {n} {n|file|files}", "{n} 個檔案": "{n} {n|file|files}", "還有在用的：{names}": "used by: {names}", "（還有 {n} 個）": " (and {n} more)",
  "git 裡有": "saved in git", "git 裡沒有這個內容": "this content is not saved in git", "唯一一份": "only copy",
  "回收區": "Recycle bin", "回收區（{n}）": "Recycle bin ({n})", "回收區是空的。刪除的模型會先放在這裡，可以放回。": "The recycle bin is empty. Deleted models come here first, and you can put them back.", "放了 {n} 天後，檔案才會永久刪除。": "Their files are deleted for good only after {n} {n|day|days} here.", "看回收區": "Open recycle bin", "{time} 刪除": "Deleted {time}", "連同 {n} 個舊版": "with {n} old {n|version|versions}", "檔案目前不在原來的地方": "The file is not where it was",
  "時間到了，檔案即將永久刪除": "Time is up: the files are about to be deleted for good", "{d} 天 {h} 小時後永久刪除檔案": "Files deleted for good in {d} {d|day|days} {h} h", "{h} 小時後永久刪除檔案": "Files deleted for good in {h} h",
  "已刪除的零件沒有顯示：{names}": "Deleted parts, not shown: {names}", "已刪除的模型的任務": "Tasks of deleted models", "模型在回收區，放回後才能在模型上看": "The model is in the recycle bin. Put it back to see the marks on it.", "模型已經永久刪除": "The model was deleted for good", "這個模型在回收區": "This model is in the recycle bin",
  // marks
  "最多 {n} 個標記，請先存成任務": "At most {n} marks. Save them as a task first.", "標記（{n}）": "Mark ({n})", "{n} 個標記": "{n} {n|mark|marks}", "拖曳圈出要改的地方": "Drag around what to change", "點要改的地方": "Click what to change", "儲存中…": "Saving…",
  "已存成任務，AI 看得到標記和圖片": "Saved as a task. The AIs can see the marks and pictures.", "看任務": "Show task", "標記的圖片": "Picture of the marks", "在模型上看": "Show on model", "找不到這份標記": "These marks are missing", "這個模型已移除或搬走": "This model was removed or moved",
  "模型已更新，位置可能不準": "The model has changed, so positions may be off", "看標記 {n}": "Show mark {n}",
};
// What the server sends. {x} stands for the part that changes.
export const server = {
  "自己放的檔案": "Your own files", "檔案太大或太複雜": "The file is too big or too complex", "檔案壞了或不完整": "The file is damaged or not complete", "檔案讀到一半失敗": "Reading the file failed halfway", "檔案裡沒有 3D 形狀": "There are no 3D shapes in the file", "顏色太多": "There are too many colours", "檔案裡有好幾盤疊色": "There are several plates with colours made of thin layers",
  "顏色會隨高度改變": "The colour changes with the height", "模型上有手動塗的顏色": "Colours are painted on the model", "模型用漸層或貼圖上色": "The model is coloured with gradients or images", "有這裡畫不出來的形狀": "Some shapes are of a kind that cannot be drawn here", "有用來挖空的零件": "Some parts cut a hole into others", "有只換部分顏色的範圍": "Some areas have another colour",
  "檔案改了名字或位置：{x}": "The file has another name or place: {x}", "檔案正在更新，請稍後再試": "The file is being replaced. Try again shortly.",
  "專案": "Project", "Orca：{x}": "Orca: {x}", "Lumina 作品庫": "Lumina library", "Lumina 範例": "Lumina sample", "Lumina 下載": "Lumina download", "Lumina 疊色": "Lumina layered colours", "手辦": "Figures", "疊色 {x}": "Layered print {x}", "範例：{x}": "Sample: {x}", "從 git 重做": "rebuilt from git", "主人": "Owner",
  "設計檔有 {x} 個零件還沒對應到模型，沒有顯示": "Parts in the design with no matching model, not shown: {x}", "讀不到設計檔的排列，目前是上次的位置": "Could not read the design's layout. These are the last known positions.",
  "要在這裡調整尺寸，請安裝 OpenSCAD（openscad.org），再重新啟動": "To adjust sizes here, install OpenSCAD (openscad.org) and start again", "要切片，請安裝 Bambu Studio": "To slice it, install Bambu Studio", "沒有安裝 OpenSCAD，零件排列不會跟著設計檔更新": "OpenSCAD is not installed, so the layout does not follow the design file",
  "請選結果": "Choose a result", "一次最多 4 張照片": "At most 4 photos at a time", "照片格式不正確": "The photo format is not supported", "找不到這筆紀錄，可能已刪除": "This record is missing. It may have been deleted.", "狀態不正確": "Unknown status", "「{x}」要填大於 0 的數字，最多兩位小數": "“{x}” needs a number above 0, with at most two decimals", "選項不正確": "That choice is not on the list", "沒有新的尺寸": "There are no new sizes", "沒有這一盤": "There is no such plate", "請輸入內容": "Write something first", "請輸入標題": "Enter a title",
  "請寫一句要做什麼": "Write what should be done", "標記要有 1 到 12 個": "There must be 1 to 12 marks", "圖片格式不正確": "The picture format is not supported", "找不到這個任務，請按「更新」": "This task is missing. Press Refresh.", "找不到這個模型，請按「更新」": "This model is missing. Press Refresh.", "標記格式不正確": "The marks are not in the right format",
  "模型檔": "model file", "切片檔": "sliced file", "封存的舊匯出檔": "archived earlier export", "同資料夾、同檔名": "same folder and file name", "設定裡登記的": "named in the settings", "「調整尺寸」用的設計檔": "design used by “Adjust size”", "檔案裡寫著這個模型的名字": "names this model", "上面的設計檔會用到": "used by a design above", "保留的舊版本": "earlier versions kept by the page",
  "登記的檔案不在": "named in the settings, but not there", "不是一般的檔案": "not an ordinary file", "這個資料夾不能刪": "this folder may not be deleted", "在設定的資料夾外面": "outside the folders in the settings", "在略過的資料夾裡": "in a folder that is left out", "檔名像這個模型": "named like this model", "裡面提到這個模型": "mentions this model",
  "這個專案資料夾沒有別的模型，但還有其他檔案": "no other model in this project folder, but other files", "沒有登記設計檔在哪裡": "nothing says where the design files are", "{x}？": "{x}?",
  "檔案所在的磁碟沒有接上，晚點會再試": "The drive with the files is not connected. Will try again later.", "放進回收區之後有新的檔案，所以沒有刪：{x}": "Not deleted, because there is a new file since: {x}", "放進回收區之後改過，所以沒有刪：{x}": "Not deleted, because this changed since: {x}", "還有別的模型或設計檔在用它的檔案：{x}": "Another model or design still uses its file: {x}", "這個位置的檔案不一定是當時刪除的那一個，所以沒有刪：{x}": "Not deleted, because the file at this place may not be the one you deleted: {x}", "這個檔案現在不能刪：{x}": "This may not be deleted now: {x}",
  "刪不掉，晚點會再試：{x}": "Could not be deleted, will try again later: {x}", "刪不掉，晚點會再試": "Could not be deleted, will try again later", "有檔案讀不到，不能確定別的模型有沒有在用，晚點會再試": "Some files cannot be read, so it is not certain that no other model uses these. Will try again later.",
  "回收區的紀錄讀不到，所以不會刪任何檔案": "The record of the recycle bin cannot be read, so no files are deleted", "檔案在 Lumina 作品庫，這裡不會刪": "The files are in Lumina's library and are not deleted here", "有資料夾讀不到，不能確定別的模型有沒有在用，所以不會刪檔案": "Some folders cannot be read, so it is not certain that no other model uses the files. They are not deleted.", "模型檔不能刪，或還有別的模型或設計檔在用，所以不會刪檔案": "The model file may not be deleted, or another model or design uses it. No files are deleted.", "用到會刪除的檔案：{x}": "uses a file that will be deleted: {x}",
  "清單剛剛有變，請再看一次": "The list has just changed. Look at it again.", "這個模型不在回收區，可能已經放回或刪除": "This model is not in the recycle bin. It may have been put back or deleted.", "只是不顯示，沒有檔案要刪": "Only hidden; there are no files to delete", "檔案不會自動刪除": "The files are not deleted automatically", "組裝圖": "Assembly",
  "內容格式不正確或太長": "The content is too long or not in the right format", "內容格式不正確": "The content is not in the right format", "找不到這個模型，請重新整理": "This model is missing. Reload the page.",
  "這個模型不能調整尺寸，請按「更新」": "This model's size cannot be adjusted. Press Refresh.", "尺寸超出可以調整的範圍": "The size is outside the allowed range", "正在產生其他尺寸，請稍後再試": "Other sizes are being made. Try again shortly.",
  "這個尺寸做不出可以印的零件：{x}": "This size does not give a printable part: {x}", "表面沒有封閉": "the surface is not closed", "零件斷成幾塊": "the part falls into pieces", "體積不正確": "the volume is wrong", "超出印表機範圍": "too large for the printer", "底部沒有貼平": "the bottom is not flat", "壁太薄": "a wall is too thin", "超出設計檔的限制": "outside the design's limits",
};
