# models-viewer: reference

[繁體中文](reference.zh-TW.md) | **English** | [Back to the README](../README.md)

## Files

- `cli.mjs`: the one command (`npx`). It finds the installed programs, makes a config file and starts the server.
- `mcp.mjs`: what AI agents use (`models-viewer mcp`), see below.
- `tasks.mjs`: reads and writes the tasks, marks and print records, for the page, `model-tasks` and `mcp.mjs`.
- `shot.mjs`, `shot-page.mjs`: the pictures for AI agents, taken by the page in a hidden Chrome.
- `server.mjs`: the Node server, local only. It scans the folders listed in `config.json`.
- `drops.mjs`, `convert.mjs`, `slices.mjs`: the folders for your own files. `convert.mjs` is a program of its own that makes a 3MF ready for the page; `slices.mjs` reads print facts.
- `public/`: the page. Rotation, sizes, colours, collapsible folders, task panel, print info and downloads.
- `examples/`: the example project that `--demo` opens, with its own settings.
- `docs/record.mjs`: makes the pictures in the README again.
- `server.json`: the entry for the MCP Registry. Its version must be the one in `package.json`.
- `names.json`: display names and folders for file names, English names (`en`), plus `test` (test prints) or `old` (old versions).
- `slice.py`: slices with Bambu Studio's official profiles; see `--help`. The default printer is the P3C; change it with `--printer`. If the app is not in `/Applications`, set `bambuStudio` in `config.json`.
- `model-tasks.mjs`: the command AI agents use to write tasks; see `--help`. Data goes in `tasks.jsonl`, which is not in git.

`names.json`, `tune.json` and `layouts/` in the repo are set up for the author's own projects. Use them as examples and replace them with yours. They are not used when you start with `npx`.

## Started with npx

