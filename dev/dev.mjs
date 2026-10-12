// `npm run dev`: starts the API server (port 8080, restarts on changes) and the web app (Vite, hot reload) together.
// The web app starts once the API says it's listening (or after 30 s), so there are no false "API isn't answering" warnings.
// Ctrl+C stops both. Run them separately with `npm run dev:server` and `npm run dev:web`.
import { spawn } from "node:child_process";

const procs = [];
let stopping = false;
function start(name, cmd, onLine) {
  const p = spawn(cmd, { shell: true, stdio: ["ignore", "pipe", "pipe"], env: process.env.NO_COLOR ? process.env : { ...process.env, FORCE_COLOR: "1" } });
  const tag = name === "api" ? "\x1b[35m[api]\x1b[0m " : "\x1b[36m[web]\x1b[0m ";
  const out = s => s.toString().split(/\r?\n/).filter(Boolean).forEach(l => { console.log(tag + l); onLine?.(l); });
  p.stdout.on("data", out); p.stderr.on("data", out);
  p.on("exit", code => { if (!stopping) { console.log(tag + `stopped (exit code ${code}) — stopping the other one too.`); stop(code ?? 1); } });
  procs.push(p);
}

let webStarted = false;
const startWeb = () => { if (webStarted || stopping) return; webStarted = true; start("web", "npm run dev:web"); };
start("api", "npm run dev:server", line => { if (line.includes("API listening")) startWeb(); });
setTimeout(startWeb, 30_000); // don't wait forever if the API is slow or stuck

function stop(code = 0) {
  if (stopping) return; stopping = true;
  for (const p of procs) {
    if (p.exitCode !== null) continue;
    if (process.platform === "win32") spawn("taskkill", ["/pid", String(p.pid), "/t", "/f"], { stdio: "ignore" });
    else p.kill("SIGTERM");
  }
  setTimeout(() => process.exit(code), 500);
}
process.on("SIGINT", () => stop(0)); process.on("SIGTERM", () => stop(0));
