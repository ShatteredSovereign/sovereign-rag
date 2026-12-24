import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildBundle, chunkDocument, ingestPdf, searchChunks, verifyBundle } from "../src/index.js";
import type { Chunk, IngestedDocument, RagBundle } from "../src/index.js";
import { pdfPartialExtractionFlags } from "../src/extractors/pdfPartial.js";
import { mergePartialReview } from "../src/extractors/partialReview.js";
import { runCli } from "../src/cli.js";

const SCOPE = { issuer: "org", tenant: "t1" };
const PARTIAL_CODES = ["output_truncated", "page_limit_reached", "page_skipped"];

/** Producer-shaped synthetic sovereign-pdf-extract JSON: two pages plus the three top-level diagnostics. */
function pdfJson(extra: Record<string, unknown>): Record<string, unknown> {
  return {
    text: [
      "Lease terms cash deposit audit reserve",
      "Warehouse lease payments monthly",
      "\f",
      "Signature page audit reserve reviewed",
      "Lease payments are recorded monthly.",
    ].join("\n").replace("\n\f\n", "\f"),
    truncated: false,
    pageLimitReached: false,
    skippedPages: [],
    pageCount: 2,
    ...extra,
  };
}

function ingest(extraction: Record<string, unknown>, sourceDigest?: string): IngestedDocument {
  return ingestPdf({
    docKey: "pdf:lease",
    ...(sourceDigest === undefined ? {} : { sourceDigest }),
    ...SCOPE,
    title: "lease.pdf",
    extraction,
  });
}

interface Pipeline {
  doc: IngestedDocument;
  chunks: Chunk[];
  bundle: RagBundle;
  reloaded: RagBundle;
}

/** Ingest, chunk, bundle, serialize and reload the bundle exactly as a saved export would be. */
function pipeline(extraction: Record<string, unknown>): Pipeline {
  const doc = ingest(extraction);
  const chunks = chunkDocument(doc, { maxChars: 40, overlapLines: 0 });
  const bundle = buildBundle([doc], { ...SCOPE, revision: "r1", chunkOptions: { maxChars: 40, overlapLines: 0 } });
  const reloaded = JSON.parse(JSON.stringify(bundle)) as RagBundle;
  return { doc, chunks, bundle, reloaded };
}

function reviewCodes(review: { flags: readonly { code: string }[] } | undefined): string[] {
  return review?.flags.map((f) => f.code) ?? [];
}

function expectReviewCarries(review: { tier: string; flags: readonly { code: string }[] } | undefined, codes: readonly string[]): void {
  expect(review?.tier).toBe("review_required");
  for (const code of codes) expect(reviewCodes(review)).toContain(code);
}

function expectChunksFlagged(chunks: readonly Chunk[], codes: readonly string[]): void {
  for (const chunk of chunks) expectReviewCarries(chunk.review, codes);
}

function expectFlaggedEverywhere(p: Pipeline, codes: readonly string[]): void {
  expect(p.chunks.length).toBeGreaterThan(1);
  expectReviewCarries(p.doc.review, codes);
  expectChunksFlagged(p.chunks, codes);
  // Export: bundle document summary and every bundled chunk, before and after a JSON round trip.
  for (const b of [p.bundle, p.reloaded]) {
    expectReviewCarries(b.documents[0]?.review, codes);
    expect(b.chunks.length).toBe(p.chunks.length);
    expectChunksFlagged(b.chunks, codes);
    expect(verifyBundle(b).ok).toBe(true);
  }
  // Retrieval: every hit carries the tier and the partial-extraction evidence.
  const result = searchChunks(p.reloaded.chunks, "audit reserve lease", { ...SCOPE, limit: 100 });
  expect(result.hits.length).toBeGreaterThan(0);
  for (const hit of result.hits) {
    expectReviewCarries(
      hit.reviewTier === undefined ? undefined : { tier: hit.reviewTier, flags: hit.reviewFlags ?? [] },
      codes,
    );
  }
}

