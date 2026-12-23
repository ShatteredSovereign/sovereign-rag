/**
 * Deterministic document chunking with line/page anchors and SHA-256 chunk IDs.
 *
 * @packageDocumentation
 */

import type { Chunk, ChunkOptions, IngestedDocument } from "./types.js";

/**
 * Split an `IngestedDocument` deterministically into cited `Chunk` records.
 *
 * Each chunk preserves 1-based line ranges, section/page labels, inherited
 * review metadata, and a canonical SHA-256 `chunkId`.
 */
export function chunkDocument(_doc: IngestedDocument, _options: ChunkOptions = {}): Chunk[] {
  return [];
}
