#!/usr/bin/env node
/**
 * Reproducible benchmark and stress test for sovereign-rag.
 *
 * Run:   npm run bench            (builds dist/, runs, writes docs/benchmarks.md)
 *        npm run bench -- --json  (also prints the raw JSON result)
 *
 * All inputs are synthetic and generated from a fixed seed (scripts/lib/corpus.mjs).
 * The script runs the built CLI (dist/bin.js) as child processes, so timings
 * include Node start-up, exactly as a user experiences the tool.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir as osTmpdir } from "node:os";
import { cpus, platform, release, tmpdir, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { writeCorpus } from "./lib/corpus.mjs";
import { escapeMarkdownCell } from "./lib/markdownCell.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cli = join(root, "dist", "bin.js");
const SEED = 20261222;
if (!existsSync(cli)) {
  console.error("dist/bin.js not found. Run npm run build first.");
  process.exit(1);
}
const lib = await import(new URL("../dist/index.js", import.meta.url).href);
const hasProc = existsSync("/proc/self/status");


/**
 * Cross-platform CLI launcher. Windows caps a command line at 32,767 characters,
 * so for long argument lists (thousands of input files) the built CLI runs
 * in-process inside a fresh Node child through this tiny bootstrap instead of
 * being spawned with every path on the command line.
 */
const benchArgFiles = [];
const cliUrl = new URL("../dist/bin.js", import.meta.url).href;
let argsFileCounter = 0;
function cliSpawnArgs(args) {
  const direct = [cli, ...args];
  if (process.platform !== "win32" || direct.join(" ").length < 24000) return direct;
  // Hand the argument list over in a file so the command line itself stays short.
  const argsFile = join(osTmpdir(), "sovereign-rag-bench-args-" + String(process.pid) + "-" + String(argsFileCounter++) + ".json");
  writeFileSync(argsFile, JSON.stringify(args), "utf8");
  benchArgFiles.push(argsFile);
  const boot = "const fs=await import('node:fs');process.argv=[process.argv[0],process.argv[1],...JSON.parse(fs.readFileSync(process.argv[2],'utf8'))];await import(process.argv[1]);";
  return ["--input-type=module", "-e", boot, cliUrl, argsFile];
}

const work = mkdtempSync(join(tmpdir(), "sovereign-rag-bench-run-"));
const cleanup = [work];
const failures = [];

function check(ok, label) {
  if (!ok) failures.push(label);
  return ok;
}