- The data folder is printed at the start: `~/Library/Application Support/models-viewer/` on macOS, `~/.local/share/models-viewer/` on Linux, `%LOCALAPPDATA%\models-viewer\` on Windows. Each set of model folders has its own place in it, and `--demo` has `demo`.
- It holds `tasks.jsonl`, `deleted.json` (the recycle bin), `marks/`, `versions/` and `printlog/`, and also `names.json`, `tune.json` and `layouts/`, which start empty. Fill them in as described below.
- `config.json` in it is written again at every start.
- The page follows the browser's language. Copies of earlier versions are made after the list is shown, so big folders open sooner.
- Starting it again for the same folders opens the page that is already running.

## For AI agents (MCP)

- `models-viewer mcp [folder ...]` talks to the agent's program over stdin and stdout. Without a folder it uses the one it is started in. `--demo` uses the example.
- Six tools: `list_models`, `look_at_model`, `list_tasks` and `read_task` only read; `add_task` and `update_task` write to the task list. None of them changes a model file.
- If the page for these folders is open already, it is used. If not, it runs as long as the agent's program does. Each folder keeps its own port, so links stay right.
- Pictures need Chrome or Chromium. `CHROME` says where it is if it is not found. Everything else works without.
- On a Mac, Chrome shows in the Dock for a moment for every picture. `chrome-headless-shell`, Google's Chrome without windows, does not, and it is used first when it is there: `npx @puppeteer/browsers install chrome-headless-shell@stable --path ~/.cache/puppeteer` (100 MB).
- It understands MCP 2026-07-28 and the versions from 2024-11-05 on.
- Without MCP, use the command from a clone of this repo. `<data folder>` is the one printed at the start:

```sh
export MODEL_TASKS_FILE="<data folder>/tasks.jsonl" MODELS_MARKS="<data folder>/marks" MODELS_PRINTLOG="<data folder>/printlog"
node model-tasks.mjs list       # open tasks
node model-tasks.mjs show 1     # one task, with its marks
node model-tasks.mjs log 1 --by Claude --type change --status review --text 'Slot is now 12 mm wide'
node model-tasks.mjs shot lid                          # pictures of a model on the page, by name
node model-tasks.mjs shot path/to/lid.stl --cut x=12.5 # any STL file, cut open; the page need not run
```

`shot` prints the size, the volume, whether the surface is closed, and the paths of the PNG pictures it took. It needs `npm install` and Chrome; `shot --help` has the other views. For a page on another port than 8795, set `MODELS_PORT`.

## Install with a config file

For a page that keeps running, with your own settings. You need Node.js 22.13 or later. Assemblies and dimension changes need OpenSCAD. Slicing with `slice.py` needs Bambu Studio and Python 3.12 or later, and works on macOS only.

```sh
npm install
cp config.example.json config.json   # fill in your model folders and domain
npm start                            # port 8795 by default; change it with MODELS_PORT
```

`skip` in `config.json` is a list of folder names that are left out wherever they are, such as `["examples"]`. Restart after changing it.

`dropFolders` names folders for files you put there by hand, see [below](#a-folder-for-your-own-files).

`config.json` holds your local paths and domain. It is in `.gitignore`; do not commit it. The same goes for `tasks.jsonl`, `deleted.json`, `drops.json`, `versions/`, `printlog/` and `marks/`.

Started this way, the page opens in Traditional Chinese. The settings button beside the search box changes it to English.

## A folder for your own files

Name one or more folders in `config.json`, and every `.stl` and `.3mf` you put there appears on the page by itself. There is none by default.

```json
"dropFolders": ["/path/to/My models"]
```

- Use full paths. `{ "dir": "/path/to/folder", "name": "Downloads" }` gives the group another name than the folder's. Restart after changing the setting. A folder that does not exist yet shows up as soon as you make it.
- An open page looks every 3 seconds, and 「更新」 (refresh) looks at once. A file appears when it has stopped changing for 1.5 seconds. Hidden files, `~$…` and unfinished downloads are left out. So are the folders in `skip`.
- Each sub-folder is a group of its own (`My models／toys`). The label is the whole file name, and the download is the file itself, unchanged. The page says where the folder is, under the list, with a button that copies the path. Anyone who can open the page can read that path.
- A 3MF is drawn in 3D, in its filament colours, with every plate as it is placed in the file. If it was sliced, the page shows time, grams and filaments.
- The page shows the picture in the file instead, and says why, if the model has painted colours, a colour change by height, textures or gradients, negative parts, or modifiers with a filament of their own. Without a picture in the file it is drawn without those, and the page says that too. Filament colours are read from Bambu Studio and OrcaSlicer files; other 3MF files use the colours of the 3MF standard.
- Limits: 500 MB for a file, 800 MB unpacked, 3 million triangles, 64 colours, and 2 minutes to make it ready. A file over a limit, or a broken one, stays in the list with the reason and can be downloaded.
- When you rename or move a file inside these folders, its tasks, marks and print records go with it, as long as the content is the same and the old place is empty. The task gets a note about it. A task about several models follows only if they all went to the same folder. If you change the content and the name between two looks, it is a new model.
- Two files with the same content are two models.
- The recycle bin works as for other models. With `trashDays` on, only the file itself goes, and a sub-folder when nothing is left in it. The folder itself and files of other kinds always stay. It must still be the very file you deleted: when a file there was renamed, moved, copied or changed since, even one with the same name and content, nothing is deleted and that file is on the page as a model of its own. Opening or tagging the file in Finder can count as a change too.
- No earlier versions of a 3MF are kept. `model-tasks shot` and the MCP tools find these models by file name; a 3MF that has only a picture gives that picture, without sizes.
- Which file is which is in `drops.json`, beside `tasks.jsonl`. The converted models are in `versions/drops/`; you may delete that folder, and it is made again.

## Writes and downloads

- Model files are only read, unless you turn on `trashDays` (see "Deleting a model" below). The page can add tasks, comment, change a status, and move a model to the recycle bin. These are recorded as 「主人」 (the owner, meaning whoever uses the site) and written the same way as `model-tasks` does (`tasks.mjs`), so the page and AI agents share one lock.
- Writes are accepted only as JSON requests with this site's `Origin`. This does not replace a login.
- Print info is read from `<STL name>_*.gcode.3mf` in the same project. If a sliced file is older than its STL, the page reminds you to slice again. A model can have several sliced files (for example 1 copy and 16 copies).
- In `GET /api/models`, each of a model's `slices` has `filaments`: the grams of each colour, for all plates of the file together, such as `[{ "type": "PLA", "color": "#00AE42", "grams": 45.49 }]`. The same material and colour are added together, `color` is upper-case `#RRGGBB`, and `grams` has at most 2 decimals. The field is left out when the sliced file does not say, or when any part of it cannot be read.
- The server first turns models into small files (`mesh.mjs`, about a third of the original transfer size). They are named by content, stored in `versions/mesh/`, and kept by the browser for good. The addresses of `three.js` and `app.js` carry a content code, so they are fetched again only after a change. Text is sent with brotli or gzip, and not resent if unchanged.
- `public/three.js` is a bundled three.js with only the parts the page uses. To use another three feature, add it to `three-entry.js` and run `npm run bundle`.
- The server reads part positions for assemblies straight from the project's OpenSCAD designs; see "Assembly sync" below. If a part is renamed or deleted, the page lists what is missing.
- The browser draws each thumbnail once and stores it locally. It is redrawn only when the model file changes.

