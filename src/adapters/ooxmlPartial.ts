/**
 * Partial-extraction diagnostics for the OOXML ingestion adapter.
 *
 * `sovereign-ooxml-text-extract` always reports whether its text is the whole
 * document through three top-level diagnostics: `truncated`,
 * `entryLimitReached` and `skippedEntries`. Its `review` report is optional
 * and only present when extraction ran with `review: true`. Reading the review
 * report alone therefore let partial extractions reach indexing, retrieval and
 * export with no review flag at all. This module turns each diagnostic that
 * indicates a partial read into a `review_required` flag, using the same codes
 * and severities the extractor's own review catalog uses, and merges those
 * flags with the normalized extractor review.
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

export { mergePartialReview as mergeOoxmlReview } from "./partialReview.js";

/** Longest skipped-entry name kept in a flag message. */
const MAX_NAME_CHARS = 120;
/** Most skipped-entry names listed in a flag message. */
const MAX_LISTED_NAMES = 5;

function describeSkippedEntry(entry: unknown): string | undefined {
  if (typeof entry === "string") return entry.length > 0 ? clipEvidence(entry, MAX_NAME_CHARS) : undefined;
  if (!isRecord(entry)) return undefined;
  const name = entry["name"];
  if (typeof name !== "string" || name.length === 0) return undefined;
  const reason = entry["reason"];
  return typeof reason === "string" && reason.length > 0
    ? clipEvidence(name, MAX_NAME_CHARS) + " (" + clipEvidence(reason, MAX_NAME_CHARS) + ")"
    : clipEvidence(name, MAX_NAME_CHARS);
}

function skippedEntriesMessage(value: unknown, count: number): string {
  const base = "One or more document parts were skipped during extraction (" + String(count) + ").";
  if (!Array.isArray(value)) return base;
  // Stop after MAX_LISTED_NAMES descriptions so a hostile list is never fully mapped.
  const described: string[] = [];
  for (const entry of value) {
    if (described.length >= MAX_LISTED_NAMES) break;
    const d = describeSkippedEntry(entry);
    if (d !== undefined) described.push(d);
  }
  return described.length > 0 ? base + " Skipped: " + described.join(", ") + "." : base;
}

/**
 * Derive `review_required` flags from the OOXML partial-extraction diagnostics
 * `truncated`, `entryLimitReached` and `skippedEntries`. Returns an empty
 * array when none of them indicates a partial read.
 */
export function ooxmlPartialExtractionFlags(extraction: unknown): ReviewFlagSummary[] {
  if (!isRecord(extraction)) return [];
  const flags: ReviewFlagSummary[] = [];
  if (booleanDiagnosticIndicatesPartial(extraction["truncated"])) {
    flags.push({
      code: "output_truncated",
      severity: "high",
      message: "Extracted text was cut short by maxOutputChars.",
    });
  }
  if (booleanDiagnosticIndicatesPartial(extraction["entryLimitReached"])) {
    flags.push({
      code: "entry_limit_reached",
      severity: "high",
      message: "Extraction stopped because the part count exceeded maxEntries.",
    });
  }
  const skipped = extraction["skippedEntries"];
  const count = skippedItemCount(skipped);
  if (count > 0) {
    const flag: ReviewFlagSummary = {
      code: "part_skipped",
      severity: "high",
      message: skippedEntriesMessage(skipped, count),
    };
    const first = Array.isArray(skipped) ? describeSkippedEntry(skipped[0]) : undefined;
    if (first !== undefined) flag.location = first;
    flags.push(flag);
  }
  return flags;
}
