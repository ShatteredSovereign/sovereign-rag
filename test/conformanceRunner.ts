/**
 * Shared conformance runner used by test/conformance.test.ts and scripts/gen-conformance.mjs.
 * Kept in test/ so it is type-checked and linted but never shipped in dist/.
 * Each case input declares an "operation"; the runner returns a plain JSON result.
 */
import {
  Citation, Context, EdgeRecord, Graph, NodeRecord, Scope,
  buildBundle, chunkDocument, ingestMarkdown, ingestOoxml, ingestPdf, searchChunks, sha256Hex,
} from "../src/index.js";

type Pair = [string, string];
interface GraphSpec {
  issuer: string;
  tenant: string;
  revision: string;
  allowed: Pair[];
  nodes: [string, string, string][];
  edges: [string, string, string, string, string][];
  nodeScopeTenant?: string;
  key?: string;
  limit?: number;
  offset?: number;
  tamper?: { kind: string; find?: string; replace?: string; tenant?: string };
}
interface DocSpec {
  format: string;
  docKey: string;
  issuer: string;
  tenant: string;
  title: string;
  content?: string;
  extraction?: never;
}
type AnyRecord = Record<string, unknown>;

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function makeContext(spec: GraphSpec, issuer = spec.issuer, tenant = spec.tenant, revision = spec.revision): Context {
  return new Context(new Scope(issuer, tenant), revision, spec.allowed.map(([d, a]) => new Citation(d, a)));
}

function graphOf(spec: GraphSpec, ctx: Context): Graph {
  const scope = ctx.scope;
  return Graph.build(
    ctx,
    spec.nodes.map(([k, d, a]) => new NodeRecord(spec.nodeScopeTenant === undefined ? scope : new Scope(spec.issuer, spec.nodeScopeTenant), k, new Citation(d, a))),
    spec.edges.map(([s, r, t, d, a]) => new EdgeRecord(scope, s, r, t, new Citation(d, a))),
  );
}

function runGraphExport(input: GraphSpec): AnyRecord {
  try {
    const ctx = makeContext(input);
    const bytes = graphOf(input, ctx).export(ctx);
    return { ok: true, canonical: Buffer.from(bytes).toString("ascii"), sha256: sha256Hex(bytes) };
  } catch (err) {
    return { ok: false, error: errMsg(err) };
  }
}

function runGraphLookup(input: GraphSpec): AnyRecord {
  try {
    const ctx = makeContext(input);
    const g = graphOf(input, ctx);
    return { ok: true, result: g.lookup(ctx, input.key ?? "", { limit: input.limit ?? 8, offset: input.offset ?? 0 }) };
  } catch (err) {
    return { ok: false, error: errMsg(err) };
  }
}

function hideMissingLists(data: Buffer): { data: Buffer<ArrayBuffer>; pin: string } {
  const doc = JSON.parse(data.toString("ascii")) as { edges: unknown[][] };
  for (const e of doc.edges) e[5] = [];
  const out = Buffer.from(JSON.stringify(doc));
  return { data: out, pin: sha256Hex(out) };
}

function runGraphReplay(input: GraphSpec): AnyRecord {
  try {
    const ctx = makeContext(input);
    const original = Buffer.from(graphOf(input, ctx).export(ctx));
    let data = Buffer.from(original);
    let pin = sha256Hex(original);
    let useCtx = ctx;
    const t = input.tamper ?? { kind: "none" };
    if (t.kind === "flip_byte") {
      const i = data.indexOf(t.find ?? "");
      if (i < 0) throw new Error("tamper target not found");
      data[i] = (t.replace ?? "").charCodeAt(0);
    } else if (t.kind === "pretty") {
      data = Buffer.from(JSON.stringify(JSON.parse(data.toString("ascii")), null, 2));
      pin = sha256Hex(data);
    } else if (t.kind === "wrong_pin") {
      pin = "0".repeat(64);
    } else if (t.kind === "drop_missing_list") {
      const hidden = hideMissingLists(data);
      data = hidden.data;
      pin = hidden.pin;
    } else if (t.kind === "other_tenant") {
      useCtx = makeContext(input, input.issuer, t.tenant ?? "");
    }
    const replayed = Graph.replay(useCtx, new Uint8Array(data), pin);
    const out = replayed.export(useCtx);
    return { ok: true, sha256: sha256Hex(out), identicalToOriginal: Buffer.from(out).equals(original) };
  } catch (err) {
    return { ok: false, error: errMsg(err) };
  }
}