## Deleting a model

- 「刪除」 (delete) is the last of the tools under the model, in red; on a phone it is a bin icon. The same button is at the bottom of the details. It asks first. The model then leaves the list, and 「回收區」 (recycle bin) under the list, which is always there, puts it back. Tasks, marks, print records and earlier versions are kept, and are there again when the model is put back.
- The bin is `deleted.json`, beside `tasks.jsonl`. It remembers where a model is (project folder and path) and not its content, so a model stays deleted after it is exported again. A model with the same name in another folder is not affected. The same file in another worktree of the project counts as the same model.
- Deleting an assembly only hides the assembly; its parts stay. Deleting a part leaves it out of its assemblies.
- **By default no file is ever deleted.** `trashDays` in `config.json` turns that on: with `"trashDays": 3` the files are deleted for good after 3 days in the bin. Anything that is not a number above 0 means never. The server checks at its start and every hour, and writes a line to its log for each deleted file.
- With `trashDays` on, the page first shows exactly which files would go, which stay because another model uses them, and which have no known link and stay. What goes:
  - the model file, its sliced files, files with the same name in the same folder (`.3mf`, `.step`, pictures, design files), the copies of earlier versions that the page kept, and earlier exports of these files in an `archive` folder (`archive/<any name>/stl/lid.stl` for `stl/lid.stl`);
  - design files that name this model's output, and files they include, as long as no other model uses them. A model in the bin still counts as a user, so a shared file goes with its last model. A design or script that belongs to no model also keeps the files it includes or names: one in the same project only while that project has another model, one in another project (OpenSCAD only) always;
  - what you declared yourself, see below.
- Declare design files that cannot be found that way in `trashSources`: `{ "my-project/exports/lid.stl": ["my-project/cad/lid.scad"], "my-figure.3mf": "my-figure" }`. The key is `project/path` of an STL, or the file name or series of a print; the value is a file or a folder, or a list of them, from a model folder or as a full path. A print in `versions/prints/` can have `sources` in its `.json` instead. A place outside the model folders is deleted only if `trashFolders` lists a folder that holds it.
- Nothing is deleted when a listed file has changed, a listed folder has a new file, a drive is missing or a file cannot be removed: the model stays in the bin with the reason, and the server tries again later. Put the model back and delete it again to accept the changes. Files reached through a link that leads outside, a model folder itself, your home folder, a drive and this program's own folder are never deleted.
- In a git project only the file in the working folder goes; nothing is committed. The list says when a file is in git, and when a repository has work that is nowhere else.
- Works in Lumina's library are only hidden. Models that were put in the bin while `trashDays` was off are never deleted.

## Assembly sync

- `layouts/layouts.json` lists the parts of each assembly: each STL name and its `part` name in the design (used to undo the print orientation).
- `layouts/*.scad` include the project's design and replace each part with a marker cube. `layouts.mjs` reads the positions from the tree OpenSCAD exports. It does not compute shapes or change the project.
- A design is read again only after it changes, the next time the list loads. If it cannot be read, the last positions are kept and the page says so. The page also tells you when a design has a new part with no match yet.
- Only positions are synced. Shapes still come from the STL files, so export them again after changing a design.
- The swatch box design has no assembly. The lid position follows the formula in `generate_swatch_box.py`, using the dimensions in `swatch_box.scad`. Keep the dimensions in the two files the same.

## Marks for AI agents

