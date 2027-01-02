// Print facts from what Bambu Studio writes into a sliced .3mf.

// Grams of each colour, the same material and colour added together. Nothing at all when a line cannot be
// read: a cost worked out from only some of the filament would look right and be too low.
export function filamentsOf(list) {
  if (!Array.isArray(list)) return undefined;
  const sums = new Map();
  for (const f of list) {
    if (typeof f?.type !== "string" || !f.type || typeof f.color !== "string" || !/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(f.color) || !Number.isFinite(f.grams) || f.grams < 0) return undefined;
    const color = f.color.slice(0, 7).toUpperCase(), key = `${f.type} ${color}`;
    sums.set(key, { type: f.type, color, grams: (sums.get(key)?.grams || 0) + f.grams });
  }
  const used = [...sums.values()].map((f) => ({ ...f, grams: Math.round(f.grams * 100) / 100 })).filter((f) => f.grams);
  return used.length ? used : undefined;
}
// The same from the <plate>s of a slice. A plate that names no filament makes it unknown, unless it says it weighs 0.
function slicedFilaments(info) {
  const all = [];
  for (const [plate] of info.matchAll(/<plate>[\s\S]*?<\/plate>/g)) {
    const lines = [...plate.matchAll(/<filament\s[^>]*>/g)].map(([line]) => {
      const value = (key) => line.match(new RegExp(`\\s${key}="([^"]*)"`))?.[1];
      return { type: value("type"), color: value("color"), grams: /^\d+(\.\d+)?$/.test(value("used_g")) ? Number(value("used_g")) : NaN };
    });
    if (!lines.length && Number(plate.match(/key="weight" value="([\d.]+)"/)?.[1] ?? NaN) !== 0) return undefined;
    all.push(...lines);
  }
  return filamentsOf(all);
}
/** `info`: the text of slice_info.config. `settings`: project_settings.config, read as JSON. */
export function sliceFacts(info, settings) {
  const sum = (key) => [...info.matchAll(new RegExp(`key="${key}" value="([\\d.]+)"`, "g"))].reduce((n, m) => n + Number(m[1]), 0);
  return {
    copies: (info.match(/<object /g) || []).length || 1,
    seconds: sum("prediction"), grams: sum("weight"),
    walls: Number(settings.wall_loops), bottoms: Number(settings.bottom_shell_layers),
    layer: Number(settings.layer_height), support: settings.enable_support === "1",
    filament: [settings.filament_type].flat()[0], plate: settings.curr_bed_type, printer: settings.printer_model || settings.printer_settings_id,
    filaments: slicedFilaments(info),
  };
}
