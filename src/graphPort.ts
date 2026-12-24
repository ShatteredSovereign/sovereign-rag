/**
 * Detached read-only cited graph projection.
 *
 * Exact TypeScript port of `python/graph_port.py` with byte-for-byte
 * canonical JSON export and SHA-256 digest parity.
 *
 * @packageDocumentation
 */

import {
  Citation,
  Context,
  EdgeRecord,
  KEY_RE,
  MAX_BYTES,
  MAX_PAGE,
  MAX_ROWS,
  NAME_RE,
  NodeRecord,
  SHA_RE,
  Scope,
  canonicalJsonBytes,
  codePointCompare,
  isValidPattern,
  requireOk,
  sha256Hex,
} from "./graphRecords.js";
import type { CitationPair, LookupItem, LookupOptions, LookupResult } from "./graphRecords.js";

export {
  Citation,
  Context,
  EdgeRecord,
  MAX_BYTES,
  MAX_PAGE,
  MAX_ROWS,
  NodeRecord,
  Scope,
  canonicalJsonBytes,
  sha256Hex,
};
export type { CitationPair, LookupItem, LookupOptions, LookupResult };

const BINDING_TUPLE_LENGTH = 4;
const NODE_TUPLE_LENGTH = 3;
const EDGE_TUPLE_LENGTH = 6;
const DEFAULT_LOOKUP_LIMIT = 8;

function checkRow(context: Context, rowScope: unknown, evidence: unknown, key: string): void {
  requireOk(rowScope instanceof Scope && rowScope.equals(context.scope), "scope mismatch");
  requireOk(isValidPattern(KEY_RE, key));
  requireOk(evidence instanceof Citation && context.isAllowed(evidence), "citation not allowed");
  requireOk(evidence.recordKey() === key, "citation points elsewhere");
}

function compareEdgeTuple(a: EdgeRecord, b: EdgeRecord): number {
  const s = codePointCompare(a.source, b.source);
  if (s !== 0) return s;
  const r = codePointCompare(a.relation, b.relation);
  if (r !== 0) return r;
  return codePointCompare(a.target, b.target);
}

interface IndexedGraph {
  records: ReadonlyMap<string, Citation>;
  links: readonly EdgeRecord[];
  adjacency: ReadonlyMap<string, readonly EdgeRecord[]>;
}

function appendAdjacency(adj: Map<string, EdgeRecord[]>, endpoint: string, row: EdgeRecord): void {
  const list = adj.get(endpoint);
  if (list) {
    list.push(row);
  } else {
    adj.set(endpoint, [row]);
  }
}

function buildAdjacency(links: readonly EdgeRecord[]): ReadonlyMap<string, readonly EdgeRecord[]> {
  const adjMutable = new Map<string, EdgeRecord[]>();
  for (const row of links) {
    appendAdjacency(adjMutable, row.source, row);
    if (row.target !== row.source) {
      appendAdjacency(adjMutable, row.target, row);
    }
  }
  const adjacency = new Map<string, readonly EdgeRecord[]>();
  for (const [k, v] of adjMutable.entries()) {
    adjacency.set(k, Object.freeze([...v]));
  }
  return adjacency;
}

function indexGraph(
  context: Context,
  nodes: readonly NodeRecord[],
  edges: readonly EdgeRecord[],
): IndexedGraph {
  requireOk(context instanceof Context);
  requireOk(Array.isArray(nodes) && nodes.length <= MAX_ROWS, "invalid inventory");
  requireOk(Array.isArray(edges) && edges.length <= MAX_ROWS, "invalid inventory");

  const records = new Map<string, Citation>();
  for (const row of nodes) {
    requireOk(row instanceof NodeRecord);
    checkRow(context, row.scope, row.evidence, row.key);
    requireOk(!records.has(row.key), "duplicate node");
    records.set(row.key, row.evidence);
  }

  const linkMap = new Map<string, EdgeRecord>();
  for (const row of edges) {
    requireOk(row instanceof EdgeRecord);
    checkRow(context, row.scope, row.evidence, row.source);
    requireOk(isValidPattern(KEY_RE, row.target) && isValidPattern(NAME_RE, row.relation));
    const tupleKey = `${row.source}\0${row.relation}\0${row.target}`;
    requireOk(!linkMap.has(tupleKey), "duplicate edge");
    linkMap.set(tupleKey, row);
  }

  const links = [...linkMap.values()].sort(compareEdgeTuple);
  return { records, links: Object.freeze(links), adjacency: buildAdjacency(links) };
}

