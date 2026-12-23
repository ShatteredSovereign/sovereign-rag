/**
 * Seeded, 100% synthetic corpus generator shared by the benchmark and demo.
 * Deterministic: the same seed always produces byte-identical inputs.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TOPICS = ["audit", "reserve", "ledger", "variance", "reconcil", "invoice", "accrual", "depreciat", "payroll", "lease"];
const NOUNS = ["report", "schedule", "policy", "control", "balance", "journal", "entry", "memo", "review", "summary"];
const ADJS = ["quarterly", "monthly", "annual", "interim", "adjusted", "pending", "approved", "draft"];

/** Mulberry32 seeded PRNG. */
export function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(rand, arr) {
  return arr[Math.floor(rand() * arr.length)];
}

function sentence(rand, i) {
  const words = [pick(rand, ADJS), pick(rand, TOPICS), pick(rand, NOUNS), "amount", String(1000 + Math.floor(rand() * 90000))];
  if (i % 7 === 0) words.push(pick(rand, TOPICS) + "é", "\u00e9cart");
  return words.join(" ") + ".";
}

function markdownDoc(rand, idx) {
  const lines = ["# Document " + String(idx), sentence(rand, 1)];
  if (idx % 5 === 0) lines.push("See [[references:doc:missing-" + String(idx) + "]] for the prior period.");
  if (idx > 0 && idx % 3 === 0) lines.push("Governed by [[governs:doc:doc-" + String(idx - 1) + "]].");
  for (let s = 0; s < 3; s += 1) {
    lines.push("", "## Section " + String(s + 1));
    for (let l = 0; l < 8; l += 1) lines.push(sentence(rand, l + s));
  }
  return lines.join("\n") + "\n";
}

function ooxmlJson(rand, idx) {
  const lines = [];
  for (let s = 0; s < 3; s += 1) {
    lines.push("--- Sheet: Sheet" + String(s + 1) + " ---");
    for (let l = 0; l < 10; l += 1) lines.push(sentence(rand, l));
  }
  const flagged = idx % 4 === 0;
  return JSON.stringify({
    text: lines.join("\n"),
    truncated: false,
    entryLimitReached: false,
    review: flagged
      ? { tier: "review_required", flags: [{ code: "hidden_sheet", severity: "high", message: "Workbook contains a hidden sheet", samples: [{ format: "xlsx", sheet: "Sheet3" }] }] }
      : { tier: "clean", flags: [] },
  });
}

function pdfJson(rand, idx) {
  const pages = [];
  for (let p = 0; p < 4; p += 1) {
    const lines = ["Page " + String(p + 1) + " heading"];
    for (let l = 0; l < 9; l += 1) lines.push(sentence(rand, l + p));
    pages.push(lines.join("\n"));
  }
  const flagged = idx % 3 === 0;
  return JSON.stringify({
    text: pages.join("\f"),
    review: flagged
      ? { tier: "review_recommended", flags: [{ code: "ocr_low_confidence", severity: "warn", message: "Low OCR confidence", location: { page: 2 } }] }
      : { tier: "clean", flags: [] },
  });
}

/**
 * Write a synthetic corpus for one tenant into a fresh temp directory.
 * Roughly 1/2 Markdown, 1/4 OOXML JSON, 1/4 PDF JSON.
 * Returns { dir, files } where files are absolute paths.
 */
export function writeCorpus(docCount, seed, tenantLabel = "a") {
  const rand = prng(seed);
  const dir = mkdtempSync(join(tmpdir(), "sovereign-rag-bench-"));
  const files = [];
  for (let i = 0; i < docCount; i += 1) {
    let name;
    let body;
    if (i % 4 === 2) {
      name = tenantLabel + "-sheet-" + String(i) + ".json";
      body = ooxmlJson(rand, i);
    } else if (i % 4 === 3) {
      name = tenantLabel + "-scan-" + String(i) + ".json";
      body = pdfJson(rand, i);
    } else {
      name = tenantLabel + "-doc-" + String(i) + ".md";
      body = markdownDoc(rand, i);
    }
    const path = join(dir, name);
    writeFileSync(path, body, "utf8");
    files.push(path);
  }
  return { dir, files };
}
