import { describe, expect, it } from "vitest";
import { chunkDocument } from "../src/chunker.js";
import { ingestMarkdown, ingestOoxml } from "../src/extractors/index.js";
import { searchChunks, tokenize } from "../src/retriever.js";
import type { Chunk } from "../src/types.js";

describe("tokenize and searchChunks (BM25)", () => {
  it("normalizes accents, case, and punctuation deterministically", () => {
    expect(tokenize("Café résumé! Q4-2026_Budget")).toEqual([
      "cafe",
      "resume",
      "q4",
      "2026",
      "budget",
    ]);
    expect(tokenize("   ---   ")).toEqual([]);
  });

  it("enforces strict issuer and tenant isolation", () => {
    const docA = ingestMarkdown({
      docKey: "doc:a",
      issuer: "org",
      tenant: "tenant-alpha",
      title: "Alpha",
      content: "Sovereign ledger reconciliation variance report.",
    });
    const docB = ingestMarkdown({
      docKey: "doc:b",
      issuer: "org",
      tenant: "tenant-beta",
      title: "Beta",
      content: "Sovereign ledger reconciliation secret beta payload.",
    });
    const chunks = [...chunkDocument(docA), ...chunkDocument(docB)];

    const resA = searchChunks(chunks, "sovereign ledger reconciliation", {
      issuer: "org",
      tenant: "tenant-alpha",
    });
    expect(resA.scopedChunks).toBe(1);
    expect(resA.hits).toHaveLength(1);
    expect(resA.hits[0]?.docKey).toBe("doc:a");
    expect(resA.hits[0]?.text).not.toContain("beta");

    const resEmpty = searchChunks(chunks, "sovereign", {
      issuer: "other-org",
      tenant: "tenant-alpha",
    });
    expect(resEmpty.scopedChunks).toBe(0);
    expect(resEmpty.hits).toEqual([]);
  });

  it("ranks hits with BM25, exposes queryTrace, breaks ties by chunkId, and propagates review flags", () => {
    const doc1 = ingestOoxml({
      docKey: "ooxml:budget",
      issuer: "org",
      tenant: "t1",
      title: "Budget",
      extraction: {
        text: "--- Sheet: Cash ---\nCash flow audit cash flow statement cash reserve.",
        review: {
          tier: "review_required",
          flags: [{ code: "formula_error_value", severity: "high", message: "#REF! in B12" }],
        },
      },
    });
    const doc2 = ingestMarkdown({
      docKey: "doc:memo",
      issuer: "org",
      tenant: "t1",
      title: "Memo",
      content: "Brief cash note.",
    });
    const chunks = [...chunkDocument(doc1), ...chunkDocument(doc2)];
    const res = searchChunks(chunks, "cash audit", { issuer: "org", tenant: "t1", limit: 5 });

    expect(res.hits).toHaveLength(2);
    expect(res.hits[0]?.docKey).toBe("ooxml:budget");
    expect(res.hits[0]?.reviewTier).toBe("review_required");
    expect(res.hits[0]?.reviewFlags?.[0]?.code).toBe("formula_error_value");
    expect(res.hits[0]?.queryTrace.map((t) => t.term)).toEqual(["cash", "audit"]);
    expect(res.hits[0]?.queryTrace[0]?.df).toBe(2);

    // Deterministic tie-breaking by chunkId ascending
    const tieA: Chunk = {
      chunkId: "0".repeat(63) + "a",
      docKey: "doc:t1",
      issuer: "org",
      tenant: "t1",
      startLine: 1,
      endLine: 1,
      text: "exact same phrase",
      citation: ["a".repeat(64), "doc:t1#L1"],
    };
    const tieB: Chunk = {
      ...tieA,
      chunkId: "0".repeat(63) + "b",
      docKey: "doc:t2",
      citation: ["b".repeat(64), "doc:t2#L1"],
    };
    const tieRes = searchChunks([tieB, tieA], "exact phrase", { issuer: "org", tenant: "t1" });
    expect(tieRes.hits.map((h) => h.chunkId)).toEqual([tieA.chunkId, tieB.chunkId]);
  });

  it("handles empty queries and rejects invalid BM25 options", () => {
    const empty = searchChunks([], "", { issuer: "org", tenant: "t1" });
    expect(empty.hits).toEqual([]);
    expect(() => searchChunks([], "x", { issuer: "org", tenant: "t1", limit: 0 })).toThrow();
    expect(() => searchChunks([], "x", { issuer: "org", tenant: "t1", k1: -1 })).toThrow();
    expect(() => searchChunks([], "x", { issuer: "org", tenant: "t1", b: 2 })).toThrow();
  });
});
