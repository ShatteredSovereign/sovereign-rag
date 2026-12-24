/**
 * Document ingestion adapters for Markdown/plain text, OOXML, and PDF extractor outputs.
 *
 * @packageDocumentation
 */

export { ingestMarkdown, type MarkdownIngestInput } from "./markdown.js";
export { ingestOoxml, type OoxmlExtractorOutput, type OoxmlIngestInput } from "./ooxml.js";
export { ingestPdf, type PdfExtractorOutput, type PdfExtractorPage, type PdfIngestInput } from "./pdf.js";
export {
  normalizeExtractorReview,
  type RawExtractorReviewFlag,
  type RawExtractorReviewReport,
} from "./reviewHelper.js";