function parseReplayDoc(
  context: Context,
  data: Uint8Array,
): { nodes: NodeRecord[]; edges: EdgeRecord[] } {
  const text = new TextDecoder("ascii", { fatal: true }).decode(data);
  const parsed: unknown = JSON.parse(text);
  requireOk(typeof parsed === "object" && parsed !== null && !Array.isArray(parsed));
  const doc = parsed as Record<string, unknown>;
  const binding = doc["binding"];
  const expectedBinding = context.binding();
  requireOk(
    Array.isArray(binding) &&
      binding.length === BINDING_TUPLE_LENGTH &&
      binding.every((v, i) => v === expectedBinding[i]),
    "scope or snapshot changed",
  );
  const rawNodes = doc["nodes"];
  const rawEdges = doc["edges"];
  requireOk(Array.isArray(rawNodes) && rawNodes.length <= MAX_ROWS);
  requireOk(Array.isArray(rawEdges) && rawEdges.length <= MAX_ROWS);

  const nodes: NodeRecord[] = [];
  for (const r of rawNodes) {
    requireOk(Array.isArray(r) && r.length === NODE_TUPLE_LENGTH);
    nodes.push(new NodeRecord(context.scope, r[0] as string, new Citation(r[1] as string, r[2] as string)));
  }
  const edges: EdgeRecord[] = [];
  for (const r of rawEdges) {
    requireOk(Array.isArray(r) && r.length === EDGE_TUPLE_LENGTH);
    edges.push(
      new EdgeRecord(
        context.scope,
        r[0] as string,
        r[1] as string,
        r[2] as string,
        new Citation(r[3] as string, r[4] as string),
      ),
    );
  }
  return { nodes, edges };
}

/** Immutable, scoped, cited graph projection supporting lookup, canonical export, and replay. */
export class Graph {
  private readonly context: Context;
  private readonly nodes: ReadonlyMap<string, Citation>;
  private readonly edges: readonly EdgeRecord[];
  private readonly adjacency: ReadonlyMap<string, readonly EdgeRecord[]>;

  private constructor(context: Context, indexed: IndexedGraph) {
    this.context = context;
    this.nodes = indexed.records;
    this.edges = indexed.links;
    this.adjacency = indexed.adjacency;
    Object.freeze(this);
  }

  /** Build a validated graph projection for a single context. */
  static build(context: Context, nodes: readonly NodeRecord[], edges: readonly EdgeRecord[]): Graph {
    return new Graph(context, indexGraph(context, nodes, edges));
  }

  private guard(context: Context): void {
    requireOk(context instanceof Context && context.equals(this.context), "scope or snapshot changed");
  }

  private buildLookupItem(key: string, row: EdgeRecord): LookupItem {
    const missing = this.missingEndpoints(row);
    const peer = key === row.source ? row.target : row.source;
    const peerCit = missing.length === 0 ? (this.nodes.get(peer)?.pair() ?? null) : null;
    return {
      source: row.source,
      relation: row.relation,
      target: row.target,
      evidence: row.evidence.pair(),
      missing,
      status: missing.length > 0 ? "unresolved" : "resolved",
      peer_evidence: peerCit,
    };
  }

  private missingEndpoints(row: EdgeRecord): string[] {
    const out: string[] = [];
    if (!this.nodes.has(row.source)) out.push(row.source);
    if (row.target !== row.source && !this.nodes.has(row.target)) out.push(row.target);
    return out.sort(codePointCompare);
  }