- Press 「標記」 (mark) and click the model, or switch to 「畫線」 (draw) to circle an area. Write what should be done and save it as a task. One task holds up to 12 marks. Marking also works on sections and assemblies, together or apart.
- Each mark records the part, the position (in the model file's own coordinates, mm), the direction of the surface and the thickness, with a picture of the view, one for each angle.
- AI agents read the positions and picture paths with `model-tasks show <number>`. On the page, 「在模型上看」 (show on the model) in a task returns to the angle, section, exploded state and pose it was marked in. If the model has changed since, the page warns that positions may be off.
- Unsaved marks survive switching models, but not reloading the page. You cannot mark a version comparison; the page returns to the current model first.
- Data is in `marks/` (not in git). `MODELS_MARKS` changes the location, for tests.

## Settings

- The settings button beside the search box changes the language and the unit of length, for this browser only. The page reloads after a change, and asks first if marks or text are not saved.
- Each printable part keeps its own preview colour in this browser. An older single colour is still the default for models that have not been given one. In an assembly each part uses its own colour, and shades still tell the parts apart. After you click a part, the palette changes only that part; with no part selected it changes every part of the assembly. Figures and layered-colour previews keep their own colours.
- "Restore defaults" clears the language, unit, each model's colour and open menus. "Clear cache" clears thumbnails and the sizes you tried. Neither touches data on the server.
- Layer height and "Adjust size" always use mm, and volume uses cm³.
- The code contains the Chinese text, wrapped in `t("…")`, and the English is in `public/en.js`. A missing translation fails the tests.
- Tasks, notes and print steps are written by people and are not translated.

## Adjusting dimensions

- `tune.json` lists which numbers can be changed on which models, with their range, step and design variable. Current values are read from the design, so there is nothing else to maintain.
- When you release a slider, `tune.mjs` builds the part from the project's OpenSCAD design in a temporary folder (about 0.1 seconds). It checks that the part is closed, in one piece, flat on the bed and within the printer's volume, and that the shape named in `empty` has no volume (for example, that a key slot does not cut into the controller recess).
- The project is not changed and no files are kept. The address carries the numbers, and a download builds the part again. Each browser remembers its own last numbers.
- Only numbers within the range and on a step are accepted. One is computed at a time, with at most 6 waiting.
- Once you settle on a number, you still need to write it into the design, then export and slice again. `MODELS_TUNE` changes the file's location, for tests.

## Tests

Install the development packages first with `npm install`. The tests use OpenSCAD and Chrome. `MODELS_OPENSCAD` and `CHROME` say where they are.

`npm test` starts a fake site in a temporary folder. It checks the server, model conversion and assembly sync, and operates the page in a hidden Chrome (including the phone layout). It does not touch real data. Run `git config core.hooksPath .githooks` once to run the tests before every push.

## Shortcuts

↑↓ change model, 1–5 views, 0 default view, M measure, N mark, S section, A explode, P pose, T twist, R refresh, / search. Double-click a part in an assembly to open it; double-click anywhere else to return to the default view.

## Which tasks are shown

- Model selected: tasks for that model, plus tasks in the same folder that name no model.
- Folder clicked: all tasks in the folder.
- 「看全部」 (show all): every task.
- A figure's tasks name it with `--model <series>`.
- `--next` is one plain sentence for the user, shown under the title; the AI agents' details are folded away. Give a new one when the status changes.
- `--ask` gives a task a form with sizes to fill in on the page; `model-tasks list` prints the answers. A task without a folder is shown everywhere.
- 「還不能印」 (don't print yet): `model-tasks log <number> … --hold '<model>=<reason>'` marks the model in the list and above its download buttons. `--ready <model>`, or finishing the task, takes the mark away.

## Updating the program

Restart after changing `server.mjs`, `mesh.mjs`, `layouts.mjs`, `tune.mjs`, `tasks.mjs`, `trash.mjs`, `drops.mjs`, `slices.mjs` or `zip.mjs`. After a change to what `convert.mjs` makes, also raise its `MADE`, so that it is made again. Changes to `public/` or `layouts/` need no restart. `start` in `package.json` has flags that save memory; use the same ones when running it as a background service such as launchd.

## Lumina layered colours

- `lumina` in `config.json`: `library` is the library of works, `cache` is the thumbnail cache, and `output` is Lumina's `output/models`. All are read-only; the database is copied before it is opened.
- Lumina adds a work to its library only when you press 「在切片軟體開啟」 (open in slicer). These have a 3D colour preview. Print files that were only downloaded are picked up from `output`, with a copy kept in `versions/prints/`, and have a picture only. Put a `.glb` with the same name beside one for a 3D preview, or a `.gcode.3mf` (made with `slice.py file.3mf --out versions/prints`) for slicing info, then restart. A `.json` can add `label` and `note`. To remove one, delete the files with that name and restart.

## Figures

- Stored with the layered colour samples: `versions/prints/<sha256 of the 3MF>` plus `.3mf`, `.glb`, `.png` and `.json`. They are not in git, because other people's work must not be redistributed.
- The `.json` uses `title: "手辦"` (figure), `figure: true`, `source`, `series` (which figure; entries with the same one share a folder inside 「手辦」), `label`, `note`, `colors`, `steps` (print steps, one per line), `plates` (`name` and `seconds` of each plate, and if known `filaments`, the grams of each colour in the same form as in `slices`; shows the progress list) and `view` (how it opens, such as `above`). Colours come from the GLB and do not follow the page's colour setting. If the GLB has no normals, the page computes them.
- Ticks in the progress list are in `printlog/plates.json`, by the 3MF's sha256. A new 3MF starts from zero; if its plates are the same, change the key to the new sha256 before restarting.
- To let a figure be taken apart, give the GLB one mesh per part: `name` is shown when the part is clicked, and `extras.apart` is how far it moves, `[x, y, z]` in mm with Z up.
- A figure with joints has `joints` (and `poses`) in the outermost `extras` of its GLB. The 「扭動」 (twist) and 「姿勢」 (pose) buttons show only then:
  - `joints`: `{ "Left thigh": { "on": "the joint it hangs on", "at": [x, y, z], "turns": [{ "name": "Swing", "axis": [1, 0, 0], "min": -45, "max": 45 }] } }`. Without `on` it hangs on the body. `turns` go from the outermost to the innermost, in degrees; `min` and `max` should be what the real thing can do. A ball has `"round": true`: its first two turns share one round limit. A joint that clicks has `"step": 9` on that turn.
    - When the limit of a ball is not round, add the measured `room`: `[[the third turn, [the middle of the first two], [how far they go from there, all the way round]], …]`. The ways are evenly spread, so 24 numbers are 15° apart; they start at the first turn's positive side and go towards the second's. The page fills in what lies between.
  - `chains`: things made of links whose ends sit on different parts, such as a hose. `{ "Left hose": { "from": { "on": "Left mount", "at": [x, y, z] }, "to": { "on": "Head", "at": [x, y, z] }, "axis": [1, 0, 0], "hinges": [[x, y, z], …], "min": -6, "max": 11 } }`. `hinges` go from one end to the other and all bend as much round `axis`; `min` and `max` are how many degrees more each can bend than it does in the file, and `min` is straight. Its mesh has the name in `extras.chain`, and one primitive for each link, numbered from 0 in `extras.link`.
  - `poses`: `{ "Walking": { "turned": { "Left thigh": [20] }, "body": [12 numbers] } }`. `body` places the body with a 3×4 matrix written row by row, and may be left out.
  - Each mesh names its joint in `extras.joint`, or follows the body without it. Parts with `"still": true`, such as a base, do not move.
- When you replace only the GLB, set `at` in the `.json` to the current time (milliseconds) and restart, so browsers download it again.

## Print records and refreshing

- Records are in `printlog/log.json`, with photos in the same folder (not in git). Photos are shrunk and stripped of their location before upload. AI agents read the records with `model-tasks prints`, and `model-tasks list` also shows models whose latest print was not usable. `MODELS_PRINTLOG` changes the location, for tests.
- The page does not refresh itself, except for [the folders for your own files](#a-folder-for-your-own-files). Press 「更新」 (refresh) beside the search box to fetch the models, tasks and current model again. 「新」 (new) and 「有新版」 (new version) mark versions this browser has not opened yet.

## Measuring, twisting, sections and version comparison

- Sizes on the page are in cm unless changed in the settings (the model files are in mm).
- Twisting: drag a part to turn its joint until it reaches its end, or use the sliders. Parts that run into each other turn red with a warning, because the real ones cannot get there. Parts of neighbouring joints are made to touch and are not checked. Hoses bend along, and turn red when they are too short, but whether they touch other parts is not checked. The sums are in `public/twist.js`.
- Measuring: click two points for the distance. Points snap to nearby corners and section edges. The first point shows the thickness there.
- Sections: the cut is filled by drawing the inner side of the shell, so models must be watertight.
- Versions: the server checks the STL files every 5 minutes and whenever the list loads. If the content changed, it saves a compressed copy in `versions/` (not in git). Versions marked 「從 git 重做」 (rebuilt from git) were exported again from an old commit and are not the original files. `MODELS_VERSIONS` changes the location, for tests.
- `public/compare.js` splits the surfaces into small pieces and compares them one by one. Differences within 0.02 mm count as the same.