function expectUnflagged(p: Pipeline): void {
  for (const review of [p.doc.review, ...p.chunks.map((c) => c.review), p.reloaded.documents[0]?.review]) {
    for (const code of PARTIAL_CODES) expect(review?.flags.map((f) => f.code) ?? []).not.toContain(code);
    expect(review?.tier ?? "clean").not.toBe("review_required");
  }
  const result = searchChunks(p.reloaded.chunks, "audit reserve lease", { ...SCOPE, limit: 100 });
  expect(result.hits.length).toBeGreaterThan(0);
  for (const hit of result.hits) expect(hit.reviewTier).not.toBe("review_required");
}

describe("PDF partial-extraction diagnostics raise review_required", () => {
  it("builds a two-page synthetic fixture", () => {
    const doc = ingest(pdfJson({}));
    expect(doc.sections.map((s) => s.page)).toEqual([1, 2]);
  });

  it("flags truncated alone on the document, every chunk, retrieval hits and the exported bundle", () => {
    const p = pipeline(pdfJson({ truncated: true }));
    expect(p.doc.review?.tier).toBe("review_required");
    expectFlaggedEverywhere(p, ["output_truncated"]);
  });

  it("flags pageLimitReached alone on the document, every chunk, retrieval hits and the exported bundle", () => {
    const p = pipeline(pdfJson({ pageLimitReached: true }));
    expect(p.doc.review?.tier).toBe("review_required");
    expectFlaggedEverywhere(p, ["page_limit_reached"]);
  });

  it("flags skippedPages alone, with page numbers and reasons, everywhere", () => {
    const p = pipeline(
      pdfJson({ skippedPages: [{ page: 3, reason: "timeout" }, { page: 4, reason: "budget" }] }),
    );
    expectFlaggedEverywhere(p, ["page_skipped"]);
    const flag = p.doc.review?.flags.find((f) => f.code === "page_skipped");
    expect(flag?.severity).toBe("high");
    expect(flag?.message).toBe(
      "One or more pages failed to parse or timed out and were skipped (2). Skipped: page 3 (timeout), page 4 (budget).",
    );
    expect(flag?.location).toBe("page:3");
  });

  it("flags all three diagnostics together, in a stable order, with high severity", () => {
    const p = pipeline(
      pdfJson({ truncated: true, pageLimitReached: true, skippedPages: [{ page: 2, reason: "error" }] }),
    );
    expectFlaggedEverywhere(p, PARTIAL_CODES);
    expect(p.doc.review?.flags.map((f) => [f.code, f.severity])).toEqual([
      ["output_truncated", "high"],
      ["page_limit_reached", "high"],
      ["page_skipped", "high"],
    ]);
  });

  it.each([
    ["truncated + pageLimitReached", { truncated: true, pageLimitReached: true }, ["output_truncated", "page_limit_reached"]],
    ["truncated + skippedPages", { truncated: true, skippedPages: [{ page: 2, reason: "error" }] }, ["output_truncated", "page_skipped"]],
    ["pageLimitReached + skippedPages", { pageLimitReached: true, skippedPages: [{ page: 2, reason: "error" }] }, ["page_limit_reached", "page_skipped"]],
  ])("flags combined diagnostics: %s", (_label, extra, codes) => {
    const p = pipeline(pdfJson(extra));
    expect(p.doc.review?.tier).toBe("review_required");
    expectFlaggedEverywhere(p, codes);
  });

  it("flags a layout-shaped payload supplied through pages rather than text", () => {
    const p = pipeline({
      pages: [
        { page: 1, text: "Lease terms cash deposit audit reserve\nWarehouse lease payments monthly" },
        { page: 2, lines: [{ text: "Signature page audit reserve reviewed" }, { text: "Lease payments are recorded monthly." }] },
      ],
      skippedPages: [{ page: 5, reason: "error" }],
    });
    expect(p.doc.review?.tier).toBe("review_required");
    expectFlaggedEverywhere(p, ["page_skipped"]);
  });

  it("keeps an explicit review_required extractor review and appends partial flags after it", () => {
    const p = pipeline(
      pdfJson({
        truncated: true,
        review: {
          tier: "review_required",
          flags: [
            {
              code: "scanned_page",
              severity: "high",
              message: "Page appears to be scanned",
              location: { format: "pdf", page: 2 },
            },
          ],
        },
      }),
    );
    expectFlaggedEverywhere(p, ["scanned_page", "output_truncated"]);
    expect(p.doc.review?.flags.map((f) => f.code)).toEqual(["scanned_page", "output_truncated"]);
    expect(p.doc.review?.flags[0]?.location).toBe("page:2");
  });

  it("still propagates an explicit review_required control on a complete extraction", () => {
    const p = pipeline(pdfJson({ review: { tier: "review_required", flags: [] } }));
    expect(p.doc.review).toEqual({ tier: "review_required", flags: [] });
    for (const chunk of p.chunks) expect(chunk.review?.tier).toBe("review_required");
    expect(p.reloaded.documents[0]?.review?.tier).toBe("review_required");
  });

  it("raises review_recommended to review_required when a partial diagnostic is present", () => {
    const p = pipeline(
      pdfJson({
        pageLimitReached: true,
        review: { tier: "review_recommended", flags: [{ code: "ocr_low_confidence", severity: "warn", message: "Low OCR confidence" }] },
      }),
    );
    expectFlaggedEverywhere(p, ["ocr_low_confidence", "page_limit_reached"]);
    expect(p.doc.review?.flags.map((f) => f.code)).toEqual(["ocr_low_confidence", "page_limit_reached"]);
  });

  it("does not duplicate a partial flag the extractor review already reports", () => {
    const doc = ingest(
      pdfJson({
        truncated: true,
        skippedPages: [{ page: 2, reason: "timeout" }],
        review: {
          tier: "review_required",
          flags: [
            { code: "output_truncated", severity: "high", message: "Producer message" },
            { code: "page_skipped", severity: "high", message: "Producer skipped", location: { format: "pdf", page: 2 } },
          ],
        },
      }),
    );
    expect(doc.review?.flags).toEqual([
      { code: "output_truncated", severity: "high", message: "Producer message" },
      { code: "page_skipped", severity: "high", message: "Producer skipped", location: "page:2" },
    ]);
  });

  it("leaves a complete extraction without any review metadata unchanged", () => {
    const p = pipeline(pdfJson({}));
    expect(p.doc.review).toBeUndefined();
    for (const chunk of p.chunks) expect(chunk.review).toBeUndefined();
    expect(p.reloaded.documents[0]?.review).toBeUndefined();
    expectUnflagged(p);
  });

  it("does not flag a payload that has no diagnostic fields at all", () => {
    const extraction = pdfJson({});
    delete extraction["truncated"];
    delete extraction["pageLimitReached"];
    delete extraction["skippedPages"];
    const p = pipeline(extraction);
    expect(p.doc.review).toBeUndefined();
    expectUnflagged(p);
  });

  it.each([
    ["truncated false", { truncated: false }],
    ["pageLimitReached false", { pageLimitReached: false }],
    ["skippedPages 0", { skippedPages: 0 }],
    ["skippedPages []", { skippedPages: [] }],
    ["skippedPages false", { skippedPages: false }],
    ["null diagnostics", { truncated: null, pageLimitReached: null, skippedPages: null }],
    ["no diagnostics at all", {}],
    ["clean review report", { review: { tier: "clean", flags: [] } }],
    ["emptyReason no-text only", { emptyReason: "no-text" }],
  ])("does not flag a negative control: %s", (_label, extra) => {
    const p = pipeline(pdfJson(extra));
    expect(p.doc.review?.tier ?? "clean").toBe("clean");
    expectUnflagged(p);
  });

  it("keeps a review_recommended complete extraction at review_recommended", () => {
    const p = pipeline(pdfJson({ review: { tier: "review_recommended", flags: [] } }));
    expect(p.doc.review).toEqual({ tier: "review_recommended", flags: [] });
  });

  it("keeps the document digest deterministic", () => {
    const extraction = pdfJson({ truncated: true });
    const doc = ingest(extraction);
    expect(doc.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(ingest(extraction).digest).toBe(doc.digest);
  });
});

describe("PDF partial-extraction diagnostics: malformed and adversarial values", () => {
  it.each([
    ["truncated string", { truncated: "true" }, "output_truncated"],
    ["truncated NaN", { truncated: Number.NaN }, "output_truncated"],
    ["truncated object", { truncated: {} }, "output_truncated"],
    ["pageLimitReached string", { pageLimitReached: "false" }, "page_limit_reached"],
    ["pageLimitReached array", { pageLimitReached: [] }, "page_limit_reached"],
    ["skippedPages string array", { skippedPages: ["3"] }, "page_skipped"],
    ["skippedPages positive count", { skippedPages: 3 }, "page_skipped"],
    ["skippedPages negative count", { skippedPages: -2 }, "page_skipped"],
    ["skippedPages NaN", { skippedPages: Number.NaN }, "page_skipped"],
    ["skippedPages Infinity", { skippedPages: Number.POSITIVE_INFINITY }, "page_skipped"],
    ["skippedPages object", { skippedPages: { page: 1 } }, "page_skipped"],
    ["skippedPages string", { skippedPages: "3" }, "page_skipped"],
    ["skippedPages null entries", { skippedPages: [null, 7] }, "page_skipped"],
  ])("fails closed without crashing: %s", (_label, extra, code) => {
    // A caller-supplied digest keeps NaN out of the canonical digest input, which rejects non-finite numbers.
    const doc = ingest(pdfJson(extra), "a".repeat(64));
    const chunks = chunkDocument(doc, { maxChars: 40, overlapLines: 0 });
    const bundle = buildBundle([doc], { ...SCOPE, revision: "r1", chunkOptions: { maxChars: 40, overlapLines: 0 } });
    expect(doc.review?.tier).toBe("review_required");
    expectFlaggedEverywhere({ doc, chunks, bundle, reloaded: JSON.parse(JSON.stringify(bundle)) as RagBundle }, [code]);
  });

  it("bounds evidence from huge or hostile skipped-page lists", () => {
    const big = Array.from({ length: 200_000 }, (_, i) => ({
      page: i + 1,
      reason: "timeout" + "x".repeat(5_000) + "\u202e",
    }));
    const start = performance.now();
    const flags = pdfPartialExtractionFlags({ skippedPages: big });
    expect(performance.now() - start).toBeLessThan(2_000);
    expect(flags).toHaveLength(1);
    expect(flags[0]?.message).toContain("(200000)");
    expect(flags[0]?.message.length).toBeLessThan(1_000);
    expect(flags[0]?.message).toContain("...");
    expect(flags[0]?.location).toBe("page:1");
  });

  it("examines only the first entries, even when they carry no describable evidence", () => {
    let reads = 0;
    const hostile = new Proxy(new Array<unknown>(100_000).fill(null), {
      get(target, prop, receiver): unknown {
        if (typeof prop === "string" && /^\d+$/.test(prop)) reads += 1;
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });
    const flags = pdfPartialExtractionFlags({ skippedPages: hostile });
    expect(flags[0]?.message).toBe("One or more pages failed to parse or timed out and were skipped (100000).");
    expect(flags[0]?.location).toBeUndefined();
    expect(reads).toBeLessThanOrEqual(5);
  });

  it("describes numeric pages, pages without a reason, reason-only entries and skips undescribable ones", () => {
    const flags = pdfPartialExtractionFlags({ skippedPages: [3, { page: 4 }, { reason: "budget" }, { page: 0 }, "x"] });
    expect(flags).toHaveLength(1);
    expect(flags[0]?.message).toBe(
      "One or more pages failed to parse or timed out and were skipped (5). Skipped: page 3, page 4, (budget).",
    );
    expect(flags[0]?.location).toBe("page:3");
    const unnamed = pdfPartialExtractionFlags({ skippedPages: [{ page: "2" }, null] });
    expect(unnamed[0]?.message).toBe("One or more pages failed to parse or timed out and were skipped (2).");
    expect(unnamed[0]?.location).toBeUndefined();
  });

  it("returns no flags for non-object extraction values", () => {
    for (const v of [undefined, null, "text", 5, []]) {
      expect(pdfPartialExtractionFlags(v)).toEqual([]);
    }
  });

  it("merge keeps the review untouched when there are no partial flags", () => {
    expect(mergePartialReview(undefined, [])).toBeUndefined();
    const review = { tier: "review_recommended" as const, flags: [] };
    expect(mergePartialReview(review, [])).toBe(review);
  });
});

describe("PDF partial-extraction diagnostics through the CLI build path", () => {
  const dir = mkdtempSync(join(tmpdir(), "sovereign-rag-pdf-partial-"));
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes review_required into the bundle the CLI builds from a PDF JSON file", async () => {
    const input = join(dir, "lease.pdf.json");
    const out = join(dir, "bundle.json");
    writeFileSync(input, JSON.stringify(pdfJson({ pageLimitReached: true, skippedPages: [{ page: 7, reason: "timeout" }] })));
    const stdout: string[] = [];
    const stderr: string[] = [];
    const code = await runCli(
      ["build", input, "--issuer", "org", "--tenant", "t1", "--out", out],
      { stdout: (s) => stdout.push(s), stderr: (s) => stderr.push(s) },
    );
    expect(code).toBe(0);
    expect(stderr).toEqual([]);
    const bundle = JSON.parse(readFileSync(out, "utf8")) as RagBundle;
    expect(bundle.documents[0]?.docKey).toBe("pdf:lease.pdf");
    expect(bundle.documents[0]?.review?.tier).toBe("review_required");
    expect(bundle.documents[0]?.review?.flags.map((f) => f.code)).toEqual(["page_limit_reached", "page_skipped"]);
    for (const chunk of bundle.chunks) expect(chunk.review?.tier).toBe("review_required");
  });

  it("routes a single-page PDF JSON without layout or form feeds to the PDF adapter and flags it", async () => {
    const input = join(dir, "single.pdf.json");
    const out = join(dir, "single-bundle.json");
    writeFileSync(
      input,
      JSON.stringify({
        text: "Single page audit reserve lease",
        truncated: false,
        pageLimitReached: true,
        skippedPages: [{ page: 1, reason: "timeout" }],
        pageCount: 3,
      }),
    );
    const code = await runCli(
      ["build", input, "--issuer", "org", "--tenant", "t1", "--out", out],
      { stdout: () => undefined, stderr: () => undefined },
    );
    expect(code).toBe(0);
    const bundle = JSON.parse(readFileSync(out, "utf8")) as RagBundle;
    expect(bundle.documents[0]?.docKey).toBe("pdf:single.pdf");
    expect(bundle.documents[0]?.format).toBe("pdf");
    expect(bundle.documents[0]?.review?.tier).toBe("review_required");
    expect(bundle.documents[0]?.review?.flags.map((f) => f.code)).toEqual(["page_limit_reached", "page_skipped"]);
  });

  it("still routes OOXML JSON (no PDF-only fields) to the OOXML adapter", async () => {
    const input = join(dir, "budget.ooxml.json");
    const out = join(dir, "ooxml-bundle.json");
    writeFileSync(
      input,
      JSON.stringify({ text: "--- Sheet: Ledger ---\nQuarterly audit reserve", truncated: false, entryLimitReached: true, skippedEntries: [] }),
    );
    const code = await runCli(
      ["build", input, "--issuer", "org", "--tenant", "t1", "--out", out],
      { stdout: () => undefined, stderr: () => undefined },
    );
    expect(code).toBe(0);
    const bundle = JSON.parse(readFileSync(out, "utf8")) as RagBundle;
    expect(bundle.documents[0]?.docKey).toBe("ooxml:budget.ooxml");
    expect(bundle.documents[0]?.review?.flags.map((f) => f.code)).toEqual(["entry_limit_reached"]);
  });
});
