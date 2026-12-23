/**
 * Partial-extraction diagnostics for the PDF ingestion adapter.
 *
 * `sovereign-pdf-extract` always reports whether its text is the whole
 * document through three top-level diagnostics: `truncated`,
 * `pageLimitReached` and `skippedPages`. Its `review` report is optional
 * and only present when extraction ran with `review: true`. Reading the review
 * report alone therefore lets partial extractions reach indexing, retrieval and
 * export with no review flag at all. This module turns each diagnostic that
 * indicates a partial read into a `review_required` flag, using the same codes
 * and severities the extractor's own review catalog uses (`output_truncated`,
 * `page_limit_reached`, `page_skipped`, all `high`), and leaves merging those
 * flags with the normalized extractor review to `mergePartialReview`.
 *
 * @packageDocumentation
 */

import type { ReviewFlagSummary } from "../types.js";
import {
  booleanDiagnosticIndicatesPartial,
  clipEvidence,
  isRecord,
  skippedItemCount,
} from "./partialReview.js";

/** Longest skipped-page reason kept in a flag message. */
const MAX_REASON_CHARS = 120;
/** Most skipped pages examined and listed in a flag message. */
const MAX_LISTED_PAGES = 5;

interface SkippedPageEvidence {
  page?: number;
  text?: string;
}

function validPageNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : undefined;
}

function describeSkippedPage(entry: unknown): SkippedPageEvidence {
  const numeric = validPageNumber(entry);
  if (numeric !== undefined) return { page: numeric, text: "page " + String(numeric) };
  if (!isRecord(entry)) return {};
  const page = validPageNumber(entry["page"]);
  const reason = entry["reason"];
  const reasonText =
    typeof reason === "string" && reason.length > 0 ? clipEvidence(reason, MAX_REASON_CHARS) : undefined;
  if (page === undefined) return reasonText === undefined ? {} : { text: "(" + reasonText + ")" };
  return {
    page,
    text: reasonText === undefined ? "page " + String(page) : "page " + String(page) + " (" + reasonText + ")",
  };
}

function skippedPagesMessage(value: unknown, count: number): { message: string; location?: string } {
  const base = "One or more pages failed to parse or timed out and were skipped (" + String(count) + ").";
  if (!Array.isArray(value)) return { message: base };
  // Examine at most MAX_LISTED_PAGES entries so a hostile list is never fully scanned for evidence.
  const described: string[] = [];
  let firstPage: number | undefined;
  const examined = Math.min(value.length, MAX_LISTED_PAGES);
  for (let i = 0; i < examined; i += 1) {
    const d = describeSkippedPage(value[i]);
    if (d.text !== undefined) described.push(d.text);
    if (firstPage === undefined && d.page !== undefined) firstPage = d.page;
  }
  const message = described.length > 0 ? base + " Skipped: " + described.join(", ") + "." : base;
  return firstPage === undefined ? { message } : { message, location: "page:" + String(firstPage) };
}

/**
 * Derive `review_required` flags from the PDF partial-extraction diagnostics
 * `truncated`, `pageLimitReached` and `skippedPages`. Returns an empty
 * array when none of them indicates a partial read.
 */
export function pdfPartialExtractionFlags(extraction: unknown): ReviewFlagSummary[] {
  if (!isRecord(extraction)) return [];
  const flags: ReviewFlagSummary[] = [];
  if (booleanDiagnosticIndicatesPartial(extraction["truncated"])) {
    flags.push({
      code: "output_truncated",
      severity: "high",
      message: "Extracted text was cut short by maxOutputChars.",
    });
  }
  if (booleanDiagnosticIndicatesPartial(extraction["pageLimitReached"])) {
    flags.push({
      code: "page_limit_reached",
      severity: "high",
      message: "Extraction stopped because the document page count exceeded maxPages.",
    });
  }
  const skipped = extraction["skippedPages"];
  const count = skippedItemCount(skipped);
  if (count > 0) {
    const evidence = skippedPagesMessage(skipped, count);
    const flag: ReviewFlagSummary = { code: "page_skipped", severity: "high", message: evidence.message };
    if (evidence.location !== undefined) flag.location = evidence.location;
    flags.push(flag);
  }
  return flags;
}
