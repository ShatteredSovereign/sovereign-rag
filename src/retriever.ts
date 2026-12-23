import type {
  Chunk,
  QueryTermTrace,
  SearchHit,
  SearchOptions,
  SearchResult,
} from './types.js';

/** Diacritical combining marks removed after NFKD normalization. */
const COMBINING_MARKS = /[\u0300-\u036f]/g;

/** Lowercase ASCII alphanumeric token pattern. */
const ASCII_TOKENS = /[a-z0-9]+/g;

const DEFAULT_LIMIT = 10;
const MIN_LIMIT = 1;
const MAX_LIMIT = 100;
const DEFAULT_K1 = 1.5;
const DEFAULT_B = 0.75;
const ROUND_SCALE = 1e6;
const IDF_SMOOTHING = 0.5;

/** Per-chunk inverted statistics used while scoring a scoped corpus. */
interface CorpusEntry {
  chunk: Chunk;
  termCounts: Map<string, number>;
  length: number;
}

/** Corpus level statistics computed once per search. */
interface CorpusStats {
  entries: CorpusEntry[];
  documentFrequency: Map<string, number>;
  documentCount: number;
  averageLength: number;
}

/**
 * Count occurrences of every token in `text`.
 *
 * @param text Raw document text.
 * @returns Map of token to raw term frequency.
 */
function countTerms(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const term of tokenize(text)) {
    counts.set(term, (counts.get(term) ?? 0) + 1);
  }
  return counts;
}

/**
 * Sum every value of a frequency map (i.e. the raw document length).
 *
 * @param counts Term frequency map.
 * @returns Total number of tokens.
 */
function sumCounts(counts: ReadonlyMap<string, number>): number {
  let total = 0;
  for (const count of counts.values()) {
    total += count;
  }
  return total;
}

/**
 * Round a number to six decimal places for stable, comparable output.
 *
 * @param value Value to round.
 * @returns Value rounded to 6 decimals.
 */
function round6(value: number): number {
  return Math.round(value * ROUND_SCALE) / ROUND_SCALE;
}

/**
 * Keep the first appearance of every token, preserving query order.
 *
 * @param tokens Tokens in query order.
 * @returns Deduplicated tokens.
 */
function dedupeTokens(tokens: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const token of tokens) {
    if (seen.has(token)) {
      continue;
    }
    seen.add(token);
    unique.push(token);
  }
  return unique;
}

/**
 * Enforce strict scope isolation on the incoming chunk list.
 *
 * @param chunks Candidate chunks.
 * @param issuer Required issuer.
 * @param tenant Required tenant.
 * @returns Chunks whose issuer and tenant both match exactly.
 */
function scopeChunks(
  chunks: readonly Chunk[],
  issuer: string,
  tenant: string,
): Chunk[] {
  return chunks.filter(
    (chunk: Chunk): boolean => chunk.issuer === issuer && chunk.tenant === tenant,
  );
}

/**
 * Validate and resolve the result limit.
 *
 * @param value Supplied limit, if any.
 * @returns Resolved integer limit in [1, 100].
 */
function resolveLimit(value: number | undefined): number {
  if (value === undefined) {
    return DEFAULT_LIMIT;
  }
  if (!Number.isInteger(value) || value < MIN_LIMIT || value > MAX_LIMIT) {
    throw new RangeError(
      `limit must be an integer in [${String(MIN_LIMIT)}, ${String(MAX_LIMIT)}]`,
    );
  }
  return value;
}

/**
 * Validate and resolve the BM25 term frequency saturation parameter.
 *
 * @param value Supplied k1, if any.
 * @returns Resolved finite k1 greater than zero.
 */
function resolveK1(value: number | undefined): number {
  if (value === undefined) {
    return DEFAULT_K1;
  }
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError('k1 must be a finite number greater than 0');
  }
  return value;
}

/**
 * Validate and resolve the BM25 length normalization parameter.
 *
 * @param value Supplied b, if any.
 * @returns Resolved finite b in [0, 1].
 */
