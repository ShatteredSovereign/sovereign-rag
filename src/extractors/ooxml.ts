/**
 * OOXML ingestion adapter for \`sovereign-ooxml-text-extract\` v0.3.0 JSON output.
 *
 * Preserves sheet, slide, and section boundaries along with deterministic
 * \`review.tier\` and \`review.flags\`. A partial read reported by \`truncated\`,
 * \`entryLimitReached\` or \`skippedEntries\` is recorded as a \`review_required\`
 * flag even when the optional extractor \`review\` report is absent.
 *
 * @packageDocumentation
 */

import { canonicalJsonBytes, sha256Hex } from "../graphPort.js";
import type { DocumentSection, IngestedDocument } from "../types.js";
import { normalizeExtractorReview, type RawExtractorReviewReport } from "./reviewHelper.js";
import { mergeOoxmlReview, ooxmlPartialExtractionFlags } from "./ooxmlPartial.js";

const SECTION_MARKER_RE = /^(?:---\s*(?:Sheet|Slide|Section):\s*(.+?)\s*---|\[(?:Sheet|Slide)\s+([^\]]+)\]|#{1,6}\s+(.+))$/i;

/** Expected JSON output shape from \`sovereign-ooxml-text-extract@0.3.0\`. */
export interface OoxmlExtractorOutput {
  /** Extracted UTF-8 text. */
  text: string;
  /** Whether output was truncated by \`maxOutputChars\`. */
  truncated?: boolean;
  /** Whether \`maxEntries\` was reached. */
  entryLimitReached?: boolean;
  /**
   * Entries that matched but could not be read, as \`{ name, reason }\` objects.
   * A non-empty array means the text is partial.
   */
  skippedEntries?: readonly unknown[];
  /** Optional deterministic fidelity review report. */
  review?: RawExtractorReviewReport;
}

/** Input options for ingesting an OOXML extraction JSON payload. */
export interface OoxmlIngestInput {
  /** Valid graph record key (e.g. \`ooxml:q4-budget\`). */
  docKey: string;
  /** Scope issuer. */
  issuer: string;
  /** Scope tenant. */
  tenant: string;
  /** Human-readable title or original filename. */
  title: string;
  /** JSON output produced by \`sovereign-ooxml-text-extract\`. */
  extraction: OoxmlExtractorOutput;
  /** Optional SHA-256 hex digest of the original \`.docx/.xlsx/.pptx\` file bytes. */
  sourceDigest?: string;
}

function findOoxmlMarkers(lines: readonly string[]): { label: string; startLine: number }[] {
  const markers: { label: string; startLine: number }[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = SECTION_MARKER_RE.exec((lines[i] ?? "").trim());
    const label = m?.[1] ?? m?.[2] ?? m?.[3];
    if (label) markers.push({ label: label.trim(), startLine: i + 1 });
  }
  return markers;
}

function parseOoxmlSections(lines: readonly string[], fallbackTitle: string): DocumentSection[] {
  const markers = findOoxmlMarkers(lines);
  if (markers.length === 0) {
    return [{ label: fallbackTitle, startLine: 1, endLine: Math.max(1, lines.length) }];
  }
  const sections: DocumentSection[] = [];
  const first = markers[0];
  if (first && first.startLine > 1) {
    sections.push({ label: fallbackTitle, startLine: 1, endLine: first.startLine - 1 });
  }
  for (let i = 0; i < markers.length; i += 1) {
    const curr = markers[i];
    if (!curr) continue;
    const next = markers[i + 1];
    sections.push({
      label: curr.label,
      startLine: curr.startLine,
      endLine: next ? next.startLine - 1 : Math.max(curr.startLine, lines.length),
    });
  }
  return sections;
}

/** Ingest a \`sovereign-ooxml-text-extract\` v0.3.0 JSON object into an \`IngestedDocument\`. */
export function ingestOoxml(input: OoxmlIngestInput): IngestedDocument {
  if (typeof input.extraction.text !== "string") {
    throw new Error("OOXML extraction payload must include string text");
  }
  if (input.extraction.text.includes("\0")) {
    throw new Error("OOXML extraction payload contains a NUL byte");
  }
  const text = input.extraction.text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = text.split("\n");
  const digest = input.sourceDigest ?? sha256Hex(canonicalJsonBytes(input.extraction));
  const review = mergeOoxmlReview(
    normalizeExtractorReview(input.extraction.review),
    ooxmlPartialExtractionFlags(input.extraction),
  );

  const doc: IngestedDocument = {
    docKey: input.docKey,
    issuer: input.issuer,
    tenant: input.tenant,
    format: "ooxml",
    title: input.title,
    digest,
    text,
    sections: parseOoxmlSections(lines, input.title),
    links: [],
  };
  if (review !== undefined) {
    doc.review = review;
  }
  return doc;
}
