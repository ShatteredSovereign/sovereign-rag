/**
 * PDF ingestion adapter for \`sovereign-pdf-extract\` JSON output.
 *
 * Preserves form-feed (\`\\f\`) page boundaries, 1-based page numbers, and
 * deterministic \`review.tier\` and \`review.flags\`. A partial read reported by
 * \`truncated\`, \`pageLimitReached\` or \`skippedPages\` is recorded as a
 * \`review_required\` flag even when the optional extractor \`review\` report is absent.
 *
 * @packageDocumentation
 */

import { canonicalJsonBytes, sha256Hex } from "../graphPort.js";
import type { DocumentSection, IngestedDocument } from "../types.js";
import { normalizeExtractorReview, type RawExtractorReviewReport } from "./reviewHelper.js";
import { mergePartialReview } from "./partialReview.js";
import { pdfPartialExtractionFlags } from "./pdfPartial.js";

/** Optional per-page entry from \`sovereign-pdf-extract\` JSON output. */
export interface PdfExtractorPage {
  /** 1-based page number. */
  page: number;
  /** Extracted page text (optional when \`text\` is supplied at top level). */
  text?: string;
  /** Extracted lines on the page (optional fallback when \`text\` is absent). */
  lines?: readonly { text: string }[];
}

/** Expected JSON output shape from \`sovereign-pdf-extract\`. */
export interface PdfExtractorOutput {
  /** Full extracted text with pages separated by \`\\f\` (form feed). */
  text?: string;
  /** Optional structured per-page array. */
  pages?: readonly PdfExtractorPage[];
  /** Whether output was truncated by \`maxOutputChars\` (also set on a sandbox \`budget_exceeded\` failure). */
  truncated?: boolean;
  /** Whether \`maxPages\` stopped extraction before the last page. */
  pageLimitReached?: boolean;
  /**
   * Pages that timed out, errored, or hit budget, as \`{ page, reason }\` objects.
   * A non-empty array means the text is partial.
   */
  skippedPages?: readonly unknown[];
  /** Optional deterministic fidelity review report. */
  review?: RawExtractorReviewReport;
}

/** Input options for ingesting a PDF extraction JSON payload. */
export interface PdfIngestInput {
  /** Valid graph record key (e.g. \`pdf:lease-2026\`). */
  docKey: string;
  /** Scope issuer. */
  issuer: string;
  /** Scope tenant. */
  tenant: string;
  /** Human-readable title or original filename. */
  title: string;
  /** JSON output produced by \`sovereign-pdf-extract\`. */
  extraction: PdfExtractorOutput;
  /** Optional SHA-256 hex digest of the original \`.pdf\` file bytes. */
  sourceDigest?: string;
}

function normalizeCrLf(text: string): string {
  if (text.includes("\0")) {
    throw new Error("PDF extraction payload contains a NUL byte");
  }
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function buildPagesFromStructured(pages: readonly PdfExtractorPage[]): { page: number; text: string }[] {
  return pages.map((p, idx) => {
    const pageNum = Number.isInteger(p.page) && p.page >= 1 ? p.page : idx + 1;
    const raw =
      typeof p.text === "string"
        ? p.text
        : p.lines !== undefined
          ? p.lines.map((l) => l.text).join("\n")
          : "";
    return { page: pageNum, text: normalizeCrLf(raw) };
  });
}

function buildPagesFromText(rawText: string): { page: number; text: string }[] {
  return normalizeCrLf(rawText)
    .split("\f")
    .map((part, idx) => ({ page: idx + 1, text: part }));
}

function resolvePdfPages(extraction: PdfExtractorOutput): { page: number; text: string }[] {
  if (typeof extraction.text === "string") return buildPagesFromText(extraction.text);
  if (Array.isArray(extraction.pages) && extraction.pages.length > 0) {
    return buildPagesFromStructured(extraction.pages);
  }
  throw new Error("PDF extraction payload must include string text or pages array");
}

function collectPdfSections(pageList: readonly { page: number; text: string }[]): {
  allLines: string[];
  sections: DocumentSection[];
} {
  const allLines: string[] = [];
  const sections: DocumentSection[] = [];
  for (const entry of pageList) {
    const startLine = allLines.length + 1;
    allLines.push(...entry.text.split("\n"));
    sections.push({
      label: "Page " + String(entry.page),
      startLine,
      endLine: allLines.length,
      page: entry.page,
    });
  }
  return { allLines, sections };
}

/** Ingest a `sovereign-pdf-extract` JSON object into an `IngestedDocument`. */
export function ingestPdf(input: PdfIngestInput): IngestedDocument {
  const { extraction } = input;
  const { allLines, sections } = collectPdfSections(resolvePdfPages(extraction));

  const digest = input.sourceDigest ?? sha256Hex(canonicalJsonBytes(extraction));
  const review = mergePartialReview(
    normalizeExtractorReview(extraction.review),
    pdfPartialExtractionFlags(extraction),
  );
  const doc: IngestedDocument = {
    docKey: input.docKey,
    issuer: input.issuer,
    tenant: input.tenant,
    format: "pdf",
    title: input.title,
    digest,
    text: allLines.join("\n"),
    sections,
    links: [],
  };
  if (review !== undefined) {
    doc.review = review;
  }
  return doc;
}
