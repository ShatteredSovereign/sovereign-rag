/**
 * Canonical JSON serialization, SHA-256 hashing, and immutable graph record types.
 *
 * Byte-for-byte parity with `python/graph_port.py`.
 *
 * @packageDocumentation
 */

import { createHash } from "node:crypto";

/** Validated record key pattern: `<namespace>:<id>`. */
export const KEY_RE = /^[a-z][a-z0-9_-]{0,30}:[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;
/** Validated scope/revision/relation name pattern. */
export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
/** Validated lowercase 64-hex SHA-256 pattern. */
export const SHA_RE = /^[0-9a-f]{64}$/;
const LINE_RE = /^[1-9][0-9]{0,8}$/;

/** Maximum snapshot byte size (20 MiB). */
export const MAX_BYTES = 20 * 1024 * 1024;
/** Maximum node or edge inventory size. */
export const MAX_ROWS = 16384;
/** Maximum page size for lookup queries. */
export const MAX_PAGE = 32;
/** Maximum allowed citation anchor string length. */
export const MAX_ANCHOR_LENGTH = 123;
const ASCII_THRESHOLD = 0x80;
const HEX_RADIX = 16;
const UNICODE_ESCAPE_WIDTH = 4;
const ANCHOR_MARKER_LENGTH = 2;
const MAX_GRANT_MULTIPLIER = 2;

/** Assert an invariant or throw an Error. */
export function requireOk(condition: boolean, message = "invalid graph data"): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

/** Validate that a value is a string matching a regex pattern. */
export function isValidPattern(re: RegExp, value: unknown): value is string {
  return typeof value === "string" && re.test(value);
}

/**
 * Compare two strings by Unicode code-point order, matching Python's default
 * lexicographical `str` ordering.
 */
export function codePointCompare(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function encodeAsciiString(value: string): string {
  const escaped = JSON.stringify(value);
  let out = "";
  for (let i = 0; i < escaped.length; i += 1) {
    const code = escaped.charCodeAt(i);
    if (code >= ASCII_THRESHOLD) {
      out += "\\u" + code.toString(HEX_RADIX).padStart(UNICODE_ESCAPE_WIDTH, "0");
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
    requireOk(
      isValidPattern(SHA_RE, digest) &&
        typeof anchor === "string" &&
        anchor.length <= MAX_ANCHOR_LENGTH,
    );
    const idx = anchor.indexOf("#L");
    requireOk(idx > 0);
    const record = anchor.slice(0, idx);
    const line = anchor.slice(idx + ANCHOR_MARKER_LENGTH);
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
      requireOk(dedup.size <= MAX_GRANT_MULTIPLIER * MAX_ROWS);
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
    ...targetAndEvidence: [target: string, evidence: Citation]
  ) {
    const [target, evidence] = targetAndEvidence;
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
