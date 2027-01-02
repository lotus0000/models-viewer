// `models-viewer mcp`: lets an AI agent list the models, look at them, read what the person marked and report back.
// MCP over stdin and stdout, one JSON message a line. The specification: https://modelcontextprotocol.io/specification
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { pack } from "./mesh.mjs";
import { server as WHY } from "./public/en.js";
import { Problem, similar, takePictures, VIEWS } from "./shot.mjs";
import { OWNER, readMarks, readTasks, Refused, STATUSES, TYPES, writeTask } from "./tasks.mjs";

const NOW = ["2026-07-28"], BEFORE = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]; // the older ones begin with `initialize`
const ABOUT = { name: "models-viewer", title: "models-viewer", version: JSON.parse(readFileSync(new URL("package.json", import.meta.url), "utf8")).version };
const PICTURES = 6; // in one answer

// The first sentences stand alone: some clients show an agent only those.
export const INSTRUCTIONS = `See and check the 3D models (STL files) in the person's folder. The person marks spots on a model in their browser and writes what should change; each becomes a task. Start with list_tasks, then read_task. Before you say what a model looks like or that a change worked, look with look_at_model. All coordinates are in mm, in the STL file's own coordinates.

How to work on a task:
1. read_task: what the person wrote, where they marked it, and a picture of the mark.
2. look_at_model at that spot (at, radius), and with a cut if the inside matters. Measure in the pictures: each has a scale bar.
3. update_task with status "doing", so that others leave it to you.
4. Change the design (OpenSCAD, CadQuery, ...) with your own tools and export the STL over the old file. These tools never change a model file.
5. look_at_model again with compare: true (green was added, red was removed), and once more at the spot. Check that the model is closed.
6. update_task with status "review", what you changed, and the new sizes. Give the person the page link of the model. Only the person decides that it is done.

Files that the person put in their own folder can also be 3MF. Look at those like an STL file; positions are as placed on the plates. Not for a 3MF: compare, and marks or sizes when list_models says it has only a picture. You cannot export over them: ask for the design, or make a new STL.

Without a mark, or for a new model, begin at step 4. If you notice something the person should decide, use add_task.`;

