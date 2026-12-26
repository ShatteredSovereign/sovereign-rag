/**
 * Deterministic binary-format detection for `sovereign-rag build`.
 *
 * Magic bytes and a bounded NUL / UTF-8 / control-byte scan run before any
 * file is chunked or indexed, so raw PDF, Office, image, and generic binary
 * bytes are never treated as Markdown or extractor JSON.
 *
 * @packageDocumentation
 */

import { extname } from "node:path";

const SNIFF_BYTES = 8 * 1024;
const HIGH_CONTROL_RATIO = 0.3;
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const;
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04] as const;
const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0] as const;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const JPEG_MAGIC = [0xff, 0xd8, 0xff] as const;
const GIF87_MAGIC = [0x47, 0x49, 0x46, 0x38, 0x37, 0x61] as const;
const GIF89_MAGIC = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61] as const;
const RIFF_MAGIC = [0x52, 0x49, 0x46, 0x46] as const;
const WEBP_MAGIC = [0x57, 0x45, 0x42, 0x50] as const;

/** Detected binary container or generic binary classification. */
export type BinaryDetectedFormat =
  | "pdf"
  | "docx"
  | "xlsx"
  | "pptx"
  | "ooxml"
  | "zip"
  | "doc"
  | "xls"
  | "ppt"
  | "ole2"
  | "png"
  | "jpeg"
  | "gif"
  | "webp"
  | "binary";

const TOOL_BY_FORMAT: Readonly<Record<BinaryDetectedFormat, string>> = {
  pdf: "sovereign-pdf-extract",
  docx: "sovereign-ooxml-text-extract",
  xlsx: "sovereign-ooxml-text-extract",
  pptx: "sovereign-ooxml-text-extract",
  ooxml: "sovereign-ooxml-text-extract",
  zip: "sovereign-file-intake",
  doc: "sovereign-legacy-office-extract",
  xls: "sovereign-legacy-office-extract",
  ppt: "sovereign-legacy-office-extract",
  ole2: "sovereign-legacy-office-extract",
  png: "sovereign-file-intake",
  jpeg: "sovereign-file-intake",
  gif: "sovereign-file-intake",
  webp: "sovereign-file-intake",
  binary: "sovereign-file-intake",
};

const ZIP_FORMAT_BY_EXT: Readonly<Record<string, BinaryDetectedFormat>> = {
  ".docx": "docx",
  ".xlsx": "xlsx",
  ".pptx": "pptx",
};

const OLE2_FORMAT_BY_EXT: Readonly<Record<string, BinaryDetectedFormat>> = {
  ".doc": "doc",
  ".xls": "xls",
  ".ppt": "ppt",
};

/** Result of classifying a file as binary and therefore not indexable. */
export interface BinaryDetection {
  /** Detected container or generic binary label. */
  detectedFormat: BinaryDetectedFormat;
  /** Sovereign Suite tool that extracts this format into clean text. */
  suggestedTool: string;
}

/** One skipped binary file recorded in the CLI build summary and JSON output. */
export interface SkippedBinaryFile {
  /** Path of the skipped file as given to `build` or discovered in a folder. */
  path: string;
  /** Detected binary format. */
  detectedFormat: BinaryDetectedFormat;
  /** Suggested extractor or intake tool. */
  suggestedTool: string;
}

function startsWithBytes(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false;
  for (let i = 0; i < signature.length; i += 1) {
    if (bytes[offset + i] !== signature[i]) return false;
  }
  return true;
}

function zipFormat(ext: string): BinaryDetectedFormat {
  return ZIP_FORMAT_BY_EXT[ext] ?? "zip";
}

function ole2Format(ext: string): BinaryDetectedFormat {
  return OLE2_FORMAT_BY_EXT[ext] ?? "ole2";
}

function detectImage(bytes: Uint8Array): BinaryDetectedFormat | null {
  if (startsWithBytes(bytes, PNG_MAGIC)) return "png";
  if (startsWithBytes(bytes, JPEG_MAGIC)) return "jpeg";
  if (startsWithBytes(bytes, GIF87_MAGIC) || startsWithBytes(bytes, GIF89_MAGIC)) return "gif";
  if (startsWithBytes(bytes, RIFF_MAGIC) && startsWithBytes(bytes, WEBP_MAGIC, 8)) return "webp";
  return null;
}