function ingestDoc(d: DocSpec): ReturnType<typeof ingestMarkdown> {
  const base = { docKey: d.docKey, issuer: d.issuer, tenant: d.tenant, title: d.title };
  if (d.format === "markdown" || d.format === "text") {
    return ingestMarkdown({ ...base, content: d.content ?? "", plainText: d.format === "text" });
  }
  if (d.format === "ooxml") return ingestOoxml({ ...base, extraction: d.extraction as never });
  if (d.format === "pdf") return ingestPdf({ ...base, extraction: d.extraction as never });
  throw new Error("unknown format " + d.format);
}

function runIngest(input: { document: DocSpec }): AnyRecord {
  try {
    const doc = ingestDoc(input.document);
    const out: AnyRecord = {
      ok: true, docKey: doc.docKey, format: doc.format, digest: doc.digest, text: doc.text,
      sections: doc.sections, links: doc.links,
    };
    if (doc.review !== undefined) out.review = doc.review;
    return out;
  } catch (err) {
    return { ok: false, error: errMsg(err) };
  }
}

function runChunk(input: { document: DocSpec; options?: { maxChars?: number; overlapLines?: number } }): AnyRecord {
  try {
    const chunks = chunkDocument(ingestDoc(input.document), input.options ?? {});
    return {
      ok: true,
      chunks: chunks.map((c) => {
        const o: AnyRecord = { chunkId: c.chunkId, startLine: c.startLine, endLine: c.endLine, text: c.text, citation: c.citation };
        if (c.section !== undefined) o.section = c.section;
        if (c.page !== undefined) o.page = c.page;
        if (c.review !== undefined) o.reviewTier = c.review.tier;
        return o;
      }),
    };
  } catch (err) {
    return { ok: false, error: errMsg(err) };
  }
}

function runSearch(input: { documents: DocSpec[]; chunkOptions?: { maxChars?: number; overlapLines?: number }; query: string; options: { issuer: string; tenant: string; limit?: number } }): AnyRecord {
  try {
    const chunks = [];
    for (const d of input.documents) chunks.push(...chunkDocument(ingestDoc(d), input.chunkOptions ?? {}));
    const result = searchChunks(chunks, input.query, input.options);
    return {
      ok: true,
      tokens: result.tokens,
      scope: result.scope,
      scopedChunks: result.scopedChunks,
      hits: result.hits.map((h) => {
        const o: AnyRecord = { chunkId: h.chunkId, docKey: h.docKey, citation: h.citation, score: h.score, queryTrace: h.queryTrace };
        if (h.page !== undefined) o.page = h.page;
        if (h.reviewTier !== undefined) o.reviewTier = h.reviewTier;
        return o;
      }),
    };
  } catch (err) {
    return { ok: false, error: errMsg(err) };
  }
}

function runBundle(input: { documents: DocSpec[]; issuer: string; tenant: string; revision: string }): AnyRecord {
  try {
    const b = buildBundle(input.documents.map(ingestDoc), { issuer: input.issuer, tenant: input.tenant, revision: input.revision });
    return {
      ok: true,
      graphSha256: b.graphSha256,
      canonical: Buffer.from(b.graphExportBase64, "base64").toString("ascii"),
      documents: b.documents.map((d) => d.docKey),
      chunkCount: b.chunks.length,
    };
  } catch (err) {
    return { ok: false, error: errMsg(err) };
  }
}

export const OPERATIONS = {
  graph_export: runGraphExport,
  graph_lookup: runGraphLookup,
  graph_replay: runGraphReplay,
  ingest: runIngest,
  chunk: runChunk,
  search: runSearch,
  bundle: runBundle,
};

export function runCase(input: AnyRecord): unknown {
  const fn = (OPERATIONS as Record<string, (i: never) => unknown>)[String(input.operation)];
  if (!fn) throw new Error("unknown operation " + String(input.operation));
  return fn(input as never);
}
