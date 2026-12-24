import { describe, expect, it } from "vitest";
import { ingestMarkdown, ingestOoxml, ingestPdf } from "../src/extractors/index.js";

describe("Ingestion adapters", () => {
  it("ingests Markdown with heading sections and wiki/markdown links", () => {
    const md = [
      "Preamble line",
      "# Overview",
      "See [[governs:doc:policy-2]] and [Spec](pdf:spec-1).",
      "## Details",
      "Line five.",
    ].join("\n");
    const doc = ingestMarkdown({
      docKey: "doc:guide",
      issuer: "org",
      tenant: "t1",
      title: "Guide",
      content: md,
    });
    expect(doc.format).toBe("markdown");
    expect(doc.digest).toHaveLength(64);
    expect(doc.sections).toHaveLength(3);
    expect(doc.sections[1]?.label).toBe("Overview");
    expect(doc.links).toEqual([
      { relation: "governs", target: "doc:policy-2", line: 3 },
      { relation: "references", target: "pdf:spec-1", line: 3 },
    ]);
  });

  it("ingests OOXML extractor JSON preserving sheet markers and review flags", () => {
    const doc = ingestOoxml({
      docKey: "ooxml:q4",
      issuer: "org",
      tenant: "t1",
      title: "q4.xlsx",
      extraction: {
        text: "--- Sheet: Summary ---\nRevenue 100\n--- Sheet: Hidden ---\nSecret 0",
        review: {
          tier: "review_required",
          flags: [
            {
              code: "hidden_sheet",
              severity: "high",
              message: "Workbook contains a hidden sheet",
              samples: [{ format: "xlsx", sheet: "Hidden" }],
            },
          ],
        },
      },
    });
    expect(doc.format).toBe("ooxml");
    expect(doc.sections.map((s) => s.label)).toEqual(["Summary", "Hidden"]);
    expect(doc.review?.tier).toBe("review_required");
    expect(doc.review?.flags[0]?.location).toBe("sheet:Hidden");
  });

  it("ingests PDF extractor JSON preserving form-feed page boundaries and review flags", () => {
    const doc = ingestPdf({
      docKey: "pdf:lease",
      issuer: "org",
      tenant: "t1",
      title: "lease.pdf",
      extraction: {
        text: "Page one line 1\nPage one line 2\fPage two line 1",
        review: {
          tier: "review_recommended",
          flags: [
            {
              code: "ocr_low_confidence",
              severity: "warn",
              message: "Low OCR confidence on page 2",
              location: { page: 2 },
            },
          ],
        },
      },
    });
    expect(doc.format).toBe("pdf");
    expect(doc.sections).toEqual([
      { label: "Page 1", startLine: 1, endLine: 2, page: 1 },
      { label: "Page 2", startLine: 3, endLine: 3, page: 2 },
    ]);
    expect(doc.review?.tier).toBe("review_recommended");
    expect(doc.review?.flags[0]?.location).toBe("page:2");
  });
});
