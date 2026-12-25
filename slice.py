#!/usr/bin/env python3.14
"""Slice an STL with Bambu Studio's official profiles, for the page's print info and download.

  slice.py model.stl --out DIR [--filament 'Generic PETG'] [--copies 4] [--walls 3] [--bottoms 4] [--infill 15]

  slice.py lumina-print.3mf --out DIR

A .3mf is sliced with the settings saved inside it and written as DIR/<stem>.gcode.3mf.
An STL is written as DIR/<stem>[_xN]_<printer>_<material>.gcode.3mf: no supports; keeps the STL's orientation.
"""
import argparse, json, os, pathlib, subprocess, sys, tempfile

HERE = pathlib.Path(__file__).resolve().parent


def profile(root, kind, name):
    """A Bambu profile with everything it inherits filled in, as the command line needs."""
    data = json.loads((root / kind / f"{name}.json").read_text())
    base = profile(root, kind, data["inherits"]) if data.get("inherits") else {}
    for extra in data.get("include", []):
        base.update({k: v for k, v in profile(root, kind, extra).items() if k not in ("name", "type", "inherits")})
    base.update(data)
    base.pop("include", None)
    return {**base, "inherits": "", "from": "system"}


def run_slice(command, o, tmp, name):
    run = subprocess.run([*command, "--export-3mf", name, "--outputdir", str(tmp), str(o.stl.resolve())],
                         capture_output=True, text=True, timeout=300)
    result = json.loads((tmp / "result.json").read_text()) if (tmp / "result.json").exists() else {}
    if run.returncode or result.get("return_code") != 0 or len(result.get("sliced_plates", [])) != 1:
        sys.exit(f'{o.stl.name}: {result.get("error_string") or (run.stdout + run.stderr)[-800:]} '
                 f'(plates: {len(result.get("sliced_plates", []))})')
    o.out.mkdir(parents=True, exist_ok=True)
    (o.out / name).write_bytes((tmp / name).read_bytes())
    print(o.out / name)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("stl", type=pathlib.Path)
    p.add_argument("--out", type=pathlib.Path, required=True)
    p.add_argument("--printer", default="P3C")
    p.add_argument("--filament", default="Bambu PLA Basic")
    p.add_argument("--plate", default="Textured PEI Plate", help="bed type; default is the plate that ships with the P3C")
    p.add_argument("--copies", type=int, default=1)
    p.add_argument("--walls", type=int, default=3)
    p.add_argument("--bottoms", type=int, default=4)
    p.add_argument("--infill", type=int, default=15)
    o = p.parse_args()
    settings = pathlib.Path(os.environ.get("MODELS_CONFIG", HERE / "config.json"))
    config = json.loads(settings.read_text()) if settings.exists() else {}
    app = pathlib.Path(config.get("bambuStudio", "/Applications/BambuStudio.app")) / "Contents"
    root = app / "Resources/profiles/BBL"
    if o.stl.suffix.lower() == ".3mf":
        with tempfile.TemporaryDirectory() as tmp:
            return run_slice([str(app / "MacOS/BambuStudio"), "--slice", "0", "--debug", "1"], o, pathlib.Path(tmp), f"{o.stl.stem}.gcode.3mf")
    machine_name, process_name = f"Bambu Lab {o.printer} 0.4 nozzle", f"0.20mm Standard @BBL {o.printer}"
    filament_name = f"{o.filament} @BBL {o.printer}"
    machine, process, filament = (profile(root, *x) for x in
        (("machine", machine_name), ("process", process_name), ("filament", filament_name)))
    material = filament["filament_type"][0]
    machine["printer_settings_id"] = machine_name
    process.update(print_settings_id=process_name, wall_loops=str(o.walls), bottom_shell_layers=str(o.bottoms),
                   sparse_infill_density=f"{o.infill}%", enable_support="0", curr_bed_type=o.plate)
    filament["filament_settings_id"] = [filament_name]
    name = f'{o.stl.stem}{f"_x{o.copies}" if o.copies > 1 else ""}_{o.printer}_{material}.gcode.3mf'
    with tempfile.TemporaryDirectory() as tmp:
        tmp = pathlib.Path(tmp)
        for kind, data in (("machine", machine), ("process", process), ("filament", filament)):
            (tmp / f"{kind}.json").write_text(json.dumps(data))
        command = [str(app / "MacOS/BambuStudio"), "--slice", "0", "--debug", "1", "--arrange", "1", "--orient", "0",
                   "--curr-bed-type", o.plate, "--load-settings", f"{tmp}/machine.json;{tmp}/process.json",
                   "--load-filaments", f"{tmp}/filament.json"]
        if o.copies > 1:
            command += ["--clone-objects", str(o.copies)]
        run_slice(command, o, tmp, name)


main()
