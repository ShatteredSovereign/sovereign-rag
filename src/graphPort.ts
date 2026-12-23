/**
 * Detached read-only cited graph projection.
 *
 * Exact TypeScript port of `python/graph_port.py` with byte-for-byte
 * canonical JSON export and SHA-256 digest parity.
 *
 * @packageDocumentation
 */

import { createHash } from "node:crypto";

const KEY_RE = /^[a-z][a-z0-9_-]{0,30}:[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const LINE_RE = /^[1-9][0-9]{0,8}$/;

/** Maximum snapshot byte size (20 MiB). */
export const MAX_BYTES = 20 * 1024 * 1024;
/** Maximum node or edge inventory size. */
export const MAX_ROWS = 16384;
/** Maximum page size for lookup queries. */
export const MAX_PAGE = 32;

function requireOk(condition: boolean, message = "invalid graph data"): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function isValidPattern(re: RegExp, value: unknown): value is string {
  return typeof value === "string" && re.test(value);
}

/**
 * Compare two strings by Unicode code-point order, matching Python's default
 * lexicographical `str` ordering.
 */
function codePointCompare(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * Escape a JSON string to pure ASCII matching Python's
 * `json.dumps(..., ensure_ascii=True, separators=(",", ":"))`.
 */
function encodeAsciiString(value: string): string {
  const escaped = JSON.stringify(value);
  let out = "";
  for (let i = 0; i < escaped.length; i += 1) {
    const code = escaped.charCodeAt(i);
    if (code >= 0x80) {
      out += "\\u" + code.toString(16).padStart(4, "0");
    } else {
      out += escaped[i] ?? "";
    }
  }
  return out;
}

/**
 * Canonical JSON serialization matching Python's
 * `json.dumps(obj, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("ascii")`.
 */
export function canonicalJsonBytes(value: unknown): Uint8Array {
  return new TextEncoder().encode(canonicalJsonString(value));
}

function canonicalJsonString(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    requireOk(Number.isFinite(value), "NaN or Infinity not allowed");
    return String(value);
  }
  if (typeof value === "string") return encodeAsciiString(value);
  if (Array.isArray(value)) {
    return "[" + value.map((item) => canonicalJsonString(item)).join(",") + "]";
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort(codePointCompare);
    const parts = keys.map((k) => encodeAsciiString(k) + ":" + canonicalJsonString(record[k]));
    return "{" + parts.join(",") + "}";
  }
  throw new Error("unsupported JSON value");
}

/** Compute lowercase hex SHA-256 of raw bytes. */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Tuple representation of a citation: [sha256Digest, recordAnchor]. */
export type CitationPair = readonly [digest: string, anchor: string];

/** Scope binding an issuer and tenant; no cross-scope links are permitted. */
export class Scope {
  readonly issuer: string;
  readonly tenant: string;

  constructor(issuer: string, tenant: string) {
    requireOk(isValidPattern(NAME_RE, issuer) && isValidPattern(NAME_RE, tenant));
    this.issuer = issuer;
    this.tenant = tenant;
    Object.freeze(this);
  }

  /** Return true when another Scope has the exact same issuer and tenant. */
  equals(other: unknown): boolean {
    return other instanceof Scope && this.issuer === other.issuer && this.tenant === other.tenant;
  }
}

/** Immutable source citation pairing a SHA-256 byte digest with a record#Lline anchor. */
export class Citation {
  readonly digest: string;
  readonly anchor: string;

  constructor(digest: string, anchor: string) {
    requireOk(isValidPattern(SHA_RE, digest) && typeof anchor === "string" && anchor.length <= 123);
    const idx = anchor.indexOf("#L");
    requireOk(idx > 0);
    const record = anchor.slice(0, idx);
    const line = anchor.slice(idx + 2);
    requireOk(isValidPattern(KEY_RE, record) && isValidPattern(LINE_RE, line));
    this.digest = digest;
    this.anchor = anchor;
    Object.freeze(this);
  }

  /** Return the [digest, anchor] pair used in canonical exports and lookup items. */
  pair(): CitationPair {
    return [this.digest, this.anchor];
  }

  /** Return the record key portion before `#L`. */
  recordKey(): string {
    return this.anchor.slice(0, this.anchor.indexOf("#L"));
  }

  /** Return a unique string key for set/map deduplication. */
  keyString(): string {
    return `${this.digest}|${this.anchor}`;
  }

  /** Compare citations in Python tuple order: (digest, anchor). */
  static compare(a: Citation, b: Citation): number {
    const d = codePointCompare(a.digest, b.digest);
    return d !== 0 ? d : codePointCompare(a.anchor, b.anchor);
  }
}

/** Trusted projection context binding scope, revision, and allowed citation grant. */
export class Context {
  readonly scope: Scope;
  readonly revision: string;
  readonly allowed: ReadonlySet<string>;
  private readonly grant: string;

  constructor(scope: Scope, revision: string, allowed: Iterable<Citation>) {
    requireOk(scope instanceof Scope && isValidPattern(NAME_RE, revision));
    const dedup = new Map<string, Citation>();
    for (const item of allowed) {
      requireOk(item instanceof Citation);
      dedup.set(item.keyString(), item);
      requireOk(dedup.size <= 2 * MAX_ROWS);
    }
    const sorted = [...dedup.values()].sort((a, b) => Citation.compare(a, b));
    const anchors = new Set<string>();
    const pairs: CitationPair[] = [];
    for (const c of sorted) {
      requireOk(!anchors.has(c.anchor), "ambiguous anchor");
      anchors.add(c.anchor);
      pairs.push(c.pair());
    }
    this.scope = scope;
    this.revision = revision;
    this.allowed = new Set(dedup.keys());
    this.grant = sha256Hex(canonicalJsonBytes(pairs));
    Object.freeze(this);
  }

  /** Check whether a citation is in this context's allowed grant. */
  isAllowed(citation: Citation): boolean {
    return citation instanceof Citation && this.allowed.has(citation.keyString());
  }

  /** Return the canonical binding tuple [issuer, tenant, revision, grantSha256]. */
  binding(): readonly [string, string, string, string] {
    return [this.scope.issuer, this.scope.tenant, this.revision, this.grant];
  }

  /** Return true when another Context has identical scope, revision, and grant digest. */
  equals(other: unknown): boolean {
    if (!(other instanceof Context)) return false;
    return (
      this.scope.equals(other.scope) &&
      this.revision === other.revision &&
      this.grant === other.grant
    );
  }
}

/** Cited graph node within a single scope. */
export class NodeRecord {
  readonly scope: Scope;
  readonly key: string;
  readonly evidence: Citation;

  constructor(scope: Scope, key: string, evidence: Citation) {
    this.scope = scope;
    this.key = key;
    this.evidence = evidence;
    Object.freeze(this);
  }
}

/** Cited directed edge within a single scope. */
export class EdgeRecord {
  readonly scope: Scope;
  readonly source: string;
  readonly relation: string;
  readonly target: string;
  readonly evidence: Citation;

  constructor(
    scope: Scope,
    source: string,
    relation: string,
    target: string,
    evidence: Citation,
  ) {
    this.scope = scope;
    this.source = source;
    this.relation = relation;
    this.target = target;
    this.evidence = evidence;
    Object.freeze(this);
  }
}

/** Options for one-hop graph lookup paging. */
export interface LookupOptions {
  /** Maximum items to return (1..32). Default: 8. */
  limit?: number;
  /** Zero-based offset into the adjacency list (0..16384). Default: 0. */
  offset?: number;
}

/** Single adjacent edge returned by `Graph.lookup`. */
export interface LookupItem {
  /** Source node key. */
  source: string;
  /** Edge relation label. */
  relation: string;
  /** Target node key. */
  target: string;
  /** Citation pair for the edge itself. */
  evidence: CitationPair;
  /** Sorted list of missing endpoint keys (empty when resolved). */
  missing: string[];
  /** Resolution status of the edge endpoints. */
  status: "resolved" | "unresolved";
  /** Peer node citation when resolved, otherwise null. */
  peer_evidence: CitationPair | null;
}

/** Result returned by `Graph.lookup`. */
export interface LookupResult {
  /** Scope tuple [issuer, tenant]. */
  scope: readonly [string, string];
  /** Projection revision identifier. */
  revision: string;
  /** Queried key. */
  key: string;
  /** Whether the queried key exists as a node in the graph. */
  status: "found" | "missing";
  /** Citation pair of the queried node when found, otherwise null. */
  evidence: CitationPair | null;
  /** Page of adjacent edges. */
  items: LookupItem[];
  /** Total adjacent edges for this key. */
  total: number;
  /** Next offset if more items remain, otherwise null. */
  next_offset: number | null;
}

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
  const adjMutable = new Map<string, EdgeRecord[]>();
  for (const row of links) {
    const endpoints = row.source === row.target ? [row.source] : [row.source, row.target];
    for (const ep of endpoints) {
      const list = adjMutable.get(ep);
      if (list) {
        list.push(row);
      } else {
        adjMutable.set(ep, [row]);
      }
    }
  }
  const adjacency = new Map<string, readonly EdgeRecord[]>();
  for (const [k, v] of adjMutable.entries()) {
    adjacency.set(k, Object.freeze([...v]));
  }
  return { records, links: Object.freeze(links), adjacency };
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
      binding.length === 4 &&
      binding.every((v, i) => v === expectedBinding[i]),
    "scope or snapshot changed",
  );
  const rawNodes = doc["nodes"];
  const rawEdges = doc["edges"];
  requireOk(Array.isArray(rawNodes) && rawNodes.length <= MAX_ROWS);
  requireOk(Array.isArray(rawEdges) && rawEdges.length <= MAX_ROWS);

  const nodes: NodeRecord[] = [];
  for (const r of rawNodes) {
    requireOk(Array.isArray(r) && r.length === 3);
    nodes.push(new NodeRecord(context.scope, r[0] as string, new Citation(r[1] as string, r[2] as string)));
  }
  const edges: EdgeRecord[] = [];
  for (const r of rawEdges) {
    requireOk(Array.isArray(r) && r.length === 6);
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

  /** One hop in either direction. Missing endpoints never become nodes. */
  private validateLookupArgs(key: string, limit: number, offset: number): void {
    requireOk(isValidPattern(KEY_RE, key) && Number.isInteger(limit) && limit >= 1 && limit <= MAX_PAGE);
    requireOk(Number.isInteger(offset) && offset >= 0 && offset <= MAX_ROWS);
  }

  lookup(context: Context, key: string, options: LookupOptions = {}): LookupResult {
    this.guard(context);
    const limit = options.limit ?? 8;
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
