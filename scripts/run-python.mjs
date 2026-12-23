#!/usr/bin/env node
/** Run Python commands with whichever interpreter exists: python3, then python. */
import { spawnSync } from "node:child_process";

const candidates = process.platform === "win32" ? ["python", "py", "python3"] : ["python3", "python"];
let python = null;
for (const c of candidates) {
  const probe = spawnSync(c, ["--version"], { encoding: "utf8" });
  if (!probe.error && probe.status === 0) {
    python = c;
    break;
  }
}
if (python === null) {
  console.error("No Python interpreter found (tried " + candidates.join(", ") + ").");
  process.exit(1);
}
for (const group of process.argv.slice(2).join(" ").split("&&").map((s) => s.trim()).filter(Boolean)) {
  const r = spawnSync(python, group.split(/\s+/), { stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
