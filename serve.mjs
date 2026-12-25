// A private copy of the server on a free port, with everything it reads and writes in `dir`. For tests and for shot.mjs.
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import path from "node:path";

async function freePort() {
  const probe = createServer().listen(0, "127.0.0.1");
  await new Promise((r) => probe.once("listening", r));
  const { port } = probe.address();
  await new Promise((r) => probe.close(r));
  return port;
}
export async function serve(dir, env = {}) {
  const port = await freePort(), at = (name) => path.join(dir, name);
  const server = spawn(process.execPath, [path.join(import.meta.dirname, "server.mjs")], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, MODELS_PORT: port, MODELS_CONFIG: at("config.json"),
    MODELS_LAYOUTS: at("layouts"), MODELS_TUNE: at("tune.json"), MODELS_VERSIONS: at("versions"), MODELS_PRINTLOG: at("printlog"), MODELS_MARKS: at("marks"), MODEL_TASKS_FILE: at("tasks.jsonl"), ...env } });
  let log = "";
  for (const s of [server.stdout, server.stderr]) s.on("data", (d) => { log += d; });
  const gone = new Promise((r) => server.once("exit", r));
  const stop = async () => { server.kill(); await gone; };
  for (let i = 0; !log.includes("listening"); i++) {
    if (i > 200 || server.exitCode !== null) { await stop(); throw new Error("server did not start: " + log); }
    await new Promise((r) => setTimeout(r, 50));
  }
  return { url: `http://127.0.0.1:${port}`, stop, log: () => log };
}
