// Tarball smoke test: npm pack, check the shipped file list, install the tarball into an empty
// project, import the library entry point, and run the CLI from the installed package.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const win = process.platform === "win32";
const work = mkdtempSync(join(tmpdir(), "sovereign-rag-pack-"));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

function fail(message) {
  console.error("pack smoke failed: " + message);
  process.exitCode = 1;
  throw new Error(message);
}

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", shell: win });
  if (r.status !== 0) fail(cmd + " " + args.join(" ") + " exited " + String(r.status) + "\n" + r.stdout + "\n" + r.stderr);
  return r;
}

try {
  run("npm", ["pack", "--pack-destination", work, "--silent"], root);
  const tgz = readdirSync(work).find((f) => f.endsWith(".tgz"));
  if (!tgz) fail("npm pack produced no tarball");
  const listing = run("tar", ["-tzf", join(work, tgz)], work).stdout.split(/\r?\n/).filter(Boolean).map((f) => f.replace(/^package\//, ""));
  for (const needed of ["dist/index.js", "dist/index.d.ts", "dist/bin.js", "python/graph_port.py", "README.md", "CHANGELOG.md", "LICENSE"]) {
    if (!listing.includes(needed)) fail("tarball is missing " + needed);
  }
  for (const f of listing) {
    if (/^(test|coverage|src)\//.test(f) || f.endsWith(".sqlite")) fail("tarball ships " + f);
  }

  const app = join(work, "app");
  mkdirSync(app);
  run("npm", ["init", "-y"], app);
  run("npm", ["install", join(work, tgz), "--no-audit", "--no-fund"], app);

  const entry = pathToFileURL(join(app, "node_modules", "sovereign-rag", "dist", "index.js")).href;
  const api = await import(entry);
  for (const name of ["Graph", "buildBundle", "chunkDocument", "searchChunks", "ingestMarkdown"]) {
    if (!(name in api)) fail("library entry point does not export " + name);
  }
  for (const name of ["runCli", "startViewerServer", "checkForUpdate", "buildFeedbackUrl"]) {
    if (name in api) fail("library entry point leaks internal export " + name);
  }

  const installedBin = join(app, "node_modules", "sovereign-rag", "dist", "bin.js");
  const cli = (args, expectCode) => {
    const r = spawnSync(process.execPath, [installedBin, ...args], { cwd: app, encoding: "utf8" });
    if (r.status !== expectCode) fail("sovereign-rag " + args.join(" ") + " exited " + String(r.status) + ", expected " + String(expectCode));
    return r.stdout;
  };
  if (cli(["--version"], 0) !== pkg.version + "\n") fail("--version did not print " + pkg.version);
  cli(["-v"], 0);
  if (!cli(["--help"], 0).includes("Usage: sovereign-rag <command> [options]")) fail("--help did not print the full usage");
  cli(["build", "--help"], 0);
  cli([], 2);
  cli(["no-such-command"], 2);
  cli(["build"], 2);
  cli(["--bogus"], 2);
  cli(["-Z"], 2);
  cli(["check-update", "--changelog"], 2);
  cli(["whats-new"], 2);
  const notes = cli(["check-update", "--json"], 0);
  const delta = JSON.parse(notes);
  if (delta.network !== false) fail("check-update must stay local and report network: false");
  const statePath = join(app, "whats-new.json");
  cli(["whats-new", "--state", statePath, "--json"], 0);
  cli(["whats-new", "--state", statePath, "--dismiss"], 0);

  writeFileSync(join(app, "policy.md"), "# Policy\n\nThe audit reserve is reviewed every quarter.\n", "utf8");
  cli(["build", "policy.md", "--issuer", "acme", "--tenant", "t1", "--out", "bundle.json"], 0);
  const report = JSON.parse(cli(["check", "bundle.json"], 0));
  if (report.ok !== true) fail("check did not verify the bundle it built");
  if (!cli(["search", "bundle.json", "audit reserve"], 0).includes("policy")) fail("search did not find the document");
  cli(["check", "missing.json"], 1);

  console.log("pack smoke: tarball contents, library entry point and CLI exit codes passed (" + String(listing.length) + " files)");
} finally {
  rmSync(work, { recursive: true, force: true });
}
