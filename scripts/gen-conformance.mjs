#!/usr/bin/env node
/**
 * Regenerate conformance/cases/<id>/expected.json from the built TypeScript library.
 * Inputs are the source of truth; run after an intentional behaviour change and review the diff.
 *   node scripts/gen-conformance.mjs   (compiles to .conformance-gen/, then deletes it)
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";


const repo = new URL("../", import.meta.url).pathname;
const out = repo + ".conformance-gen";
rmSync(out, { recursive: true, force: true });
const tsc = spawnSync(process.platform === "win32" ? "npx.cmd" : "npx", ["tsc", "-p", "tsconfig.json", "--noEmit", "false", "--outDir", ".conformance-gen", "--declaration", "false"], { cwd: repo, encoding: "utf8", shell: process.platform === "win32" });
if (tsc.status !== 0) {
  console.error(tsc.stdout + tsc.stderr);
  process.exit(1);
}
const { runCase } = await import("../.conformance-gen/test/conformanceRunner.js");
const dir = repo + "conformance/";
const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
for (const c of manifest.cases) {
  const input = JSON.parse(readFileSync(join(dir, c.input), "utf8"));
  writeFileSync(join(dir, c.expected), JSON.stringify(runCase(input), null, 2) + "\n", "utf8");
}
console.log("wrote " + String(manifest.cases.length) + " expected files");
rmSync(out, { recursive: true, force: true });
void mkdirSync;
