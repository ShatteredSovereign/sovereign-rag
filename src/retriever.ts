/**
 * Deterministic Okapi BM25 keyword retrieval with explicit query traces and
 * strict issuer/tenant scope isolation.
 *
 * @packageDocumentation
 */

import type { Chunk, SearchOptions, SearchResult } from "./types.js";

/**
 * Tokenize a query or document string deterministically into lowercase
 * alphanumeric terms.
 */
export function tokenize(_text: string): string[] {
  return [];
}

/**
 * Search chunks within a single `(issuer, tenant)` scope using deterministic
 * Okapi BM25 scoring with explicit per-term query traces.
 */
export function searchChunks(
  _chunks: readonly Chunk[],
  query: string,
  options: SearchOptions,
): SearchResult {
  return {
    query,
    tokens: [],
    scope: [options.issuer, options.tenant],
    scopedChunks: 0,
    hits: [],
  };
}
