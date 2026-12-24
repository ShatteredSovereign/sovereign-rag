/**
 * Shared partial-extraction review helpers for the OOXML and PDF ingestion adapters.
 *
 * Both `sovereign-ooxml-text-extract` and `sovereign-pdf-extract` always report
 * whether their text is the whole document through top-level diagnostics, while
 * their `review` report is optional and only present when extraction ran with
 * `review: true`. These helpers interpret those diagnostics the same fail-closed
 * way for both adapters and merge the resulting flags with the normalized
 * extractor review.
 *
 * @packageDocumentation
 */

import type { DocumentReview, ReviewFlagSummary } from "../types.js";

const TIER_RANK: Record<DocumentReview["tier"], number> = {
  clean: 0,
  review_recommended: 1,
  review_required: 2,
};

/** Whether a value is a non-null, non-array object. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Interpret a boolean-style diagnostic. Only an explicit `false`, `0`,
 * `null` or absent value counts as "not partial". Any other present value
 * (including malformed ones such as `"true"` or `NaN`) fails closed, because a
 * diagnostic that cannot be read as "complete" must not be treated as complete.
 */
export function booleanDiagnosticIndicatesPartial(value: unknown): boolean {
  return value !== undefined && value !== null && value !== false && value !== 0;
}

function numericSkippedCount(value: number): number {
  if (value === 0) return 0;
  return Number.isFinite(value) && value > 0 ? value : 1;
}

/** Count the skipped items a list-style diagnostic describes, failing closed on malformed values. */
export function skippedItemCount(value: unknown): number {
  if (value === undefined || value === null || value === false) return 0;
  if (Array.isArray(value)) return value.length;
  if (typeof value === "number") return numericSkippedCount(value);
  return 1;
}

/** Clip a piece of evidence to `maxChars`, marking the cut with an ellipsis. */
export function clipEvidence(text: string, maxChars: number): string {
  return text.length > maxChars ? text.slice(0, maxChars) + "..." : text;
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
export function mergePartialReview(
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
