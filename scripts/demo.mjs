#!/usr/bin/env node
/**
 * Terminal demo for sovereign-rag: build a cited bundle from synthetic Markdown,
 * OOXML JSON and PDF JSON, search with query traces and citations, verify replay,
 * show tamper and cross-tenant rejection, then print real benchmark numbers.
 *
 * Run:  npm run demo
 * GIF:  npm run demo | python3 scripts/render-demo-gif.py docs/demo.gif   (needs Pillow)
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cli = join(root, "dist", "bin.js");
if (!existsSync(cli)) {
  console.error("dist/bin.js not found. Run npm run build first.");
  process.exit(1);
}
const work = mkdtempSync(join(tmpdir(), "sovereign-rag-demo-"));

function run(args) {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd: work, encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
const pad = (s, n) => String(s).padEnd(n);
const short = (h) => h.slice(0, 12) + "...";

try {
  writeFileSync(join(work, "policy.md"), "# Policy\nSee [[governs:doc:control]] and [[references:pdf:missing]].\n\n## Scope\nAudit reserve and cash flow are reviewed quarterly.\n");
  writeFileSync(join(work, "budget.json"), JSON.stringify({
    text: "--- Sheet: Summary ---\nAudit reserve 42000\nCash flow\n--- Sheet: Hidden ---\nSecret reserve",
    review: { tier: "review_required", flags: [{ code: "hidden_sheet", severity: "high", message: "Workbook contains a hidden sheet", samples: [{ format: "xlsx", sheet: "Hidden" }] }] },
  }));
  writeFileSync(join(work, "lease.json"), JSON.stringify({
    text: "Lease terms cash\fSignature audit reserve",
    review: { tier: "review_recommended", flags: [{ code: "ocr_low_confidence", severity: "warn", message: "Low OCR confidence", location: { page: 2 } }] },
  }));

  console.log("$ sovereign-rag build policy.md budget.json lease.json --issuer acme --tenant t1 --out bundle.json");
  const b = run(["build", "policy.md", "budget.json", "lease.json", "--issuer", "acme", "--tenant", "t1", "--out", "bundle.json"]);
  console.log("  " + b.out.trim());
  const bundle = JSON.parse(readFileSync(join(work, "bundle.json"), "utf8"));

  console.log("\n$ sovereign-rag lookup bundle.json doc:policy");
  const lk = JSON.parse(run(["lookup", "bundle.json", "doc:policy"]).out);
  for (const it of lk.items) {
    console.log("  " + pad(it.source + " --" + it.relation + "--> " + it.target, 44) + pad(it.status, 12) + it.evidence[1]);
  }

  console.log('\n$ sovereign-rag search bundle.json "audit reserve" --limit 3');
  const s = JSON.parse(run(["search", "bundle.json", "audit reserve", "--limit", "3"]).out);
  console.log("  " + pad("#", 3) + pad("score", 10) + pad("citation", 18) + pad("review", 20) + "queryTrace");
  s.hits.forEach((h, i) => {
    const trace = h.queryTrace.map((t) => t.term + " tf=" + String(t.tf) + " df=" + String(t.df)).join(", ");
    console.log("  " + pad(i + 1, 3) + pad(h.score.toFixed(4), 10) + pad(h.citation[1], 18) + pad(h.reviewTier ?? "-", 20) + trace);
  });

  console.log("\n$ sovereign-rag check bundle.json");
  const c = JSON.parse(run(["check", "bundle.json"]).out);
  console.log("  ok: " + String(c.ok) + "   nodes: " + String(c.nodeCount) + "   unresolved: " + String(c.unresolvedCount) + "   chunks: " + String(c.chunkCount) + "   flagged docs: " + String(c.flaggedDocuments));
  console.log("  graph sha256: " + c.graphSha256);

  run(["export", "bundle.json", "--out", "snapshot.json"]);
  console.log("\n$ sovereign-rag replay bundle.json snapshot.json --sha256 " + short(bundle.graphSha256));
  console.log("  " + run(["replay", "bundle.json", "snapshot.json", "--sha256", bundle.graphSha256]).out.replace(/\s+/g, " ").trim());
  const snap = readFileSync(join(work, "snapshot.json"));
  const t = Buffer.from(snap);
  t[t.indexOf('"t1"') + 1] = "9".charCodeAt(0);
  writeFileSync(join(work, "tampered.json"), t);
  console.log("$ sovereign-rag replay bundle.json tampered.json --sha256 " + short(bundle.graphSha256) + "   (1 byte changed)");
  const tr = run(["replay", "bundle.json", "tampered.json", "--sha256", bundle.graphSha256]);
  console.log("  rejected, exit " + String(tr.code) + ": " + tr.err.trim().replace(/^Error: /, ""));

  console.log("\n$ sovereign-rag serve bundle.json --host 0.0.0.0 --once");
  const sv = run(["serve", "bundle.json", "--host", "0.0.0.0", "--once"]);
  console.log("  refused, exit " + String(sv.code) + ": " + sv.err.trim().replace(/^Error: /, ""));

  const report = join(root, "docs", "benchmarks.md");
  if (existsSync(report)) {
    const md = readFileSync(report, "utf8").split("\n");
    const rows = md.filter((l) => /^\| \d+ \|/.test(l)).map((l) => l.split("|").map((x) => x.trim()));
    console.log("\nBenchmark (npm run bench, synthetic seeded corpus)");
    console.log("  " + pad("docs", 7) + pad("chunks", 8) + pad("build", 10) + pad("search", 10) + pad("check", 10) + "replay");
    for (const r of rows) {
      console.log("  " + pad(r[1], 7) + pad(r[3], 8) + pad(r[5] + " ms", 10) + pad(r[8] + " ms", 10) + pad(r[9] + " ms", 10) + r[11] + " ms");
    }
    const iso = md.find((l) => l.includes("Cross-tenant or cross-issuer hits"));
    const par = md.find((l) => l.startsWith("| Canonical export bytes identical"));
    if (iso) console.log("  " + iso.replace(/^- /, "").replace(/\*\*/g, ""));
    if (par) console.log("  TS vs Python canonical export bytes identical: " + (par.split("|")[2] ?? "").trim().split(" ")[0]);
  }
  console.log("\nAll inputs are synthetic.");
} finally {
  rmSync(work, { recursive: true, force: true });
}
