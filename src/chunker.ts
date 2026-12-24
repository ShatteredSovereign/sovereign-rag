/**
 * Deterministic, line-anchored document chunking with configurable overlap.
 *
 * @packageDocumentation
 */

import { canonicalJsonBytes, sha256Hex } from './graphPort.js';
import type { Chunk, ChunkOptions, DocumentSection, IngestedDocument } from './types.js';

const DEFAULT_MAX_CHARS = 800;
const DEFAULT_OVERLAP_LINES = 2;
const MIN_MAX_CHARS = 32;

/**
 * Resolve and validate the per-chunk character budget.
 * @param options optional chunking options.
 * @returns a finite integer greater than or equal to MIN_MAX_CHARS.
 */
function resolveMaxChars(options: ChunkOptions | undefined): number {
  const maxChars: number = options?.maxChars ?? DEFAULT_MAX_CHARS;
  if (!Number.isInteger(maxChars) || maxChars < MIN_MAX_CHARS) {
    throw new Error(`maxChars must be a finite integer >= ${String(MIN_MAX_CHARS)}`);
  }
  return maxChars;
}

/**
 * Resolve and validate the line overlap applied between chunks of one section.
 * @param options optional chunking options.
 * @returns a finite integer greater than or equal to zero.
 */
function resolveOverlapLines(options: ChunkOptions | undefined): number {
  const overlapLines: number = options?.overlapLines ?? DEFAULT_OVERLAP_LINES;
  if (!Number.isInteger(overlapLines) || overlapLines < 0) {
    throw new Error('overlapLines must be a finite integer >= 0');
  }
  return overlapLines;
}

/**
 * Build the implicit section that covers an entire document.
 * @param lineCount total number of lines in the document text.
 * @returns a section spanning lines 1..lineCount.
 */
function defaultSection(lineCount: number): DocumentSection {
  return { label: '', startLine: 1, endLine: lineCount };
}

/**
 * Resolve the sections to iterate, falling back to a single whole-document section.
 * @param doc the ingested document.
 * @param lineCount total number of lines in the document text.
 * @returns the list of sections to chunk.
 */
function resolveSections(doc: IngestedDocument, lineCount: number): DocumentSection[] {
  if (doc.sections.length === 0) {
    return [defaultSection(lineCount)];
  }
  return [...doc.sections];
}

/**
 * Greedily determine the last line of a chunk starting at startLine.
 * A single oversized line always terminates as its own one-line chunk.
 * @param lines all document lines.
 * @param startLine first line (1-based inclusive) of the chunk.
 * @param endLine last line (1-based inclusive) available in the section.
 * @param maxChars maximum joined character length for the chunk.
 * @returns the last line (1-based inclusive) belonging to the chunk.
 */
function findChunkEnd(lines: string[], startLine: number, endLine: number, maxChars: number): number {
  let lastLine = startLine;
  let length = 0;
  for (let line = startLine; line <= endLine; line += 1) {
    const added: number = (lines[line - 1] ?? '').length + (length === 0 ? 0 : 1);
    if (length + added > maxChars && line > startLine) {
      break;
    }
    length += added;
    lastLine = line;
  }
  return lastLine;
}

interface ChunkSpan {
  startLine: number;
  endLine: number;
  text: string;
}

interface SectionChunkConfig {
  lines: string[];
  maxChars: number;
  overlapLines: number;
}

/**
 * Build a single chunk with a deterministic identifier and citation pair.
 * @param doc the ingested document.
 * @param section the section the chunk belongs to.
 * @param span line range and text for the chunk.
 * @returns the constructed chunk.
 */
function buildChunk(doc: IngestedDocument, section: DocumentSection, span: ChunkSpan): Chunk {
  const { startLine, endLine, text } = span;
  const chunk: Chunk = {
    chunkId: sha256Hex(canonicalJsonBytes({ docKey: doc.docKey, startLine, endLine, text })),
    docKey: doc.docKey,
    issuer: doc.issuer,
    tenant: doc.tenant,
    text,
    startLine,
    endLine,
    citation: [doc.digest, `${doc.docKey}#L${String(startLine)}`],
    section: section.label,
  };
  if (section.page !== undefined) {
    chunk.page = section.page;
  }
  if (doc.review !== undefined) {
    chunk.review = doc.review;
  }
  return chunk;
}

/**
 * Chunk one section into line-aligned chunks with bounded overlap.
 * @param doc the ingested document.
 * @param section the section to chunk.
 * @param config lines, maxChars, and overlapLines settings.
 * @returns the chunks produced for the section, in document order.
 */
function chunkSection(doc: IngestedDocument, section: DocumentSection, config: SectionChunkConfig): Chunk[] {
  const chunks: Chunk[] = [];
  const startLine: number = Math.max(1, section.startLine);
  const endLine: number = Math.min(config.lines.length, section.endLine);
  let cursor = startLine;
  while (cursor <= endLine) {
    const lastLine: number = findChunkEnd(config.lines, cursor, endLine, config.maxChars);
    const text: string = config.lines.slice(cursor - 1, lastLine).join('\n');
    if (text.trim().length > 0) {
      chunks.push(buildChunk(doc, section, { startLine: cursor, endLine: lastLine, text }));
    }
    if (lastLine >= endLine) {
      break;
    }
    cursor = Math.max(cursor + 1, lastLine + 1 - config.overlapLines);
  }
  return chunks;
}

/**
 * Deterministically split an ingested document into citation-ready chunks.
 * @param doc the ingested document.
 * @param options optional chunking options (maxChars, overlapLines).
 * @returns an ordered list of chunks; empty for empty/whitespace-only documents.
 */
export function chunkDocument(doc: IngestedDocument, options?: ChunkOptions): Chunk[] {
  const maxChars: number = resolveMaxChars(options);
  const overlapLines: number = resolveOverlapLines(options);
  const lines: string[] = doc.text.split('\n');
  const sections: DocumentSection[] = resolveSections(doc, lines.length);
  const chunks: Chunk[] = [];
  for (const section of sections) {
    for (const chunk of chunkSection(doc, section, { lines, maxChars, overlapLines })) {
      chunks.push(chunk);
    }
  }
  return chunks;
}
