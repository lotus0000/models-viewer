// The task file when several programs write it at the same time, and when one of them dies.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { readTasks, writeTask } from "../tasks.mjs";

const HERE = path.join(import.meta.dirname, ".."), dir = await mkdtemp(path.join(tmpdir(), "models-viewer-tasks-"));
after(() => rm(dir, { recursive: true, force: true }));
const at = (name) => ({ tasks: path.join(dir, name, "tasks.jsonl"), marks: path.join(dir, name, "marks"), printlog: path.join(dir, name, "printlog") });
const command = (where, ...args) => new Promise((ok) => execFile(process.execPath, [path.join(HERE, "model-tasks.mjs"), ...args], { env: { ...process.env, MODEL_TASKS_FILE: where.tasks, MODELS_MARKS: where.marks, MODELS_PRINTLOG: where.printlog } }, (e, out, err) => ok({ code: e ? e.code : 0, out, err })));

test("50 tasks added at the same time get 50 numbers", async () => {
  const where = at("many"), said = await Promise.all(Array.from({ length: 50 }, (_, i) => command(where, "add", `task ${i}`, "--by=Tester", `--text=${"x".repeat(5000)}`, "--next=x")));
  assert.deepEqual(said.filter((r) => r.code || r.err), []);
  const lines = readFileSync(where.tasks, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)); // throws on a broken line
  assert.deepEqual(lines.map((l) => l.task), Array.from({ length: 50 }, (_, i) => i + 1));
  assert.equal(new Set(lines.map((l) => l.title)).size, 50);
  assert.equal(new Set(said.map((r) => r.out.match(/task (\d+)/)[1])).size, 50);
});
test("a writer that was killed blocks nobody, and its half line is dropped", async () => {
  const where = at("killed");
  writeTask(where, { title: "first", by: "Tester" });
  const holder = spawn(process.execPath, ["--input-type=module", "-e", `import { locked } from ${JSON.stringify(new URL("../tasks.mjs", import.meta.url).href)}; locked(${JSON.stringify(where)}, () => { process.stdout.write("held"); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); });`], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((r) => holder.stdout.once("data", r));
  assert.throws(() => writeTask({ ...where }, { title: "too early", by: "Tester" }, 200), /writing tasks for too long/);
  appendFileSync(where.tasks, '{"task": 2, "by": "Tester", "ti');
  const waiting = command(where, "add", "second", "--by=Tester", "--next=x"); // started while the lock is held
  await new Promise((r) => setTimeout(r, 500));
  holder.kill("SIGKILL");
  const since = Date.now(), r = await waiting;
  assert.deepEqual([r.code, r.err], [0, ""]);
  assert.ok(Date.now() - since < 3000, `waited ${Date.now() - since} ms`);
  assert.deepEqual([...readTasks(where).values()].map((t) => [t.id, t.title]), [[1, "first"], [2, "second"]]);
  assert.equal(readFileSync(where.tasks, "utf8").trimEnd().split("\n").length, 2);
});
test("wrong use is refused without writing anything", async () => {
  const where = at("wrong");
  for (const args of [["add", "x"], ["add", " ", "--by=Tester"], ["add", "x", "--by=Tester", "--status=later"], ["log", "9", "--by=Tester", "--type=note", "--text=x"], ["what"]]) assert.notEqual((await command(where, ...args)).code, 0, args.join(" "));
  assert.equal(readTasks(where).size, 0);
});
test("only a project that the page of these tasks does not know is warned about", async () => {
  const where = at("names"), add = (project) => command(where, "add", "x", "--by=Tester", "--next=x", `--project=${project}`), names = (body) => writeFile(path.join(dir, "names", "names.json"), body);
  await mkdir(path.join(dir, "names"));
  assert.equal((await add("anything")).err, ""); // no names.json: nothing is known
  await names("[]");
  assert.equal((await add("anything")).err, "");
  await names('[{ "title": "lamp" }]');
  assert.equal((await add("lamp")).err, "");
  assert.match((await add("lmap")).err, /^warning: project "lmap".*Folders: lamp, /);
});
