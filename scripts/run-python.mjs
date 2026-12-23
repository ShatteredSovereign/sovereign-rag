#!/usr/bin/env node
/**
 * Run Python commands with whichever interpreter exists (python3 or python).
 * Pass one or more commands separated by a literal "&&" argument.
 */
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

const groups = [[]];
for (const arg of process.argv.slice(2)) {
  if (arg === "&&") groups.push([]);
  else groups[groups.length - 1].push(arg);
}
for (const group of groups) {
  if (group.length === 0) continue;
  const r = spawnSync(python, group, { stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