function runCli(args, cwd = work) {
  const t0 = performance.now();
  const r = spawnSync(process.execPath, cliSpawnArgs(args), { cwd, encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, ms: performance.now() - t0 };
}

/** Peak resident set size (KiB) of a live Linux process, or 0 when /proc is unavailable. */
function vmHwmKb(pid) {
  if (!hasProc) return 0;
  try {
    const m = /VmHWM:\s+(\d+) kB/.exec(readFileSync("/proc/" + String(pid) + "/status", "utf8"));
    return m ? Number(m[1]) : 0;
  } catch {
    return 0;
  }
}

/** Median wall time and peak RSS of a CLI invocation (peak sampled from /proc while the child runs). */
async function timedCli(args, repeats = 3) {
  const runs = [];
  for (let i = 0; i < repeats; i += 1) {
    const t0 = performance.now();
    const child = spawn(process.execPath, cliSpawnArgs(args), { cwd: work, stdio: ["ignore", "pipe", "pipe"] });
    const out = [];
    const err = [];
    child.stdout.on("data", (d) => out.push(d));
    child.stderr.on("data", (d) => err.push(d));
    const done = new Promise((res) => child.on("close", (code) => res(code)));
    let peak = 0;
    let finished = false;
    done.then(() => { finished = true; });
    // Poll peak RSS until exit.
    const poll = (async () => {
      while (!finished) {
        peak = Math.max(peak, vmHwmKb(child.pid));
        await new Promise((res) => setTimeout(res, 2));
      }
      peak = Math.max(peak, vmHwmKb(child.pid));
    })();
    const rec = { done, poll, out, err, t0, getPeak: () => peak, code: null, ms: 0 };
    runs.push(rec);
    // Wait synchronously-ish: we need sequential runs, so block via spawnSync-free await below.
    // (Handled after loop.)
    rec.code = await done;
    await poll;
    runs[runs.length - 1].ms = performance.now() - t0;
  }
  const sorted = [...runs].sort((a, b2) => a.ms - b2.ms);
  const mid = sorted[Math.floor(sorted.length / 2)];
  return {
    code: mid.code,
    stdout: Buffer.concat(mid.out).toString("utf8"),
    stderr: Buffer.concat(mid.err).toString("utf8"),
    ms: mid.ms,
    peakRssKb: Math.max(...runs.map((r) => r.getPeak())),
    codes: runs,
  };
}

function median(fn, repeats = 5) {
  const times = [];
  let out;
  for (let i = 0; i < repeats; i += 1) {
    const t0 = performance.now();
    out = fn();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return { out, ms: times[Math.floor(times.length / 2)] };
}

const fmt = (n, d = 1) => Number(n).toFixed(d);
const errText = (s) => s.trim().replace(/^Error: /, "");

try {
  const sizes = [100, 1000, 5000];
  const scale = [];
  let bigBundlePath = null;
  let bigBundle = null;

  for (const n of sizes) {
    const corpusA = writeCorpus(n, SEED, "a");
    cleanup.push(corpusA.dir);
    const bytes = corpusA.files.reduce((s, f) => s + readFileSync(f).length, 0);
    const bundlePath = join(work, "bundle-" + String(n) + ".json");
    const b = await timedCli(["build", ...corpusA.files, "--issuer", "acme", "--tenant", "tenant-a", "--revision", "r1", "--out", bundlePath]);
    check(b.code === 0, "build " + String(n) + " exit " + String(b.code) + " " + b.stderr);
    const bundle = JSON.parse(readFileSync(bundlePath, "utf8"));
    const unresolvedEdges = JSON.parse(Buffer.from(bundle.graphExportBase64, "base64").toString("ascii")).edges.filter((e) => e[5].length > 0).length;

    const queries = ["audit reserve", "quarterly ledger variance", "invoice accrual", "lease payroll review", "ecart depreciat"];
    const searchTimes = [];
    for (const q of queries) {
      const s = await timedCli(["search", bundlePath, q, "--limit", "10"]);
      check(s.code === 0, "search " + String(n) + " exit");
      searchTimes.push(s.ms);
    }
    searchTimes.sort((a, b2) => a - b2);
    const c = await timedCli(["check", bundlePath]);
    check(c.code === 0 && JSON.parse(c.stdout).ok === true, "check " + String(n));
    const snap = join(work, "snapshot-" + String(n) + ".json");
    const e = await timedCli(["export", bundlePath, "--out", snap]);
    const rp = await timedCli(["replay", bundlePath, snap, "--sha256", bundle.graphSha256]);
    check(rp.code === 0, "replay " + String(n));

    scale.push({
      docs: n,
      inputKiB: bytes / 1024,
      chunks: bundle.chunks.length,
      unresolved: unresolvedEdges,
      buildMs: b.ms,
      buildRssMiB: b.peakRssKb / 1024,
      buildDocsPerSec: n / (b.ms / 1000),
      searchMs: searchTimes[Math.floor(searchTimes.length / 2)],
      checkMs: c.ms,
      exportMs: e.ms,
      replayMs: rp.ms,
    });
    if (n === sizes[sizes.length - 1]) {
      bigBundlePath = bundlePath;
      bigBundle = bundle;
    }
  }
  const bigN = sizes[sizes.length - 1];

  const again = writeCorpus(bigN, SEED, "a");
  cleanup.push(again.dir);
  const againPath = join(work, "bundle-again.json");
  const reb = runCli(["build", ...again.files, "--issuer", "acme", "--tenant", "tenant-a", "--revision", "r1", "--out", againPath]);
  const againBundle = JSON.parse(readFileSync(againPath, "utf8"));
  const deterministic = check(
    reb.code === 0 && againBundle.graphSha256 === bigBundle.graphSha256 && JSON.stringify(againBundle.chunks) === JSON.stringify(bigBundle.chunks),
    "deterministic rebuild",
  );

  const corpusB = writeCorpus(1000, SEED, "a");
  cleanup.push(corpusB.dir);
  const bundleBPath = join(work, "bundle-b.json");
  runCli(["build", ...corpusB.files, "--issuer", "acme", "--tenant", "tenant-b", "--revision", "r1", "--out", bundleBPath]);
  const bundleB = JSON.parse(readFileSync(bundleBPath, "utf8"));
  const bundleA1k = JSON.parse(readFileSync(join(work, "bundle-1000.json"), "utf8"));
  const mixed = [...bundleA1k.chunks, ...bundleB.chunks];
  const aIds = new Set(bundleA1k.chunks.map((ch) => ch.chunkId + "|" + ch.tenant));
  const bIds = new Set(bundleB.chunks.map((ch) => ch.chunkId + "|" + ch.tenant));
  const isoQueries = ["audit reserve", "ledger", "invoice", "lease", "variance reconcil", "payroll", "memo", "ecart"];
  let isoLeaks = 0;
  let isoHits = 0;
  const isoT0 = performance.now();
  for (const q of isoQueries) {
    const ra = lib.searchChunks(mixed, q, { issuer: "acme", tenant: "tenant-a", limit: 100 });
    const rb = lib.searchChunks(mixed, q, { issuer: "acme", tenant: "tenant-b", limit: 100 });
    const ro = lib.searchChunks(mixed, q, { issuer: "other", tenant: "tenant-a", limit: 100 });
    for (const h of ra.hits) if (!aIds.has(h.chunkId + "|tenant-a")) isoLeaks += 1;
    for (const h of rb.hits) if (!bIds.has(h.chunkId + "|tenant-b")) isoLeaks += 1;
    if (ro.hits.length !== 0 || ro.scopedChunks !== 0) isoLeaks += 1;
    if (ra.scopedChunks !== bundleA1k.chunks.length || rb.scopedChunks !== bundleB.chunks.length) isoLeaks += 1;
    isoHits += ra.hits.length + rb.hits.length;
  }
  const isoMs = performance.now() - isoT0;
  let graphCrossTenantRejected = false;
  try {
    const a = lib.replayBundleGraph(bundleA1k);
    const bCtx = lib.replayBundleGraph(bundleB).context;
    a.graph.export(bCtx);
  } catch (err) {
    graphCrossTenantRejected = /scope or snapshot changed/.test(String(err.message));
  }
  check(isoLeaks === 0, "tenant isolation leaks: " + String(isoLeaks));
  check(graphCrossTenantRejected, "graph cross-tenant export rejected");

  const hostile = [];
  const big = runCli(["search", bigBundlePath, "a".repeat(2001)]);
  hostile.push({ name: "Oversized search query (2,001 chars) via CLI", result: big.code !== 0 && /exceeds maximum length/.test(big.stderr) ? "rejected, exit " + String(big.code) : "NOT REJECTED", ok: big.code !== 0 });
  const hugeR = runCli(["search", bigBundlePath, "reserve ".repeat(249) + "reserve"]);
  hostile.push({ name: "Long query at the limit (repeated terms, under 2,000 chars)", result: "exit " + String(hugeR.code) + ", " + fmt(hugeR.ms) + " ms", ok: hugeR.code === 0 });
  const weird = runCli(["search", bigBundlePath, "../../etc/passwd \u0001\u001b[31m <script>alert(1)</" + "script> \u202e\u200b"]);
  hostile.push({ name: "Path traversal, control chars, HTML, bidi/zero-width in query", result: "exit " + String(weird.code) + ", treated as plain tokens", ok: weird.code === 0 });
  const badKey = runCli(["lookup", bigBundlePath, "../../etc/passwd"]);
  hostile.push({ name: "Lookup with invalid key (../../etc/passwd)", result: badKey.code !== 0 ? "rejected, exit " + String(badKey.code) : "NOT REJECTED", ok: badKey.code !== 0 });

  const snapPath = join(work, "snapshot-" + String(bigN) + ".json");
  const snapBytes = readFileSync(snapPath);
  const tampered = Buffer.from(snapBytes);
  const idx = tampered.indexOf("tenant-a");
  tampered[idx] = "b".charCodeAt(0);
  const tamperedPath = join(work, "snapshot-tampered.json");
  writeFileSync(tamperedPath, tampered);
  const tr = runCli(["replay", bigBundlePath, tamperedPath, "--sha256", bigBundle.graphSha256]);
  hostile.push({ name: "Replay snapshot with 1 byte changed (tenant-a to tenant-b)", result: tr.code !== 0 ? "rejected: " + errText(tr.stderr) : "NOT REJECTED", ok: tr.code !== 0 });

  const pretty = Buffer.from(JSON.stringify(JSON.parse(snapBytes.toString("ascii")), null, 2));
  const prettyPath = join(work, "snapshot-pretty.json");
  writeFileSync(prettyPath, pretty);
  const pr = runCli(["replay", bigBundlePath, prettyPath, "--sha256", createHash("sha256").update(pretty).digest("hex")]);
  hostile.push({ name: "Replay re-formatted (pretty-printed) snapshot with its own matching digest", result: pr.code !== 0 ? "rejected: " + errText(pr.stderr) : "NOT REJECTED", ok: pr.code !== 0 });

  const wrongPin = runCli(["replay", bigBundlePath, snapPath, "--sha256", "0".repeat(64)]);
  hostile.push({ name: "Replay with wrong external SHA-256 pin", result: wrongPin.code !== 0 ? "rejected: " + errText(wrongPin.stderr) : "NOT REJECTED", ok: wrongPin.code !== 0 });

  const tamperedBundle = { ...bigBundle, chunks: bigBundle.chunks.map((ch, i) => (i === 0 ? { ...ch, tenant: "tenant-b" } : ch)) };
  const tbPath = join(work, "bundle-tampered.json");
  writeFileSync(tbPath, JSON.stringify(tamperedBundle));
  const tbc = runCli(["check", tbPath]);
  let tbcErrors = "";
  try { tbcErrors = JSON.parse(tbc.stdout).errors.join("; "); } catch { tbcErrors = errText(tbc.stderr); }
  hostile.push({ name: "check on bundle with one chunk moved to another tenant", result: tbc.code !== 0 ? "rejected, exit " + String(tbc.code) + ": " + tbcErrors : "NOT REJECTED", ok: tbc.code !== 0 });

  const serveBad = runCli(["serve", bigBundlePath, "--host", "0.0.0.0", "--port", "0", "--once"]);
  hostile.push({ name: "serve --host 0.0.0.0", result: serveBad.code !== 0 && /non-loopback/.test(serveBad.stderr) ? "refused, exit " + String(serveBad.code) : "NOT REFUSED", ok: serveBad.code !== 0 });
  for (const h of hostile) check(h.ok, "hostile: " + h.name);

  const py = process.platform === "win32" ? "python" : "python3";
  const pyScript = [
    "import base64, hashlib, json, sys, time",
    "sys.path.insert(0, sys.argv[1])",
    "from graph_port import Citation, Context, Edge, Graph, Node, Scope",
    "bundle = json.load(open(sys.argv[2], encoding='utf-8'))",
    "raw = base64.b64decode(bundle['graphExportBase64'])",
    "doc = json.loads(raw.decode('ascii'))",
    "scope = Scope(*bundle['scope'])",
    "ctx = Context(scope, bundle['revision'], frozenset(Citation(d, a) for d, a in bundle['allowed']))",
    "nodes = [Node(scope, k, Citation(d, a)) for k, d, a in doc['nodes']]",
    "edges = [Edge(scope, s, r, t, Citation(d, a)) for s, r, t, d, a, _ in doc['edges']]",
    "t0 = time.perf_counter(); g = Graph.build(ctx, nodes, edges); out = g.export(ctx); t1 = time.perf_counter()",
    "digest = hashlib.sha256(out).hexdigest()",
    "rp = Graph.replay(ctx, raw, bundle['graphSha256'])",
    "print(json.dumps({'hex': out.hex(), 'sha256': digest, 'replaySha': hashlib.sha256(rp.export(ctx)).hexdigest(), 'buildExportMs': (t1 - t0) * 1000, 'nodes': len(doc['nodes']), 'edges': len(doc['edges'])}))",
  ].join("\n");
  const pyT0 = performance.now();
  const pyRun = spawnSync(py, ["-c", pyScript, join(root, "python"), bigBundlePath], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const pyWall = performance.now() - pyT0;
  check(pyRun.status === 0, "python parity run: " + pyRun.stderr);
  const pyOut = pyRun.status === 0 ? JSON.parse(pyRun.stdout) : { hex: "", sha256: "", replaySha: "", buildExportMs: 0, nodes: 0, edges: 0 };
  const tsExport = Buffer.from(bigBundle.graphExportBase64, "base64");
  const bytesEqual = check(tsExport.toString("hex") === pyOut.hex, "TS/Python export bytes differ");
  const digestEqual = check(bigBundle.graphSha256 === pyOut.sha256 && pyOut.replaySha === bigBundle.graphSha256, "TS/Python digest differ");
  const pyVersion = spawnSync(py, ["--version"], { encoding: "utf8" });

  const chunksBig = bigBundle.chunks;
  const micro = median(() => lib.searchChunks(chunksBig, "audit reserve ledger", { issuer: "acme", tenant: "tenant-a", limit: 10 }), 7);
  const microReplay = median(() => lib.replayBundleGraph(bigBundle), 5);

  const pyVer = (pyVersion.stdout || pyVersion.stderr).trim();
  const lines = [];
  lines.push("# sovereign-rag benchmark and stress report", "");
  lines.push("Reproduce with one command (builds dist/, runs every check below, rewrites this file):", "");
  lines.push("```bash", "npm ci", "npm run bench", "```", "");
  lines.push("All inputs are synthetic and generated from a fixed seed (" + String(SEED) + ") by scripts/lib/corpus.mjs: about half Markdown, a quarter sovereign-ooxml-text-extract JSON, and a quarter sovereign-pdf-extract JSON (with form-feed page breaks and review flags). Timings are medians of 3 CLI runs and include Node start-up. Peak RSS is the child process peak resident set (VmHWM) sampled from /proc on Linux. On Windows, a build with thousands of input files would exceed the 32,767-character command-line limit, so argument lists longer than about 24,000 characters run the same built CLI in-process inside a fresh Node child.", "");
  lines.push("## Environment", "");
  lines.push("| Item | Value |", "| --- | --- |");
  lines.push("| OS | " + platform() + " " + release() + " |");
  lines.push("| CPU | " + (cpus()[0]?.model ?? "unknown") + " (" + String(cpus().length) + " logical cores) |");
  lines.push("| RAM | " + (totalmem() / 1024 ** 3).toFixed(1) + " GiB |");
  lines.push("| Node | " + process.version + " |");
  lines.push("| Python | " + pyVer + " |");
  lines.push("");
  lines.push("## Scale: build, search, check, export, replay (CLI)", "");
  lines.push("| Docs | Input | Chunks | Unresolved edges | build (ms) | build peak RSS (MiB) | build docs/s | search (ms) | check (ms) | export (ms) | replay (ms) |");
  lines.push("| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const s of scale) {
    lines.push("| " + [s.docs, fmt(s.inputKiB, 0) + " KiB", s.chunks, s.unresolved, fmt(s.buildMs), s.buildRssMiB > 0 ? fmt(s.buildRssMiB) : "n/a", fmt(s.buildDocsPerSec, 0), fmt(s.searchMs), fmt(s.checkMs), fmt(s.exportMs), fmt(s.replayMs)].join(" | ") + " |");
  }
  lines.push("");
  lines.push("In-process library timings on the " + String(bigN) + "-doc bundle (" + String(chunksBig.length) + " chunks): BM25 searchChunks median " + fmt(micro.ms, 2) + " ms, replayBundleGraph (digest check + canonical replay) median " + fmt(microReplay.ms, 2) + " ms.", "");
  lines.push("## Determinism", "");
  lines.push("- Rebuilding the " + String(bigN) + "-doc corpus from the same seed produced " + (deterministic ? "an identical" : "a DIFFERENT") + " canonical graph SHA-256 (" + bigBundle.graphSha256 + ") and identical chunk IDs.", "");
  lines.push("## Multi-tenant isolation", "");
  lines.push("- Mixed " + String(mixed.length) + " chunks from tenant-a and tenant-b (same content, different tenant) and ran " + String(isoQueries.length) + " queries per scope in " + fmt(isoMs) + " ms.");
  lines.push("- Cross-tenant or cross-issuer hits: **" + String(isoLeaks) + "**. Hits returned inside the correct scope: " + String(isoHits) + ".");
  lines.push("- Exporting the tenant-a graph with the tenant-b context was " + (graphCrossTenantRejected ? "rejected (scope or snapshot changed)" : "NOT rejected") + ".", "");
  lines.push("## Hostile and adversarial inputs", "");
  lines.push("| Case | Result |", "| --- | --- |");
  for (const h of hostile) lines.push("| " + h.name + " | " + escapeMarkdownCell(h.result) + " |");
  lines.push("| Unresolved links preserved through export/replay | " + String(scale[scale.length - 1].unresolved) + " unresolved edges kept in the canonical export and replayed |", "");
  lines.push("## Cross-language parity (TypeScript vs python/graph_port.py)", "");
  lines.push("| Check | Result |", "| --- | --- |");
  lines.push("| Canonical export bytes identical | " + (bytesEqual ? "yes" : "NO") + " (" + String(tsExport.length) + " bytes, " + String(pyOut.nodes) + " nodes, " + String(pyOut.edges) + " edges) |");
  lines.push("| SHA-256 digest identical | " + (digestEqual ? "yes" : "NO") + " (" + bigBundle.graphSha256 + ") |");
  lines.push("| Python build + export + replay | " + fmt(pyOut.buildExportMs, 2) + " ms in-process (" + fmt(pyWall) + " ms including interpreter start) |", "");
  lines.push("## Limits", "");
  lines.push("- Timings depend on the machine; compare runs on the same hardware.");
  lines.push("- BM25 is lexical. Isolation checks prove scope filtering, not authentication: the caller supplies the scope.");
  lines.push("- Peak RSS includes the Node runtime itself.", "");
  lines.push(failures.length === 0 ? "**Overall: all checks passed.**" : "**Overall: FAILED checks:** " + failures.join("; "));
  writeFileSync(join(root, "docs", "benchmarks.md"), lines.join("\n") + "\n", "utf8");
  console.log(lines.join("\n"));
  if (process.argv.includes("--json")) console.log(JSON.stringify({ scale, failures }, null, 2));
  process.exitCode = failures.length === 0 ? 0 : 1;
} finally {
  for (const d of cleanup) rmSync(d, { recursive: true, force: true });
  for (const f of benchArgFiles) rmSync(f, { force: true });
}
