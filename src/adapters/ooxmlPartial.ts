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

import type { DocumentReview, ReviewFlagSummary } from "../types.js";

/** Longest skipped-entry name kept in a flag message. */
const MAX_NAME_CHARS = 120;
/** Most skipped-entry names listed in a flag message. */
const MAX_LISTED_NAMES = 5;

const TIER_RANK: Record<DocumentReview["tier"], number> = {
  clean: 0,
  review_recommended: 1,
  review_required: 2,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Interpret a boolean-style diagnostic. Only an explicit `false`, `0`,
 * `null` or absent value counts as "not partial". Any other present value
 * (including malformed ones such as `"true"` or `NaN`) fails closed, because a
 * diagnostic that cannot be read as "complete" must not be treated as complete.
 */
function booleanDiagnosticIndicatesPartial(value: unknown): boolean {
  return value !== undefined && value !== null && value !== false && value !== 0;
}

/** Count the skipped entries a `skippedEntries` value describes, failing closed on malformed values. */
function skippedEntryCount(value: unknown): number {
  if (value === undefined || value === null) return 0;
  if (Array.isArray(value)) return value.length;
  if (typeof value === "number") {
    if (value === 0) return 0;
    return Number.isFinite(value) && value > 0 ? value : 1;
  }
  if (value === false) return 0;
  return 1;
}

function clipName(name: string): string {
  return name.length > MAX_NAME_CHARS ? name.slice(0, MAX_NAME_CHARS) + "..." : name;
}

function describeSkippedEntry(entry: unknown): string | undefined {
  if (typeof entry === "string") return entry.length > 0 ? clipName(entry) : undefined;
  if (!isRecord(entry)) return undefined;
  const name = entry["name"];
  if (typeof name !== "string" || name.length === 0) return undefined;
  const reason = entry["reason"];
  return typeof reason === "string" && reason.length > 0
    ? clipName(name) + " (" + clipName(reason) + ")"
    : clipName(name);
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
  const count = skippedEntryCount(skipped);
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

function higherTier(a: DocumentReview["tier"], b: DocumentReview["tier"]): DocumentReview["tier"] {
  return TIER_RANK[a] >= TIER_RANK[b] ? a : b;
}

/**
 * Merge the normalized extractor review with partial-extraction flags.
 *
 * Contract: the result is `undefined` only when there is neither an extractor
 * review nor a partial-extraction flag, so clean documents without a review
 * report keep their existing shape. When any partial flag exists, the tier is
 * at least `review_required`. Extractor flags are kept in their original order
 * and a partial flag is appended only when the extractor review does not
 * already carry that code, so a `review: true` extraction is not duplicated.
 */
export function mergeOoxmlReview(
  review: DocumentReview | undefined,
  partialFlags: readonly ReviewFlagSummary[],
): DocumentReview | undefined {
  if (partialFlags.length === 0) return review;
  const existing = review?.flags ?? [];
  const existingCodes = new Set(existing.map((f) => f.code));
  const added = partialFlags.filter((f) => !existingCodes.has(f.code));
  return {
    tier: higherTier(review?.tier ?? "clean", "review_required"),
    flags: [...existing, ...added],
  };
}