const text = (description, more) => ({ type: "string", description, ...more }), number = (description, more) => ({ type: "number", description, ...more });
const reads = { readOnlyHint: true, openWorldHint: false }, writes = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const by = text("Your name as the person knows you, such as Claude or Codex. Left out: the name of your program.");
const tool = (name, title, description, properties, required, hints) => ({ name, title, description, inputSchema: { type: "object", properties, ...(required.length && { required }), additionalProperties: false }, annotations: { title, ...hints } });
export const TOOLS = [
  tool("list_models", "List models", "Lists the models in the person's folder: name, project, size in mm, when the file changed, a link to it on the page, sizes the person can change there, and open tasks. Assemblies (several parts put together) are listed too. Read from the files at this moment.", {
    search: text("Only models whose name or project contains this. Left out: all."),
  }, [], reads),
  tool("look_at_model", "Look at a model", `Takes pictures of a model and returns them with its size, volume and whether it is closed (watertight, so printable). The file is read at this moment, so call it again after you exported a new STL.
With only a model: one sheet with every side to one scale. This is the best first look.
All positions are in mm in the STL file's own coordinates. Pictures have no perspective and a scale bar, so you can measure in them. Takes a few seconds.`, {
    model: text("Name from list_models (without .stl), its id, or an assembly's id such as asm-phone-stand."),
    views: { type: "array", items: { type: "string", enum: VIEWS }, maxItems: PICTURES, description: "Separate, larger pictures from these sides. iso is diagonal, from above." },
    cuts: { type: "array", maxItems: PICTURES, items: { type: "object", properties: { axis: { type: "string", enum: ["x", "y", "z"] }, at: number("Where on that axis, in mm.") }, required: ["axis", "at"], additionalProperties: false }, description: 'Cut the model open there, to see walls and rooms inside, such as [{"axis":"x","at":12.5}]. One picture for each cut and view.' },
    at: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3, description: "[x, y, z]: look closely at this spot, such as a mark from read_task. Without views, a side is chosen from which it can be seen." },
    radius: number("With at: how many mm around the spot are shown. Default 10.", { exclusiveMinimum: 0 }),
    compare: { type: "boolean", description: "Show what changed since the version before: green was added, red was removed." },
    apart: { type: "boolean", description: "Only for an assembly: the parts pulled apart." },
    pose: text("Only for a figure with poses: the name of the pose."),
  }, ["model"], reads),
  tool("list_tasks", "List tasks", "Lists what the person wants changed on the models, with number, status, project and models. todo: not begun. doing: someone is on it. review: finished by an agent, the person has to look. done: accepted by the person.", {
    status: { type: "string", enum: ["open", ...STATUSES, "all"], description: "Default open: everything that is not done." },
    model: text("Only tasks about this model."),
  }, [], reads),
  tool("read_task", "Read a task", "Everything about one task: what the person wrote, all notes since, and the spots they marked on the model, with coordinates, wall thickness and the pictures they drew on. Read it before you change anything.", {
    task: { type: "integer", minimum: 1, description: "The number from list_tasks." },
  }, ["task"], reads),
  tool("add_task", "Add a task", "Adds a task to the list that the person sees on the page. Use it for something they asked for or should decide. Look in list_tasks first: for something that is already there, use update_task.", {
    title: text("One line: what should change.", { maxLength: 200 }), text: text("Details.", { maxLength: 4000 }),
    models: { type: "array", items: { type: "string" }, maxItems: 20, description: "Names of the models it is about, from list_models." },
    by,
  }, ["title"], writes),
  tool("update_task", "Update a task", "Adds a note to a task, and changes its status if you give one. Set doing when you begin and review when the new STL is exported and you have looked at it. Leave done to the person, unless they told you to set it.", {
    task: { type: "integer", minimum: 1, description: "The number from list_tasks." }, text: text("What you did or found, with the sizes, in the person's language.", { minLength: 1, maxLength: 4000 }),
    status: { type: "string", enum: STATUSES }, type: { type: "string", enum: TYPES, description: "change: you changed a model. review: you checked one. note: anything else (default)." },
    next: text("What the person has to do now, in one plain sentence, such as: Print the back and try your plug.", { maxLength: 300 }), by,
  }, ["task", "text"], writes),
];

// The parts of JSON Schema that are used above. Returns what is wrong, or null.
function wrong(x, s, name) {
  const kind = Array.isArray(x) ? "array" : x === null ? "null" : typeof x;
  if (s.type === "integer" ? !Number.isInteger(x) : s.type !== kind) return `${name} must be ${/^[aeiou]/.test(s.type) ? "an" : "a"} ${s.type}`;
  if (s.enum && !s.enum.includes(x)) return `${name} must be one of: ${s.enum.join(", ")}`;
  if (x < s.minimum || x <= s.exclusiveMinimum) return `${name} is too small`;
  if (kind === "string" && (x.trim().length < s.minLength || x.length > s.maxLength)) return x.trim() ? `${name} is longer than ${s.maxLength} characters` : `${name} is empty`;
  if (kind === "array") return x.length < s.minItems || x.length > s.maxItems ? `${name} needs ${s.minItems === s.maxItems ? s.minItems : `at most ${s.maxItems}`} values` : x.map((y, i) => wrong(y, s.items, `${name}[${i}]`)).find(Boolean) || null;
  if (kind !== "object") return null;
  const missing = s.required?.find((k) => x[k] === undefined), extra = Object.keys(x).find((k) => !Object.hasOwn(s.properties, k)), of = name === "arguments" ? "" : name + ".";
  if (missing) return `${of}${missing} is missing`;
  if (extra) return `there is no "${extra}"; use: ${Object.keys(s.properties).join(", ")}`;
  return Object.entries(x).map(([k, y]) => wrong(y, s.properties[k], of + k)).find(Boolean) || null;
}

