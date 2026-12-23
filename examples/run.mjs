// Runnable example: builds a bundle from synthetic Markdown, OOXML JSON and PDF JSON with the
// built CLI, then checks, looks up, searches, exports and replays it. Run: npm run build && node examples/run.mjs
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const bin = fileURLToPath(new URL("../dist/bin.js", import.meta.url));
const data = (name) => join(here, "data", name);
const work = mkdtempSync(join(tmpdir(), "sovereign-rag-example-"));
const bundle = join(work, "bundle.json");
const snapshot = join(work, "snapshot.json");

function rag(args, expectCode = 0) {
  const shown = args.map((a) => (a.startsWith(work) ? a.slice(work.length + 1) : a.startsWith(here) ? "examples/" + a.slice(here.length) : a));
  console.log("\n$ sovereign-rag " + shown.join(" "));
  const r = spawnSync(process.execPath, [bin, ...args], { encoding: "utf8" });
  process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  if (r.status !== expectCode) {
    console.error("expected exit " + String(expectCode) + ", got " + String(r.status));
    process.exitCode = 1;
  }
  return r.stdout;
}

try {
  rag(["build", data("policy.md"), data("retention-schedule.md"), data("budget.ooxml.json"), data("lease.pdf.json"),
    "--issuer", "example-co", "--tenant", "fy2026", "--revision", "r1", "--out", bundle]);
  rag(["check", bundle]);
  rag(["lookup", bundle, "doc:policy"]);
  rag(["search", bundle, "audit reserve", "--limit", "3"]);
  const exported = rag(["export", bundle, "--out", snapshot]);
  const sha = /sha256=([0-9a-f]{64})/.exec(exported)?.[1];
  if (sha === undefined) throw new Error("export did not print a sha256");
  rag(["replay", bundle, snapshot, "--sha256", sha]);
  rag(["replay", bundle, snapshot, "--sha256", "0".repeat(64)], 1);
  rag(["no-such-command"], 2);
  if (process.exitCode !== 1) console.log("\nexample: all steps behaved as expected");
} finally {
  rmSync(work, { recursive: true, force: true });
}