function resolveB(value: number | undefined): number {
  if (value === undefined) {
    return DEFAULT_B;
  }
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new RangeError('b must be a finite number in [0, 1]');
  }
  return value;
}

/**
 * Build corpus statistics for the already scoped chunk list.
 *
 * @param scoped Chunks that passed scope isolation.
 * @returns Corpus statistics used by the scorer.
 */
function buildCorpus(scoped: readonly Chunk[]): CorpusStats {
  const documentFrequency = new Map<string, number>();
  const entries: CorpusEntry[] = [];
  let totalTokens = 0;
  for (const chunk of scoped) {
    const termCounts = countTerms(chunk.text);
    const length = sumCounts(termCounts);
    for (const term of termCounts.keys()) {
      documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
    }
    totalTokens += length;
    entries.push({ chunk, termCounts, length });
  }
  return {
    entries,
    documentFrequency,
    documentCount: entries.length,
    averageLength: entries.length === 0 ? 0 : totalTokens / entries.length,
  };
}

/**
 * Standard Okapi BM25 inverse document frequency.
 *
 * @param corpus Corpus statistics.
 * @param term Query term.
 * @returns idf for the term within the scoped corpus.
 */
function inverseDocumentFrequency(corpus: CorpusStats, term: string): number {
  const df = corpus.documentFrequency.get(term) ?? 0;
  return Math.log(
    1 + (corpus.documentCount - df + IDF_SMOOTHING) / (df + IDF_SMOOTHING),
  );
}

/**
 * BM25 term frequency saturation weight for a single query term.
 *
 * @param tf Raw term frequency in the chunk.
 * @param length Document length in tokens.
 * @param averageLength Mean document length of the scoped corpus.
 * @param k1 Saturation parameter.
 * @param b Length normalization parameter.
 * @returns Weight applied to the term idf.
 */
function termWeight(
  tf: number,
  length: number,
  averageLength: number,
  k1: number,
  b: number,
): number {
  const normalization = k1 * (1 - b + b * (length / averageLength));
  return (tf * (k1 + 1)) / (tf + normalization);
}

/**
 * Order hits by descending score with a deterministic chunkId tie-break.
 *
 * @param left Left hand hit.
 * @param right Right hand hit.
 * @returns Negative, positive or zero comparison result.
 */
