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

function formatLocation(raw: unknown): string | undefined {
  if (typeof raw === "string" && raw.trim().length > 0) return raw.trim();
  if (typeof raw !== "object" || raw === null) return undefined;
  const obj = raw as Record<string, unknown>;
  if (typeof obj["sheet"] === "string") return "sheet:" + obj["sheet"];
  if (typeof obj["slide"] === "number") return "slide:" + String(obj["slide"]);
  if (typeof obj["page"] === "number") return "page:" + String(obj["page"]);
  if (typeof obj["part"] === "string") return obj["part"];
  return undefined;
}

function parseSingleFlag(item: unknown): ReviewFlagSummary | null {
  if (typeof item !== "object" || item === null) return null;
  const f = item as RawExtractorReviewFlag;
  if (typeof f.code !== "string" || f.code.length === 0) return null;
  const message = typeof f.message === "string" && f.message.length > 0 ? f.message : f.code;
  const samples = Array.isArray(f.samples) ? f.samples : [];
  const loc = formatLocation(f.location) ?? formatLocation(samples[0]);
  const summary: ReviewFlagSummary = {
    code: f.code,
    severity: normalizeSeverity(f.severity),
    message,
  };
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
