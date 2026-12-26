/**
 * CLI argument parsing, bounded file reading, and input ingestion helpers.
 *
 * @packageDocumentation
 */

import { closeSync, constants as fsConstants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { basename, extname } from "node:path";
import { detectBinaryFormat, formatBinarySkipHint } from "./binaryDetect.js";
import { ingestMarkdown, ingestOoxml, ingestPdf } from "./extractors/index.js";
import type { OoxmlExtractorOutput } from "./extractors/index.js";
import type { IngestedDocument, RagBundle } from "./types.js";

const MAX_SLUG_LENGTH = 79;
const MAX_INPUT_FILE_BYTES = 20 * 1024 * 1024;

/** Parsed CLI flags and positional arguments. */
export interface ParsedArgs {
  /** Key-value flag map (`--flag value` or boolean `"true"`). */
  flags: Map<string, string>;
  /** Positional arguments in order. */
  positionals: string[];
}

/** Parse `--flag [value]` arguments and positional parameters. */
export function parseFlags(args: readonly string[]): ParsedArgs {
  const flags = new Map<string, string>();
  const positionals: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }
    const key = arg.slice(2);
    const next = args[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      flags.set(key, next);
      i += 1;
    } else {
      flags.set(key, "true");
    }
  }
  return { flags, positionals };
}

function readAllFromFd(fd: number, size: number): Buffer {
  const buffer = Buffer.alloc(size);
  let offset = 0;
  while (offset < size) {
    const bytesRead = readSync(fd, buffer, offset, size - offset, offset);
    if (bytesRead <= 0) break;
    offset += bytesRead;
  }
  return offset === size ? buffer : buffer.subarray(0, offset);
}

/** Read a local file with an explicit byte-size ceiling before allocation. */
export function readBoundedFile(filePath: string): Buffer {
  if (lstatSync(filePath).isSymbolicLink()) {
    throw new Error(`refusing symlinked input file: ${filePath}`);
  }
  const noFollow = typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0;
  const fd = openSync(filePath, fsConstants.O_RDONLY | noFollow);
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) {
      throw new Error(`file ${filePath} is not a regular file`);
    }
    if (st.size > MAX_INPUT_FILE_BYTES) {
      throw new Error(`file ${filePath} exceeds maximum size of ${String(MAX_INPUT_FILE_BYTES)} bytes`);
    }
    return readAllFromFd(fd, st.size);
  } finally {
    closeSync(fd);
  }
}

function sanitizeKeySlug(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9_.-]+/g, "-").replace(/^[^A-Za-z0-9]+/, "");
  return (cleaned.length > 0 ? cleaned : "item").slice(0, MAX_SLUG_LENGTH);
}

/**
 * Recognize `sovereign-pdf-extract` JSON. Layout output has `pages`, multi-page text contains
 * form feeds, and every JSON output carries `pageCount` plus the PDF-only diagnostics
 * `pageLimitReached` and `skippedPages`.
 */
function isPdfExtractionJson(parsed: Record<string, unknown>): boolean {
  if ("pages" in parsed || "pageCount" in parsed || "pageLimitReached" in parsed || "skippedPages" in parsed) {
    return true;
  }
  return typeof parsed["text"] === "string" && parsed["text"].includes("\u000c");
}

function toOoxmlOutput(parsed: Record<string, unknown>): OoxmlExtractorOutput {
  const output: OoxmlExtractorOutput = {
    text: typeof parsed["text"] === "string" ? parsed["text"] : "",
  };
  if (typeof parsed["truncated"] === "boolean") output.truncated = parsed["truncated"];
  if (typeof parsed["entryLimitReached"] === "boolean") output.entryLimitReached = parsed["entryLimitReached"];
  if (Array.isArray(parsed["skippedEntries"])) output.skippedEntries = parsed["skippedEntries"];
  const review = parsed["review"];
  if (typeof review === "object" && review !== null && !Array.isArray(review)) {
    output.review = review;
  }
  return output;
}

function rejectBinaryInput(filePath: string, raw: Uint8Array): void {
  const detection = detectBinaryFormat(raw, filePath);
  if (detection === null) return;
  throw new Error(formatBinarySkipHint(filePath, detection));
}

/** Scope and path facts needed to ingest one extractor JSON file. */
interface JsonIngestScope {
  filePath: string;
  issuer: string;
  tenant: string;
  slug: string;
}

function ingestJsonDocument(scope: JsonIngestScope, raw: Buffer): IngestedDocument {
  const rawParsed: unknown = JSON.parse(raw.toString("utf8"));
  if (rawParsed === null || typeof rawParsed !== "object" || Array.isArray(rawParsed)) {
    throw new Error(`JSON input file ${scope.filePath} must contain a top-level object`);
  }
  const parsed = rawParsed as Record<string, unknown>;
  if (isPdfExtractionJson(parsed)) {
    return ingestPdf({
      docKey: `pdf:${scope.slug}`,
      issuer: scope.issuer,
      tenant: scope.tenant,
      title: basename(scope.filePath),
      extraction: parsed,
    });
  }
  return ingestOoxml({
    docKey: `ooxml:${scope.slug}`,
    issuer: scope.issuer,
    tenant: scope.tenant,
    title: basename(scope.filePath),
    extraction: toOoxmlOutput(parsed),
  });
}

/** Ingest already-read Markdown, plain-text, OOXML JSON, or PDF JSON bytes. */
export function loadInputDocumentFromBytes(
  filePath: string,
  raw: Buffer,
  issuer: string,
  tenant: string,
): IngestedDocument {
  rejectBinaryInput(filePath, raw);
  const ext = extname(filePath).toLowerCase();
  const slug = sanitizeKeySlug(basename(filePath, ext));
  if (ext === ".json") {
    return ingestJsonDocument({ filePath, issuer, tenant, slug }, raw);
  }
  return ingestMarkdown({
    docKey: `doc:${slug}`,
    issuer,
    tenant,
    title: basename(filePath),
    content: new Uint8Array(raw),
    plainText: ext === ".txt",
  });
}

/** Ingest a Markdown, plain-text, OOXML JSON, or PDF JSON file within bounded memory. */
export function loadInputDocument(filePath: string, issuer: string, tenant: string): IngestedDocument {
  return loadInputDocumentFromBytes(filePath, readBoundedFile(filePath), issuer, tenant);
}

/** Read and parse a serialized `RagBundle` JSON file within bounded memory. */
export function readBundleFile(path: string): RagBundle {
  return JSON.parse(readBoundedFile(path).toString("utf8")) as RagBundle;
}
