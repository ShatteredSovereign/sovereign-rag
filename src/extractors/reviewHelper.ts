/**
 * Shared deterministic review-report normalizer for OOXML and PDF extractor outputs.
 *
 * @packageDocumentation
 */

import type { DocumentReview, ReviewFlagSummary, ReviewSeverity, ReviewTier } from "../types.js";

/** Raw review flag shape emitted by `sovereign-ooxml-text-extract` or `sovereign-pdf-extract`. */
export interface RawExtractorReviewFlag {
  /** Machine-readable flag code. */
  code?: unknown;
  /** Severity level. */
  severity?: unknown;
  /** Human-readable message. */
  message?: unknown;
  /** Optional structured location or sample list. */
  location?: unknown;
  /** Optional sample locations array. */
  samples?: unknown;
}

/** Raw review report shape emitted by `sovereign-ooxml-text-extract` or `sovereign-pdf-extract`. */
export interface RawExtractorReviewReport {
  /** Triage tier. */
  tier?: unknown;
  /** Deduplicated review flags. */
  flags?: unknown;
}

function normalizeTier(value: unknown): ReviewTier {
  if (value === "review_required" || value === "review_recommended" || value === "clean") {
    return value;
  }
  return "clean";
}

function normalizeSeverity(value: unknown): ReviewSeverity {
  if (value === "high" || value === "warn" || value === "info") {
    return value;
  }
  return "info";
}

function formatObjectLocation(obj: Record<string, unknown>): string | undefined {
  if (typeof obj["sheet"] === "string") return "sheet:" + obj["sheet"];
  if (typeof obj["slide"] === "number") return "slide:" + String(obj["slide"]);
  if (typeof obj["page"] === "number") return "page:" + String(obj["page"]);
  if (typeof obj["part"] === "string") return obj["part"];
  return undefined;
}

function formatLocation(raw: unknown): string | undefined {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof raw !== "object" || raw === null) return undefined;
  return formatObjectLocation(raw as Record<string, unknown>);
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function resolveFlagLocation(f: RawExtractorReviewFlag): string | undefined {
  const firstSample: unknown = Array.isArray(f.samples) ? f.samples[0] : undefined;
  return formatLocation(f.location) ?? formatLocation(firstSample);
}

function parseSingleFlag(item: unknown): ReviewFlagSummary | null {
  if (typeof item !== "object" || item === null) return null;
  const f = item as RawExtractorReviewFlag;
  const code = nonEmptyString(f.code);
  if (code === undefined) return null;
  const summary: ReviewFlagSummary = {
    code,
    severity: normalizeSeverity(f.severity),
    message: nonEmptyString(f.message) ?? code,
  };
  const loc = resolveFlagLocation(f);
  if (loc !== undefined) summary.location = loc;
  return summary;
}

/** Normalize an optional raw extractor review report into a `DocumentReview`. */
export function normalizeExtractorReview(raw: unknown): DocumentReview | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const report = raw as RawExtractorReviewReport;
  const rawFlags = Array.isArray(report.flags) ? report.flags : [];
  const flags: ReviewFlagSummary[] = [];
  for (const item of rawFlags) {
    const parsed = parseSingleFlag(item);
    if (parsed !== null) flags.push(parsed);
  }
  return { tier: normalizeTier(report.tier), flags };
}