  /** Return all sorted node keys in this graph for a matching context. */
  nodeKeys(context: Context): string[] {
    this.guard(context);
    return [...this.nodes.keys()].sort(codePointCompare);
  }

  /** Return all unresolved edges (edges with at least one missing endpoint). */
  unresolvedEdges(context: Context): LookupItem[] {
    this.guard(context);
    const out: LookupItem[] = [];
    for (const row of this.edges) {
      const missing = this.missingEndpoints(row);
      if (missing.length > 0) {
        out.push({
          source: row.source,
          relation: row.relation,
          target: row.target,
          evidence: row.evidence.pair(),
          missing,
          status: "unresolved",
          peer_evidence: null,
        });
      }
    }
    return out;
  }

  private validateLookupArgs(key: string, limit: number, offset: number): void {
    requireOk(isValidPattern(KEY_RE, key) && Number.isInteger(limit) && limit >= 1 && limit <= MAX_PAGE);
    requireOk(Number.isInteger(offset) && offset >= 0 && offset <= MAX_ROWS);
  }

  /** One hop in either direction. Missing endpoints never become nodes. */
  lookup(context: Context, key: string, options: LookupOptions = {}): LookupResult {
    this.guard(context);
    const limit = options.limit ?? DEFAULT_LOOKUP_LIMIT;
    const offset = options.offset ?? 0;
    this.validateLookupArgs(key, limit, offset);

    const rows = this.adjacency.get(key) ?? [];
    const slice = rows.slice(offset, offset + limit);
    const items: LookupItem[] = slice.map((row) => this.buildLookupItem(key, row));
    const end = offset + items.length;
    const nodeCit = this.nodes.get(key);
    return {
      scope: [context.scope.issuer, context.scope.tenant],
      revision: context.revision,
      key,
      status: nodeCit ? "found" : "missing",
      evidence: nodeCit ? nodeCit.pair() : null,
      items,
      total: rows.length,
      next_offset: end < rows.length ? end : null,
    };
  }

  /** Export canonical ASCII JSON bytes identical to `python/graph_port.py`. */
  export(context: Context): Uint8Array {
    this.guard(context);
    const sortedKeys = [...this.nodes.keys()].sort(codePointCompare);
    const nodes = sortedKeys.map((k) => {
      const cit = this.nodes.get(k);
      requireOk(cit !== undefined);
      return [k, ...cit.pair()];
    });
    const edges = this.edges.map((e) => [
      e.source,
      e.relation,
      e.target,
      ...e.evidence.pair(),
      this.missingEndpoints(e),
    ]);
    return canonicalJsonBytes({
      schema: 1,
      binding: context.binding(),
      nodes,
      edges,
    });
  }

  /**
   * Replay a canonical snapshot pinned to an externally protected SHA-256 digest.
   * Re-checks every byte, scope, citation grant, and unresolved link.
   */
  static replay(context: Context, data: Uint8Array, expectedSha256: string): Graph {
    requireOk(context instanceof Context && data instanceof Uint8Array && data.byteLength <= MAX_BYTES);
    requireOk(
      isValidPattern(SHA_RE, expectedSha256) && sha256Hex(data) === expectedSha256,
      "snapshot digest mismatch",
    );
    let parsed: { nodes: NodeRecord[]; edges: EdgeRecord[] };
    try {
      parsed = parseReplayDoc(context, data);
    } catch (err) {
      if (err instanceof Error && err.message === "scope or snapshot changed") {
        throw err;
      }
      throw new Error("invalid snapshot", { cause: err });
    }
    const projection = Graph.build(context, parsed.nodes, parsed.edges);
    const reExported = projection.export(context);
    requireOk(
      reExported.byteLength === data.byteLength && reExported.every((b, i) => b === data[i]),
      "noncanonical or inconsistent snapshot",
    );
    return projection;
  }
}