function detectMagic(bytes: Uint8Array, ext: string): BinaryDetectedFormat | null {
  if (startsWithBytes(bytes, PDF_MAGIC)) return "pdf";
  if (startsWithBytes(bytes, ZIP_MAGIC)) return zipFormat(ext);
  if (startsWithBytes(bytes, OLE2_MAGIC)) return ole2Format(ext);
  return detectImage(bytes);
}

function suggestedToolFor(format: BinaryDetectedFormat): string {
  return TOOL_BY_FORMAT[format];
}

function sniffWindow(bytes: Uint8Array): Uint8Array {
  return bytes.length <= SNIFF_BYTES ? bytes : bytes.subarray(0, SNIFF_BYTES);
}

function hasNulByte(bytes: Uint8Array): boolean {
  for (const b of bytes) {
    if (b === 0) return true;
  }
  return false;
}

function isAllowedTextControl(b: number): boolean {
  return b === 0x09 || b === 0x0a || b === 0x0c || b === 0x0d;
}

function controlByteRatio(bytes: Uint8Array): number {
  if (bytes.length === 0) return 0;
  let controls = 0;
  for (const b of bytes) {
    if (b < 0x20 && !isAllowedTextControl(b)) controls += 1;
    else if (b === 0x7f) controls += 1;
  }
  return controls / bytes.length;
}

function isInvalidUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return false;
  } catch {
    // intentional-fallback: invalid UTF-8 is classified as binary and skipped.
    return true;
  }
}

function looksLikeGenericBinary(bytes: Uint8Array): boolean {
  const window = sniffWindow(bytes);
  if (hasNulByte(window)) return true;
  if (isInvalidUtf8(bytes)) return true;
  return controlByteRatio(window) >= HIGH_CONTROL_RATIO;
}

/**
 * Classify `bytes` as a binary format that must not be indexed, or `null` when
 * the payload is indexable UTF-8 text or extractor JSON.
 */
export function detectBinaryFormat(bytes: Uint8Array, filePath: string): BinaryDetection | null {
  const ext = extname(filePath).toLowerCase();
  const magic = detectMagic(bytes, ext);
  if (magic !== null) {
    return { detectedFormat: magic, suggestedTool: suggestedToolFor(magic) };
  }
  if (!looksLikeGenericBinary(bytes)) return null;
  return { detectedFormat: "binary", suggestedTool: TOOL_BY_FORMAT.binary };
}

function pdfHint(): string {
  return "extract text with sovereign-pdf-extract, or tables with sovereign-pdf-to-xlsx";
}

function hintForFormat(format: BinaryDetectedFormat, tool: string): string {
  if (format === "pdf") return pdfHint();
  if (TOOL_BY_FORMAT[format] === "sovereign-file-intake") {
    return "inspect and route the file with sovereign-file-intake before indexing";
  }
  return "extract clean text first with " + tool;
}

/** Actionable one-file diagnostic for a skipped binary input. */
export function formatBinarySkipHint(filePath: string, detection: BinaryDetection): string {
  return (
    "Skipped binary file " +
    filePath +
    " (" +
    detection.detectedFormat +
    "): " +
    hintForFormat(detection.detectedFormat, detection.suggestedTool) +
    "."
  );
}

/** Folder-level hint when more than one binary format was skipped. */
export function mixedFolderHint(skipped: readonly SkippedBinaryFile[]): string | null {
  if (skipped.length === 0) return null;
  const formats = new Set(skipped.map((s) => s.detectedFormat));
  if (skipped.length === 1 && formats.size === 1) return null;
  return "Hint: mixed folders can be classified with sovereign-file-intake before sovereign-rag build.";
}

/** Build a `SkippedBinaryFile` record from a path and detection result. */
export function skippedBinaryRecord(filePath: string, detection: BinaryDetection): SkippedBinaryFile {
  return {
    path: filePath,
    detectedFormat: detection.detectedFormat,
    suggestedTool: detection.suggestedTool,
  };
}
