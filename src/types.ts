/**
 * Shared public types for `sovereign-rag`.
 *
 * @packageDocumentation
 */

import type { CitationPair } from "./graphPort.js";

/** Overall triage tier carried from OOXML or PDF extraction adapters. */
export type ReviewTier = "clean" | "review_recommended" | "review_required";

/** Severity of an individual deterministic review flag. */
export type ReviewSeverity = "info" | "warn" | "high";

/** Compact review flag carried on ingested documents and retrieval hits. */
export interface ReviewFlagSummary {
  /** Machine-readable flag code (e.g. `hidden_sheet`, `ocr_low_confidence`). */
  code: string;
  /** Severity level. */
  severity: ReviewSeverity;
  /** Human-readable explanation. */
  message: string;
  /** Optional location label (sheet name, slide number, page number). */
  location?: string;
}

/** Deterministic review metadata attached to a document or chunk. */
export interface DocumentReview {
  /** Triage tier. */
  tier: ReviewTier;
  /** Deduplicated review flags. */
  flags: readonly ReviewFlagSummary[];
}

/** Source format of an ingested document. */
export type DocumentFormat = "markdown" | "text" | "ooxml" | "pdf";

/** Logical section or page span within an ingested document. */
export interface DocumentSection {
  /** Section heading, sheet name, slide label, or page label. */
  label: string;
  /** 1-based start line in the normalized document text. */
  startLine: number;
  /** 1-based inclusive end line in the normalized document text. */
  endLine: number;
  /** Optional 1-based page number (primarily for PDF documents). */
  page?: number;
}

/** Outgoing reference discovered during document ingestion. */
export interface DocumentLink {
  /** Relation label matching `[A-Za-z0-9][A-Za-z0-9_-]{0,79}`. */
  relation: string;
  /** Target node key matching `[a-z][a-z0-9_-]{0,30}:[A-Za-z0-9][A-Za-z0-9_.-]{0,79}`. */
  target: string;
  /** 1-based line number where the link appeared. */
  line: number;
}

/** Normalized document produced by an ingestion adapter. */
export interface IngestedDocument {
  /** Valid graph record key (e.g. `doc:policy-1`). */
  docKey: string;
  /** Scope issuer. */
  issuer: string;
  /** Scope tenant. */
  tenant: string;
  /** Source format. */
  format: DocumentFormat;
  /** Human-readable title or filename. */
  title: string;
  /** SHA-256 hex digest of the original source bytes. */
  digest: string;
  /** Normalized UTF-8 text (LF line endings). */
  text: string;
  /** Detected sections or page spans. */
  sections: readonly DocumentSection[];
  /** Candidate outgoing links to include in the cited graph. */
  links: readonly DocumentLink[];
  /** Optional deterministic review metadata from OOXML/PDF extractors. */
  review?: DocumentReview;
}

/** Deterministic chunk produced by `chunkDocument`. */
export interface Chunk {
  /** Deterministic SHA-256 ID over canonical (docKey, startLine, endLine, text). */
  chunkId: string;
  /** Parent document record key. */
  docKey: string;
  /** Scope issuer. */
  issuer: string;
  /** Scope tenant. */
  tenant: string;
  /** 1-based starting line number in the parent document. */
  startLine: number;
  /** 1-based inclusive ending line number in the parent document. */
  endLine: number;
  /** Optional section or sheet/slide label. */
  section?: string;
  /** Optional 1-based page number. */
  page?: number;
  /** Chunk text content. */
  text: string;
  /** Exact citation pair [docSha256, `${docKey}#L${startLine}`]. */
  citation: CitationPair;
  /** Inherited review metadata, if present on the parent document. */
  review?: DocumentReview;
}

/** Options controlling deterministic chunking. */
export interface ChunkOptions {
  /** Target maximum characters per chunk (minimum 32). Default: 800. */
  maxChars?: number;
  /** Number of overlapping lines between consecutive chunks in a section. Default: 2. */
  overlapLines?: number;
}

/** Per-term BM25 scoring breakdown for transparent retrieval traces. */
export interface QueryTermTrace {
  /** Normalized query token. */
  term: string;
  /** Term frequency in this chunk. */
  tf: number;
  /** Document frequency across the scoped corpus. */
  df: number;
  /** Inverse document frequency weight. */
  idf: number;
  /** Additive BM25 score contribution of this term. */
  contribution: number;
}

/** Ranked search hit returned by deterministic BM25 retrieval. */
export interface SearchHit {
  /** Deterministic chunk ID. */
  chunkId: string;
  /** Parent document key. */
  docKey: string;
  /** Exact citation pair [docSha256, recordAnchor]. */
  citation: CitationPair;
  /** BM25 relevance score (rounded to 6 decimals). */
  score: number;
  /** Matched chunk text. */
  text: string;
  /** Optional section label. */
  section?: string;
  /** Optional 1-based page number. */
  page?: number;
  /** Per-term score trace explaining why this chunk matched. */
  queryTrace: readonly QueryTermTrace[];
  /** Inherited review tier, if any. */
  reviewTier?: ReviewTier;
  /** Inherited review flags, if any. */
  reviewFlags?: readonly ReviewFlagSummary[];
}

/** Options for BM25 keyword retrieval. */
export interface SearchOptions {
  /** Required issuer for strict scope isolation. */
  issuer: string;
  /** Required tenant for strict scope isolation. */
  tenant: string;
  /** Maximum hits to return (1..100). Default: 10. */
  limit?: number;
  /** Okapi BM25 k1 parameter. Default: 1.5. */
  k1?: number;
  /** Okapi BM25 b parameter. Default: 0.75. */
  b?: number;
}

/** Result returned by `searchChunks`. */
export interface SearchResult {
  /** Original raw query string. */
  query: string;
  /** Normalized query tokens used for scoring. */
  tokens: readonly string[];
  /** Scope tuple [issuer, tenant]. */
  scope: readonly [string, string];
  /** Number of scoped chunks evaluated. */
  scopedChunks: number;
  /** Ranked hits (deterministic tie-breaking by chunkId). */
  hits: readonly SearchHit[];
}

/** Self-contained serializable workspace bundle produced by `buildBundle`. */
export interface RagBundle {
  /** Bundle schema version. */
  schema: 1;
  /** Scope tuple [issuer, tenant]. */
  scope: readonly [string, string];
  /** Revision identifier. */
  revision: string;
  /** Base64-encoded canonical graph export bytes. */
  graphExportBase64: string;
  /** Lowercase hex SHA-256 of the decoded canonical graph export bytes. */
  graphSha256: string;
  /** Allowed citation pairs used to build and replay the graph. */
  allowed: readonly CitationPair[];
  /** Document metadata summaries. */
  documents: readonly {
    docKey: string;
    title: string;
    format: DocumentFormat;
    digest: string;
    review?: DocumentReview;
  }[];
  /** Deterministic chunks for BM25 retrieval and citation browsing. */
  chunks: readonly Chunk[];
}
