# models-viewer

[繁體中文](README.zh-TW.md) | **English**

Point at a spot on your 3D model, and your AI agent knows exactly where to change it.

![Someone circles the cable slot of a phone stand and writes that it is too narrow. The agent gets the coordinates and a picture. Afterwards the page shows the wider slot, with what was removed in red.](docs/images/demo.gif)

models-viewer shows the STL files of your 3D printing projects in the browser. It runs on your own computer.

## Try it

You need Node.js 22 or later and git, and no config file:

```sh
npx github:lotus0000/models-viewer --demo          # an example project: a phone stand
npx github:lotus0000/models-viewer ~/my-models     # the STL files in a folder
```

Your model files are only read. Tasks, marks, earlier versions and print records go into your system's app data folder, and the program prints where that is. The example is copied there first, so change it as you like.

You can view models without any other program. Some features need one:

| To | Install |
|---|---|
| save tasks and marks | Python 3.12 or later |
| adjust sizes and update assemblies | [OpenSCAD](https://openscad.org) |
| slice from the command line (macOS only) | Python 3 and [Bambu Studio](https://bambulab.com/download/studio) |

## What you can do with it

- **Mark** points or draw circles on a model, and save them as a task for your AI agent.
- **Compare** a model with its earlier versions. A copy is kept when the running program sees a changed file: on Refresh, or every 5 minutes.
- **Look inside**: measure, cut a section, or take an assembly apart.
- **Adjust sizes** with sliders, from the project's own OpenSCAD design, and download the new STL.
- **Get ready to print**: see time and filament of sliced files, and write down how each print came out.
- **Use it your way**: English or Traditional Chinese; mm, cm or m; computer or phone layout.

<p>
<img src="docs/images/assembly.png" width="32%" alt="The two parts of the phone stand, taken apart">
<img src="docs/images/section.png" width="32%" alt="The phone stand cut open">
<img src="docs/images/sizes.png" width="32%" alt="Sliders for the width of the cable slot and the height of the shelf">
</p>

## Working with AI agents

Any agent that can run a command on your computer can read the tasks. Clone this repo, and tell your agent where the data folder is:

```sh
export MODEL_TASKS_FILE="<data folder>/tasks.jsonl" MODELS_MARKS="<data folder>/marks" MODELS_PRINTLOG="<data folder>/printlog"
python3 model-tasks.py list       # open tasks
python3 model-tasks.py show 1     # one task, with its marks
python3 model-tasks.py log 1 --by Claude --type change --status review --text 'Slot is now 12 mm wide'
```

For each mark the agent gets the part, the position in the STL file's own coordinates (mm), the direction of the surface, the thickness there, and a picture. It then changes your design and exports the STL again. Press Refresh on the page to see the new version and compare it.

What `model-tasks.py` prints is in Chinese for now.

## Limits

- **There is no login.** The program only listens on `127.0.0.1`. To reach it from elsewhere, put it behind a reverse proxy that checks logins. Never expose it directly.
- Tested on macOS and Linux. Nobody has tested it on Windows yet, and tasks and marks cannot be saved there.
- It shows STL files. Adjusting sizes and assemblies work only with OpenSCAD designs, and need a short settings file for each project.
- The agent does the changing. The page itself never writes to your models.

Everything else, such as assemblies, adjustable sizes, figures with joints and running it as a service, is in the [reference](docs/reference.md).

## License

[MIT](LICENSE). `public/three.js` contains [three.js](https://github.com/mrdoob/three.js), also under MIT, copyright of the three.js authors.
