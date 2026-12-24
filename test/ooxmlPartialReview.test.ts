import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildBundle, chunkDocument, ingestOoxml, searchChunks, verifyBundle } from "../src/index.js";
import type { Chunk, IngestedDocument, RagBundle } from "../src/index.js";
import { mergeOoxmlReview, ooxmlPartialExtractionFlags } from "../src/extractors/ooxmlPartial.js";
import { runCli } from "../src/cli.js";

const SCOPE = { issuer: "org", tenant: "t1" };

/** OS C04-shaped synthetic OOXML extraction: sheet text plus the three producer diagnostics. */
function c04(extra: Record<string, unknown>): Record<string, unknown> {
  return {
    text: [
      "--- Sheet: Ledger ---",
      "Quarterly audit reserve 12500",
      "Warehouse lease 48000",
      "--- Sheet: Notes ---",
      "The audit reserve is reviewed every quarter.",
      "Lease payments are recorded monthly.",
    ].join("\n"),
    truncated: false,
    entryLimitReached: false,
    skippedEntries: [],
    ...extra,
  };
}

function ingest(extraction: Record<string, unknown>, sourceDigest?: string): IngestedDocument {
  return ingestOoxml({
    docKey: "ooxml:c04",
    ...(sourceDigest === undefined ? {} : { sourceDigest }),
    ...SCOPE,
    title: "c04.xlsx",
    extraction: extraction as never,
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
  const chunks = chunkDocument(doc, { maxChars: 48, overlapLines: 0 });
  const bundle = buildBundle([doc], { ...SCOPE, revision: "r1", chunkOptions: { maxChars: 48, overlapLines: 0 } });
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
  const partial = ["output_truncated", "entry_limit_reached", "part_skipped"];
  for (const review of [p.doc.review, ...p.chunks.map((c) => c.review), p.reloaded.documents[0]?.review]) {
    for (const code of partial) expect(review?.flags.map((f) => f.code) ?? []).not.toContain(code);
    expect(review?.tier ?? "clean").not.toBe("review_required");
  }
  const result = searchChunks(p.reloaded.chunks, "audit reserve lease", { ...SCOPE, limit: 100 });
  expect(result.hits.length).toBeGreaterThan(0);
  for (const hit of result.hits) expect(hit.reviewTier).not.toBe("review_required");
}

describe("OOXML partial-extraction diagnostics raise review_required", () => {
  it("flags truncated alone on the document, every chunk, retrieval hits and the exported bundle", () => {
    const p = pipeline(c04({ truncated: true }));
    expect(p.doc.review?.tier).toBe("review_required");
    expectFlaggedEverywhere(p, ["output_truncated"]);
  });

  it("flags entryLimitReached alone on the document, every chunk, retrieval hits and the exported bundle", () => {
    const p = pipeline(c04({ entryLimitReached: true }));
    expect(p.doc.review?.tier).toBe("review_required");
    expect(p.doc.review?.tier).toBe("review_required");
    expectFlaggedEverywhere(p, ["entry_limit_reached"]);
  });

  it("flags skippedEntries alone on the document, every chunk, retrieval hits and the exported bundle", () => {
    const p = pipeline(
      c04({ skippedEntries: [{ name: "xl/worksheets/sheet3.xml", reason: "inflate-error" }] }),
    );
    expectFlaggedEverywhere(p, ["part_skipped"]);
    const flag = p.doc.review?.flags.find((f) => f.code === "part_skipped");
    expect(flag?.message).toContain("xl/worksheets/sheet3.xml (inflate-error)");
    expect(flag?.location).toBe("xl/worksheets/sheet3.xml (inflate-error)");
  });

  it("flags the OS C04-shaped input when all three diagnostics are set, in a stable order", () => {
    const p = pipeline(
      c04({
        truncated: true,
        entryLimitReached: true,
        skippedEntries: [{ name: "word/embeddings/oleObject1.bin", reason: "encrypted" }],
      }),
    );
    expectFlaggedEverywhere(p, ["output_truncated", "entry_limit_reached", "part_skipped"]);
    expect(p.doc.review?.flags.map((f) => f.code)).toEqual([
      "output_truncated",
      "entry_limit_reached",
      "part_skipped",
    ]);
  });

  it("keeps an explicit review_required extractor review and appends partial flags after it", () => {
    const p = pipeline(
      c04({
        truncated: true,
        review: {
          tier: "review_required",
          flags: [
            {
              code: "hidden_sheet",
              severity: "high",
              message: "Workbook contains a hidden sheet",
              samples: [{ format: "xlsx", sheet: "Notes" }],
            },
          ],
        },
      }),
    );
    expectFlaggedEverywhere(p, ["hidden_sheet", "output_truncated"]);
    expect(p.doc.review?.flags.map((f) => f.code)).toEqual(["hidden_sheet", "output_truncated"]);
    expect(p.doc.review?.flags[0]?.location).toBe("sheet:Notes");
  });

  it("still propagates an explicit review_required control on a complete extraction", () => {
    const p = pipeline(c04({ review: { tier: "review_required", flags: [] } }));
    expect(p.doc.review).toEqual({ tier: "review_required", flags: [] });
    for (const chunk of p.chunks) expect(chunk.review?.tier).toBe("review_required");
    expect(p.reloaded.documents[0]?.review?.tier).toBe("review_required");
  });

  it("raises review_recommended to review_required when a partial diagnostic is present", () => {
    const p = pipeline(c04({ entryLimitReached: true, review: { tier: "review_recommended", flags: [] } }));
    expect(p.doc.review?.tier).toBe("review_required");
    expectFlaggedEverywhere(p, ["entry_limit_reached"]);
  });

  it("does not duplicate a partial flag the extractor review already reports", () => {
    const doc = ingest(
      c04({
        truncated: true,
        review: {
          tier: "review_required",
          flags: [{ code: "output_truncated", severity: "high", message: "Producer message" }],
        },
      }),
    );
    expect(doc.review?.flags).toEqual([{ code: "output_truncated", severity: "high", message: "Producer message" }]);
  });

  it("leaves a complete extraction without any review metadata unchanged", () => {
    const p = pipeline(c04({}));
    expect(p.doc.review).toBeUndefined();
    for (const chunk of p.chunks) expect(chunk.review).toBeUndefined();
    expect(p.reloaded.documents[0]?.review).toBeUndefined();
    expectUnflagged(p);
  });

  it.each([
    ["truncated false", { truncated: false }],
    ["entryLimitReached false", { entryLimitReached: false }],
    ["skippedEntries 0", { skippedEntries: 0 }],
    ["skippedEntries []", { skippedEntries: [] }],
    ["null diagnostics", { truncated: null, entryLimitReached: null, skippedEntries: null }],
    ["clean review report", { review: { tier: "clean", flags: [] } }],
  ])("does not flag a negative control: %s", (_label, extra) => {
    const p = pipeline(c04(extra));
    expect(p.doc.review?.tier ?? "clean").toBe("clean");
    expectUnflagged(p);
  });

  it("keeps the document digest identical to the pre-fix digest input", () => {
    const extraction = c04({ truncated: true });
    const doc = ingest(extraction);
    expect(doc.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(ingest(extraction).digest).toBe(doc.digest);
  });
});

describe("OOXML partial-extraction diagnostics: malformed and adversarial values", () => {
  it.each([
    ["truncated string", { truncated: "true" }, "output_truncated"],
    ["truncated NaN", { truncated: Number.NaN }, "output_truncated"],
    ["entryLimitReached object", { entryLimitReached: {} }, "entry_limit_reached"],
    ["skippedEntries string array", { skippedEntries: ["word/document.xml"] }, "part_skipped"],
    ["skippedEntries positive count", { skippedEntries: 3 }, "part_skipped"],
    ["skippedEntries negative count", { skippedEntries: -2 }, "part_skipped"],
    ["skippedEntries NaN", { skippedEntries: Number.NaN }, "part_skipped"],
    ["skippedEntries object", { skippedEntries: { name: "x" } }, "part_skipped"],
    ["skippedEntries null entries", { skippedEntries: [null, 7] }, "part_skipped"],
  ])("fails closed without crashing: %s", (_label, extra, code) => {
    // A caller-supplied digest keeps NaN out of the canonical digest input, which rejects non-finite numbers.
    const doc = ingest(c04(extra), "a".repeat(64));
    const chunks = chunkDocument(doc, { maxChars: 48, overlapLines: 0 });
    const bundle = buildBundle([doc], { ...SCOPE, revision: "r1", chunkOptions: { maxChars: 48, overlapLines: 0 } });
    expect(doc.review?.tier).toBe("review_required");
    expectFlaggedEverywhere({ doc, chunks, bundle, reloaded: JSON.parse(JSON.stringify(bundle)) as RagBundle }, [code]);
  });

  it("bounds evidence from huge or hostile skipped-entry lists", () => {
    const big = Array.from({ length: 50_000 }, (_, i) => ({
      name: "part" + String(i) + "/" + "x".repeat(5_000) + "\u202e",
      reason: "size-limit",
    }));
    const start = performance.now();
    const flags = ooxmlPartialExtractionFlags({ skippedEntries: big });
    expect(performance.now() - start).toBeLessThan(2_000);
    expect(flags).toHaveLength(1);
    expect(flags[0]?.message).toContain("(50000)");
    expect(flags[0]?.message.length).toBeLessThan(1_000);
    expect(flags[0]?.message).toContain("...");
  });

  it("describes string entries, entries without a reason, and unnamed entries without crashing", () => {
    const flags = ooxmlPartialExtractionFlags({
      skippedEntries: ["word/document.xml", { name: "xl/sharedStrings.xml" }, { name: "" }, 42, { reason: "encrypted" }],
    });
    expect(flags).toHaveLength(1);
    expect(flags[0]?.message).toBe(
      "One or more document parts were skipped during extraction (5). Skipped: word/document.xml, xl/sharedStrings.xml.",
    );
    expect(flags[0]?.location).toBe("word/document.xml");
    const unnamed = ooxmlPartialExtractionFlags({ skippedEntries: [{ reason: "encrypted" }] });
    expect(unnamed[0]?.message).toBe("One or more document parts were skipped during extraction (1).");
    expect(unnamed[0]?.location).toBeUndefined();
    expect(ooxmlPartialExtractionFlags({ skippedEntries: false })).toEqual([]);
  });

  it("returns no flags for non-object extraction values", () => {
    for (const v of [undefined, null, "text", 5, []]) {
      expect(ooxmlPartialExtractionFlags(v)).toEqual([]);
    }
  });

  it("merge keeps the review untouched when there are no partial flags", () => {
    expect(mergeOoxmlReview(undefined, [])).toBeUndefined();
    const review = { tier: "review_recommended" as const, flags: [] };
    expect(mergeOoxmlReview(review, [])).toBe(review);
  });
});

describe("OOXML partial-extraction diagnostics through the CLI build path", () => {
  const dir = mkdtempSync(join(tmpdir(), "sovereign-rag-ooxml-partial-"));
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes review_required into the bundle the CLI builds from an OOXML JSON file", async () => {
    const input = join(dir, "c04.ooxml.json");
    const out = join(dir, "bundle.json");
    writeFileSync(input, JSON.stringify(c04({ entryLimitReached: true, skippedEntries: [{ name: "a.xml", reason: "size-limit" }] })));
    const stdout: string[] = [];
    const stderr: string[] = [];
    const code = await runCli(
      ["build", input, "--issuer", "org", "--tenant", "t1", "--out", out],
      { stdout: (s) => stdout.push(s), stderr: (s) => stderr.push(s) },
    );
    expect(code).toBe(0);
    expect(stderr).toEqual([]);
    const bundle = JSON.parse(readFileSync(out, "utf8")) as RagBundle;
    expect(bundle.documents[0]?.review?.tier).toBe("review_required");
    expect(bundle.documents[0]?.review?.flags.map((f) => f.code)).toEqual(["entry_limit_reached", "part_skipped"]);
    for (const chunk of bundle.chunks) expect(chunk.review?.tier).toBe("review_required");
  });
});
