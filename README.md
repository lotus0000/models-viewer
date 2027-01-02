# models-viewer

[繁體中文](README.zh-TW.md) | **English**

Point at a spot on your 3D model, and your AI agent knows exactly where to change it.

![Someone circles the cable slot of a phone stand and writes that it is too narrow. The agent gets the coordinates and a picture. Afterwards the page shows the wider slot, with what was removed in red.](https://raw.githubusercontent.com/lotus0000/models-viewer/main/docs/images/demo.gif)

models-viewer shows the STL files of your 3D printing projects in the browser. It runs on your own computer.

## Try it

You need Node.js 22.13 or later, and no config file:

```sh
npx models-viewer --demo          # an example project: a phone stand
npx models-viewer ~/my-models     # the STL files in a folder
```

Your model files are only read, also when you delete a model with the red button under it: that hides it, and the recycle bin puts it back. Tasks, marks, earlier versions and print records go into your system's app data folder, and the program prints where that is. The example is copied there first, so change it as you like.

You can view models without any other program. Some features need one:

| To | Install |
|---|---|
| let an AI agent see the models | Chrome or Chromium |
| adjust sizes and update assemblies | [OpenSCAD](https://openscad.org) |
| slice from the command line (macOS only) | Python 3.12 or later and [Bambu Studio](https://bambulab.com/download/studio) |

## What you can do with it

- **Mark** points or draw circles on a model, and save them as a task for your AI agent.
- **Compare** a model with its earlier versions. A copy is kept when the running program sees a changed file: on Refresh, or every 5 minutes.
- **Look inside**: measure, cut a section, or take an assembly apart.
- **Adjust sizes** with sliders, from the project's own OpenSCAD design, and download the new STL.
- **Get ready to print**: see time and filament of sliced files, and write down how each print came out.
- **Use it your way**: English or Traditional Chinese; mm, cm or m; computer or phone layout.

<p>
<img src="https://raw.githubusercontent.com/lotus0000/models-viewer/main/docs/images/assembly.png" width="32%" alt="The two parts of the phone stand, taken apart">
<img src="https://raw.githubusercontent.com/lotus0000/models-viewer/main/docs/images/section.png" width="32%" alt="The phone stand cut open">
<img src="https://raw.githubusercontent.com/lotus0000/models-viewer/main/docs/images/sizes.png" width="32%" alt="Sliders for the width of the cable slot and the height of the shelf">
</p>

## Working with AI agents

Add models-viewer to your agent once, with the folder your models are in:

```sh
claude mcp add models-viewer -- npx -y models-viewer mcp ~/my-models   # Claude Code
codex mcp add models-viewer -- npx -y models-viewer mcp ~/my-models    # Codex
```

Cursor and other programs with an `mcpServers` file, such as `~/.cursor/mcp.json`:

```json
{ "mcpServers": { "models-viewer": { "command": "npx", "args": ["-y", "models-viewer", "mcp", "/path/to/my-models"] } } }
```

Then ask, for example: "What did I mark on the phone stand, and is the slot wide enough now?" To try it with the example project, put `--demo` in place of the folder.

The agent can now

- list your models, and read your tasks with the exact places you marked and a picture;
- look at a model from every side, cut it open, look closely at one spot, and compare it with the version before;
- add tasks, and report on them when it has changed the design and exported the STL again.

![The picture an agent gets: the phone stand from six sides to one scale, and a diagonal view](https://raw.githubusercontent.com/lotus0000/models-viewer/main/docs/shot.png)

It gives you links to the page. The page stays open as long as the agent's program runs, or as long as you run `models-viewer` yourself. The agent never changes a model file through models-viewer; it uses its own tools for that.

Without MCP, the `model-tasks` command reads and writes the same tasks. What it prints is in Chinese. See the [reference](docs/reference.md#for-ai-agents-mcp).

## Limits

- **There is no login.** The program only listens on `127.0.0.1`. To reach it from elsewhere, put it behind a reverse proxy that checks logins. Never expose it directly.
- Tested on macOS and Linux. On Windows, GitHub runs part of the automatic tests, and they pass.
- It shows STL files. 3MF files are shown, in their colours, from [folders you choose for your own files](docs/reference.md#a-folder-for-your-own-files), which need a settings file. Adjusting sizes and assemblies work only with OpenSCAD designs, and need a short settings file for each project.
- The agent does the changing. The page itself never changes a model. It can delete one: the model goes to the recycle bin and its files stay where they are. Only if you run the server with your own settings and turn on `trashDays` are the files deleted for good after that many days. See the [reference](docs/reference.md#deleting-a-model).

Everything else, such as assemblies, adjustable sizes, figures with joints and running it as a service, is in the [reference](docs/reference.md).

## License

[MIT](LICENSE). `public/three.js` contains [three.js](https://github.com/mrdoob/three.js), also under MIT, copyright of the three.js authors.
