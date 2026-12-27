/**
 * Public API for `sovereign-rag`: the cited graph core, deterministic chunking, BM25 retrieval,
 * the Markdown, OOXML and PDF ingestion adapters, and bundle build, replay and verification.
 *
 * The command line (`cli.js`, `bin.js`), the loopback web viewer (`viewer.js`), the local
 * changelog check (`localCheckUpdate.js`) and the feedback URL builder (`feedback.js`) are
 * deliberately not part of this surface; they are internal and may change without notice.
 *
 * @packageDocumentation
 */

// Cited graph core
export {
  Graph,
  Scope,
  Context,
  Citation,
  NodeRecord,
  EdgeRecord,
  canonicalJsonBytes,
  sha256Hex,
  MAX_BYTES,
  MAX_ROWS,
  MAX_PAGE,
} from "./graphPort.js";
export type { CitationPair, LookupOptions, LookupItem, LookupResult } from "./graphPort.js";

// Documents, chunks, search results and bundles
export type {
  ReviewTier,
  ReviewSeverity,
  ReviewFlagSummary,
  DocumentReview,
  DocumentFormat,
  DocumentSection,
  DocumentLink,
  IngestedDocument,
  Chunk,
  ChunkOptions,
  QueryTermTrace,
  SearchHit,
  SearchOptions,
  SearchResult,
  RagBundle,
} from "./types.js";

// Chunking and retrieval
export { chunkDocument } from "./chunker.js";
export { tokenize, searchChunks } from "./retriever.js";

// Ingestion adapters
export { ingestMarkdown, type MarkdownIngestInput } from "./extractors/markdown.js";
export { ingestOoxml, type OoxmlExtractorOutput, type OoxmlIngestInput } from "./extractors/ooxml.js";
export { ingestPdf, type PdfExtractorOutput, type PdfExtractorPage, type PdfIngestInput } from "./extractors/pdf.js";
export {
  normalizeExtractorReview,
  type RawExtractorReviewFlag,
  type RawExtractorReviewReport,
} from "./extractors/reviewHelper.js";

// Bundles
export { buildBundle, replayBundleGraph, verifyBundle } from "./bundle.js";
export type { BuildBundleOptions, BundleCheckReport } from "./bundle.js";