function compareChunkIds(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

/**
 * Compare two hits for deterministic ordering.
 *
 * @param left Left hand hit.
 * @param right Right hand hit.
 * @returns Negative, positive or zero comparison result.
 */
function compareHits(left: SearchHit, right: SearchHit): number {
  if (left.score !== right.score) {
    return right.score - left.score;
  }
  return compareChunkIds(left.chunkId, right.chunkId);
}

/**
 * Project a scored corpus entry onto the public hit shape.
 *
 * Optional fields are only assigned when the source chunk defines them so the
 * result satisfies `exactOptionalPropertyTypes`.
 *
 * @param entry Scored corpus entry.
 * @param score Unrounded total score.
 * @param queryTrace Per term trace.
 * @returns Public search hit.
 */
function toHit(
  entry: CorpusEntry,
  score: number,
  queryTrace: QueryTermTrace[],
): SearchHit {
  const hit: SearchHit = {
    chunkId: entry.chunk.chunkId,
    docKey: entry.chunk.docKey,
    citation: entry.chunk.citation,
    text: entry.chunk.text,
    score: round6(score),
    queryTrace,
  };
  const { section, page, review } = entry.chunk;
  if (section !== undefined) {
    hit.section = section;
  }
  if (page !== undefined) {
    hit.page = page;
  }
  if (review !== undefined) {
    hit.reviewTier = review.tier;
    hit.reviewFlags = [...review.flags];
  }
  return hit;
}

/**
 * Score a single chunk against the query terms.
 *
 * @param corpus Corpus statistics.
 * @param entry Chunk to score.
 * @param tokens Deduplicated query tokens.
 * @param k1 Saturation parameter.
 * @param b Length normalization parameter.
 * @returns The hit, or undefined when nothing matched.
 */
function scoreEntry(
  corpus: CorpusStats,
  entry: CorpusEntry,
  tokens: readonly string[],
  k1: number,
  b: number,
): SearchHit | undefined {
  const queryTrace: QueryTermTrace[] = [];
  let score = 0;
  for (const term of tokens) {
    const tf = entry.termCounts.get(term) ?? 0;
    if (tf === 0) {
      continue;
    }
    const df = corpus.documentFrequency.get(term) ?? 0;
    const idf = inverseDocumentFrequency(corpus, term);
    const contribution = idf * termWeight(tf, entry.length, corpus.averageLength, k1, b);
    score += contribution;
    queryTrace.push({
      term,
      df,
      idf: round6(idf),
      tf,
      contribution: round6(contribution),
    });
  }
  if (score <= 0) {
    return undefined;
  }
  return toHit(entry, score, queryTrace);
}

/**
 * Rank the scoped corpus and truncate to the requested limit.
 *
 * @param corpus Corpus statistics.
 * @param tokens Deduplicated query tokens.
 * @param k1 Saturation parameter.
 * @param b Length normalization parameter.
 * @param limit Maximum number of hits to return.
 * @returns Deterministically ordered hits.
 */
function rankChunks(
  corpus: CorpusStats,
  tokens: readonly string[],
  k1: number,
  b: number,
  limit: number,
): SearchHit[] {
  const hits: SearchHit[] = [];
  for (const entry of corpus.entries) {
    const hit = scoreEntry(corpus, entry, tokens, k1, b);
    if (hit !== undefined) {
      hits.push(hit);
    }
  }
  hits.sort(compareHits);
  return hits.slice(0, limit);
}

/**
 * Tokenize raw text into lowercase ASCII alphanumeric tokens.
 *
 * The text is lowercased, normalized with NFKD, stripped of combining marks
 * (U+0300-U+036F) and finally split on every non `[a-z0-9]` character.
 *
 * @param text Raw text to tokenize.
 * @returns Tokens in source order (duplicates preserved).
 */
export function tokenize(text: string): string[] {
  const folded = text
    .normalize('NFKD')
    .replace(COMBINING_MARKS, '')
    .toLowerCase();
  return folded.match(ASCII_TOKENS) ?? [];
}

/**
 * Deterministic Okapi BM25 retrieval with strict tenant/issuer isolation.
 *
 * Only chunks whose `issuer` and `tenant` both match the options are scored;
 * the BM25 corpus statistics (idf, avgdl) are computed over that scoped subset
 * alone, so results can never leak across tenants or issuers.
 *
 * @param chunks Candidate chunks from any scope.
 * @param query Raw query text.
 * @param options Scope plus optional `limit` (1..100, default 10), `k1`
 * (finite > 0, default 1.5) and `b` (finite 0..1, default 0.75).
 * @returns Search result with tokens, scope, scoped chunk count and hits.
 * @throws RangeError When `limit`, `k1` or `b` is out of range.
 */
export function searchChunks(
  chunks: readonly Chunk[],
  query: string,
  options: SearchOptions,
): SearchResult {
  const limit = resolveLimit(options.limit);
  const k1 = resolveK1(options.k1);
  const b = resolveB(options.b);
  const scoped = scopeChunks(chunks, options.issuer, options.tenant);
  const tokens = dedupeTokens(tokenize(query));
  const scope: [string, string] = [options.issuer, options.tenant];
  if (tokens.length === 0 || scoped.length === 0) {
    return { query, tokens, scope, scopedChunks: scoped.length, hits: [] };
  }
  const hits = rankChunks(buildCorpus(scoped), tokens, k1, b, limit);
  return { query, tokens, scope, scopedChunks: scoped.length, hits };
}