const short = (n, digits = 2) => String(Number(n.toFixed(digits)) || 0), dims = (size) => `${size.map((n) => short(n)).join(" x ")} mm`;
const when = (at) => new Date(at).toLocaleString("sv").slice(0, 16), bare = (name) => name.replace(/\.stl$/i, "").toLowerCase(), short3mf = (m) => m.type === "3MF" && m.name.replace(/(\.gcode)?\.3mf$/i, "");
// What can be done with a file from the drop folder that is not an ordinary STL.
const kindOf = (m) => m.busy ? "just put there, not ready yet" : m.picture === "none" ? `cannot be shown: ${WHY[m.why] || m.why}` : m.picture === "png" ? `3MF, only the picture in the file: ${WHY[m.why] || m.why}` : m.stacked === "picture" ? "3MF with colours made of thin layers: shown as a sheet of its size with the predicted picture on it, not its real shape" : m.type === "3MF" ? "3MF, in its own colours; no earlier versions are kept" : "";

/** Answer MCP messages. `open()` gives the page, starting it if needed: { url, records }. Returns a function that ends it. */
export function serveMcp({ open, input = process.stdin, output }) {
  const sizes = new Map(), running = new Map();
  let caller = "", looking = Promise.resolve();

  // What the page knows now, with the names in English where it has them.
  async function look() {
    const { url, records } = await open(), r = await fetch(url + "/api/models?now", { signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Problem(`the page at ${url} answered ${r.status}`);
    const { models, layouts, deleted = [], gone = [], english = {} } = await r.json(), say = (x) => english[x] || x, tasks = readTasks(records);
    const all = [
      ...models.map((m) => ({ id: m.id, name: m.stem || [m.series, m.label].filter(Boolean).join(" "), label: say(m.label), title: m.title, project: say(m.title), file: m.file, old: m.kind === "old", v: m.v, at: m.mtime, versions: m.versions || [], tune: m.tune?.controls || [], stem: m.stem, type: m.type, box: m.box, picture: m.picture, why: m.why, busy: m.busy, slice: m.type && m.slices[0] })),
      ...layouts.map((a) => ({ id: a.id, name: a.id, label: `${say(a.title)}, assembled`, title: a.title, project: say(a.title), parts: Object.keys(a.parts || {}), at: 0, versions: [], tune: [] })),
    ].map((m) => ({ ...m, link: `${url}/#${m.id}` }));
    const about = (t) => (m) => (m.title === t.project || !t.project) && (m.stem ? t.models.includes(m.stem) : false);
    // A task whose models were all deleted by the person: nobody should work on it.
    const has = (list, t, name) => list.some((m) => m.kind !== "copy" && m.title === t.project && (m.stem || m.series) === name);
    const away = (t) => (!t.models.length || t.models.some((name) => models.some((m) => m.title === t.project && (m.stem || m.series) === name) || !(has(deleted, t, name) || has(gone, t, name))) ? ""
      : t.models.some((name) => has(deleted, t, name)) ? "its model is in the recycle bin: the person deleted it, so leave it" : "its model was deleted for good");
    return { url, records, all, say, tasks, about, away, deleted };
  }
  function find(all, name, deleted = []) {
    const want = bare(name), hits = all.filter((m) => [m.id, m.name, m.label, m.file, short3mf(m)].some((x) => x && bare(x) === want)).sort((a, b) => a.old - b.old || b.at - a.at);
    if (hits.length) return { ...hits[0], others: hits.slice(1) };
    if (deleted.some((m) => [m.id, m.stem, m.label, m.file].some((x) => x && bare(x) === want))) throw new Problem(`"${name}" is in the recycle bin: the person deleted it. They can put it back on the page.`);
    const near = similar(name, all.map((m) => m.name));
    throw new Problem(all.length ? `There is no model "${name}". ${near.length ? `Similar: ${near.join(", ")}.` : "See list_models."}` : "There are no models yet. Export an STL file into the folder.");
  }
  // From the file itself, once for each version of it.
  async function sizeOf(url, m) {
    if (!sizes.has(m.v)) {
      const mesh = pack(Buffer.from(await (await fetch(`${url}/api/model/${m.id}`, { signal: AbortSignal.timeout(60000) })).arrayBuffer())), low = [Infinity, Infinity, Infinity], high = low.map((n) => -n);
      for (let i = 0, n = mesh.readUInt32LE(0) * 3; i < n; i++) { const x = mesh.readFloatLE(8 + i * 4), k = i % 3; if (x < low[k]) low[k] = x; if (x > high[k]) high[k] = x; }
      sizes.set(m.v, high.map((n, k) => n - low[k]));
    }
    return sizes.get(m.v);
  }
  const controls = (m, say) => m.tune.map((c) => `${say(c.label)} ${c.value} mm (${c.min} to ${c.max})`).join("; ");
  const line = (t, say) => `#${t.id} [${t.status}] ${t.title}${t.project ? ` - ${say(t.project)}` : ""}${t.models.length ? `: ${t.models.join(", ")}` : ""}`;

  const DO = {
    async list_models({ search = "" }) {
      const { url, all, say, tasks, about } = await look(), want = search.toLowerCase(), open = [...tasks.values()].filter((t) => t.status !== "done");
      const found = all.filter((m) => [m.name, m.label, m.project, m.title].some((x) => x?.toLowerCase().includes(want))).sort((a, b) => a.project.localeCompare(b.project) || b.at - a.at), rows = [];
      for (const m of found.slice(0, 60)) {
        const size = m.type ? (m.box ? dims(m.box) : "") : m.stem ? await sizeOf(url, m).then(dims, () => "size unknown") : "", mine = open.filter((t) => about(t)(m)).map((t) => `#${t.id}`);
        rows.push([`- ${m.name}${m.label && m.label !== m.name ? ` (${m.label})` : ""}`, `project ${m.project}`, m.parts ? `assembly of ${m.parts.join(", ")}` : size, kindOf(m), m.slice?.seconds && `sliced: ${Math.round(m.slice.seconds / 60)} min, ${short(m.slice.grams, 1)} g`, m.at && `changed ${when(m.at)}`, m.old && "an old copy", m.versions.length && `${m.versions.length} earlier version${m.versions.length > 1 ? "s" : ""} kept`, m.tune.length && `can be changed on the page: ${controls(m, say)}`, mine.length && `open tasks ${mine.join(", ")}`, `id ${m.id}`, m.link].filter(Boolean).join(" | "));
      }
      if (!found.length) rows.push(all.length ? `Nothing contains "${search}". Without search you get all ${all.length}.` : "There are no models yet. Export an STL file into the folder.");
      if (found.length > rows.length) rows.push(`${found.length - rows.length} more; use search.`);
      return [`Page for the person: ${url}`, ...rows].join("\n");
    },
    async look_at_model({ model, ...how }, signal) {
      const many = (how.cuts?.length || 1) * (how.views?.length || 1);
      if (many > PICTURES) throw new Problem(`That would be ${many} pictures. Ask for at most ${PICTURES} at a time.`);
      const { url, all, say, deleted } = await look(), m = find(all, model, deleted);
      const mine = looking.then(async () => { // one at a time: each opens a browser
        signal.throwIfAborted();
        const out = await mkdtemp(path.join(tmpdir(), "models-viewer-mcp-"));
        try {
          const r = await takePictures({ ...how, model: m.id, url, out, signal, english: true });
          return { ...r, pictures: await Promise.all(r.files.map((f) => readFile(f.file, "base64"))) };
        } finally { await rm(out, { recursive: true, force: true }); }
      });
      looking = mine.catch(() => {});
      const r = await mine, span = r.size && ["X", "Y", "Z"].map((a, k) => `${a} ${short(r.low[k])} to ${short(r.high[k])}`).join(", "), names = (list) => list.slice(0, 12).map((p) => say(p.name) + (p.times > 1 ? ` x${p.times}` : "")).join(", ");
      return [{ type: "text", text: [
        `${m.name}, project ${m.project}${m.file ? `, file ${m.file}, changed ${when(m.at)}` : ""}`,
        r.size && `Size ${dims(r.size)} (${span})`, r.size && `Volume ${short(r.volume / 1000)} cm3`,
        !r.size ? "" : r.openEdges ? `Not closed: ${r.openEdges} edges are open${r.parts.length > 1 ? ` in ${names(r.parts.filter((p) => p.openEdges))}` : ""}. It may not print right, and the volume is not exact.` : "Closed (watertight)",
        r.parts.length > 1 && `Parts: ${names(r.parts)}`, m.tune.length && `Sizes in the design: ${controls(m, say)}`,
        ...r.notes.map((x) => `Note: ${say(x).replace(/--(?=[a-z])/g, "")}`),
        m.others.length && `Other models with this name: ${m.others.map((o) => `${o.id} (${o.project}, ${o.file})`).join("; ")}`,
        `On the page: ${m.link}`,
      ].filter(Boolean).join("\n") }, ...r.files.flatMap((f, i) => [{ type: "text", text: `Picture ${i + 1}: ${f.what}` }, { type: "image", data: r.pictures[i], mimeType: "image/png" }])];
    },
    async list_tasks({ status = "open", model }) {
      const { url, all, say, tasks, about, away, deleted } = await look(), m = model && find(all, model, deleted);
      const rows = [...tasks.values()].filter((t) => (status === "all" || (status === "open" ? t.status !== "done" : t.status === status)) && (!m || about(t)(m))).sort((a, b) => b.id - a.id);
      const shown = rows.slice(0, 80).map((t) => [line(t, say), away(t), t.log.some((e) => e.marks) && "marked on the model", `last ${t.log.at(-1).type} by ${t.log.at(-1).by === OWNER ? "the person" : t.log.at(-1).by}`, t.next && `the person should: ${t.next}`].filter(Boolean).join(" | "));
      return [`Page for the person: ${url}`, ...(shown.length ? shown : [`No tasks${status === "all" ? "" : ` with status ${status}`}${m ? ` for ${m.name}` : ""}.`]), ...(rows.length > 80 ? [`${rows.length - 80} more; give a status or a model.`] : [])].join("\n");
    },
    async read_task({ task }) {
      const { records, all, say, tasks, about, away } = await look(), t = tasks.get(task);
      if (!t) throw new Problem(`There is no task ${task}. See list_tasks.`);
      const lines = [line(t, say)], pictures = [], models = all.filter(about(t));
      for (const m of models) lines.push(`Model ${m.name}: ${m.link}${m.tune.length ? ` | sizes in the design now: ${controls(m, say)}` : ""}`);
      for (const [name, why] of Object.entries(t.hold)) lines.push(`Do not print ${name} yet: ${why}`);
      if (away(t)) lines.push(`Note: ${away(t)}.`);
      if (t.next) lines.push(`The person should: ${t.next}`);
      for (const q of t.ask) lines.push(`Asked: ${q.label}${q.unit ? ` in ${q.unit}` : ""}. Answer: ${t.answers[q.id] ?? "none yet"}`);
      for (const e of t.log) {
        lines.push("", `${when(e.at)} ${e.by === OWNER ? "the person" : e.by}, ${e.type}${e.status ? `, status ${e.status}` : ""}${e.text ? `:\n${e.text}` : ""}`);
        const doc = e.marks && readMarks(records, e.marks);
        if (e.marks && !doc) lines.push("The marks of this entry are gone.");
        if (!doc) continue;
        if (doc.text !== t.title && doc.text !== e.text) lines.push(doc.text);
        lines.push("Marked on the model (mm, in the STL file's own coordinates):");
        doc.marks.forEach((k, i) => {
          const big = k.normal.map(Math.abs), axis = big.indexOf(Math.max(...big)), now = all.find((m) => m.id === k.id), round = (a) => a.map((n) => Number(short(n)));
          let what = `at (${round(k.at).join(", ")})`, at = round(k.at), radius = 10;
          if (k.line?.length) {
            const span = [0, 1, 2].map((a) => { const n = k.line.map((p) => p[a]); return [Math.min(...n), Math.max(...n)]; });
            what = `circled or drawn over ${span.map(([a, b], n) => `${"XYZ"[n]} ${short(a)} to ${short(b)}`).join(", ")}, starting at (${at.join(", ")})`;
            at = round(span.map(([a, b]) => (a + b) / 2)); radius = Math.ceil(Math.max(...span.map(([a, b]) => b - a)) * 0.75) || 10;
          }
          lines.push(`${i + 1}. ${k.part} ${what}, ${k.inside ? "on a cut face" : `on a surface that faces ${k.normal[axis] > 0 ? "+" : "-"}${"XYZ"[axis]}`}${k.thick ? `, ${short(k.thick)} mm thick there` : ""}, picture ${pictures.length + k.shot + 1}`);
          lines.push(`   To look there: look_at_model ${JSON.stringify({ model: now?.name || k.part, at, radius })}`);
          if (now && now.v !== k.v) lines.push("   The model was changed after this was marked, so the place may be a little off.");
          if (!now) lines.push("   This model is no longer on the page.");
        });
        for (const f of doc.shots) pictures.push(path.join(records.marks, path.basename(f)));
      }
      const shown = await Promise.all(pictures.slice(0, PICTURES).map((f) => readFile(f, "base64").catch(() => null)));
      if (pictures.length > PICTURES) lines.push(`Only the first ${PICTURES} of ${pictures.length} pictures are shown.`);
      return [{ type: "text", text: lines.join("\n") }, ...shown.flatMap((data, i) => (data ? [{ type: "text", text: `Picture ${i + 1}: what the person saw, with their marks` }, { type: "image", data, mimeType: "image/jpeg" }] : [{ type: "text", text: `Picture ${i + 1} is gone.` }]))];
    },
    async add_task({ title, text = "", models = [], by }, signal, name) {
      const { url, records, all, say, deleted } = await look(), hits = models.map((m) => find(all, m, deleted)), project = hits[0]?.title || "";
      if (hits.some((m) => m.title !== project)) throw new Problem("These models are in different projects. Add one task for each project.");
      const t = writeTask(records, { title, text, by: author(by, name), project, models: hits.map((m) => m.stem).filter(Boolean) });
      return `Added ${line(t, say)}\n${hits[0]?.link || url}`;
    },
    async update_task({ task, text, status, type = "note", next, by }, signal, name) {
      const { url, records, tasks, all, say, about } = await look();
      if (!tasks.has(task)) throw new Problem(`There is no task ${task}. See list_tasks.`);
      const t = writeTask(records, { id: task, text, status, type, next, by: author(by, name) }), m = all.find(about(t));
      return `Saved: ${line(t, say)}\n${m?.link || url}`;
    },
  };
  function author(given, name) {
    const by = given?.trim() || name || "agent";
    if (by === OWNER) throw new Problem("Give your own name, not the person's.");
    return by.slice(0, 40);
  }

  const send = (x) => output(JSON.stringify({ jsonrpc: "2.0", ...x }) + "\n");
  const fail = (code, message, data) => Object.assign(new Error(message), { rpc: { code, message, ...(data && { data }) } });
  async function call(params, signal, name) {
    const known = TOOLS.find((t) => t.name === params?.name);
    if (!known) throw fail(-32602, `Unknown tool: ${params?.name}`);
    const given = params.arguments ?? {}, bad = wrong(given, known.inputSchema, "arguments");
    try {
      if (bad) throw new Problem(bad);
      const content = await DO[known.name](given, signal, name);
      return { content: typeof content === "string" ? [{ type: "text", text: content }] : content };
    } catch (e) {
      if (signal.aborted) throw e;
      const expected = e instanceof Problem || e instanceof Refused;
      if (!expected) console.error(e);
      return { content: [{ type: "text", text: (expected ? e.message : `It did not work: ${e.message}`).replace(/--(?=[a-z])/g, "") }], isError: true };
    }
  }
  async function answer(method, params, signal) {
    const meta = params?._meta, version = meta?.["io.modelcontextprotocol/protocolVersion"], self = { "io.modelcontextprotocol/serverInfo": ABOUT };
    const early = version === undefined && method !== "server/discover";
    if (!early) { // every request says who asks and in which version
      if (version === undefined || typeof meta["io.modelcontextprotocol/clientCapabilities"] !== "object") throw fail(-32602, "_meta needs io.modelcontextprotocol/protocolVersion and io.modelcontextprotocol/clientCapabilities");
      if (!NOW.includes(version)) throw fail(-32022, "Unsupported protocol version", { supported: [...NOW, ...BEFORE], requested: version });
    }
    const client = meta?.["io.modelcontextprotocol/clientInfo"], name = early ? caller : client?.title || client?.name;
    const whole = (result, cache) => (early ? result : { resultType: "complete", ...result, ...(cache && { ttlMs: 3600000, cacheScope: "public" }), _meta: self });
    if (method === "server/discover") return whole({ supportedVersions: [...NOW, ...BEFORE], capabilities: { tools: {} }, instructions: INSTRUCTIONS }, true);
    if (method === "tools/list") return whole({ tools: TOOLS }, true);
    if (method === "tools/call") return whole(await call(params, signal, name));
    if (early && method === "initialize") {
      caller = params?.clientInfo?.title || params?.clientInfo?.name || "";
      return { protocolVersion: BEFORE.includes(params?.protocolVersion) ? params.protocolVersion : BEFORE[0], capabilities: { tools: {} }, serverInfo: ABOUT, instructions: INSTRUCTIONS };
    }
    if (early && method === "ping") return {};
    throw fail(-32601, `Method not found: ${method}`);
  }
  async function receive(text) {
    if (!text.trim()) return;
    let m;
    try { m = JSON.parse(text); } catch { return send({ id: null, error: { code: -32700, message: "Parse error" } }); }
    if (m?.jsonrpc !== "2.0" || typeof m.method !== "string") return m && ("result" in m || "error" in m) ? undefined : send({ id: m?.id ?? null, error: { code: -32600, message: "Invalid Request" } });
    if (m.id === undefined) { // a notification: never answered
      if (m.method === "notifications/cancelled") running.get(m.params?.requestId)?.abort(new Problem("cancelled"));
      return;
    }
    const stop = new AbortController();
    running.set(m.id, stop);
    try {
      const result = await answer(m.method, m.params, stop.signal);
      if (!stop.signal.aborted) send({ id: m.id, result });
    } catch (e) {
      if (!stop.signal.aborted) send({ id: m.id, error: e.rpc || { code: -32603, message: e.message } });
    } finally { running.delete(m.id); }
  }
  const lines = createInterface({ input, crlfDelay: Infinity });
  lines.on("line", receive);
  async function end() { // a picture that is being taken closes its browser first
    for (const stop of running.values()) stop.abort(new Problem("stopped"));
    await Promise.race([looking, new Promise((r) => setTimeout(r, 6000))]);
  }
  return { end, closed: new Promise((r) => lines.once("close", r)) };
}
