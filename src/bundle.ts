/**
 * High-level workspace bundle builder and tamper-checking verifier.
 *
 * @packageDocumentation
 */

import { chunkDocument } from "./chunker.js";
import {
  Citation,
  Context,
  EdgeRecord,
  Graph,
  NodeRecord,
  Scope,
  canonicalJsonBytes,
  sha256Hex,
} from "./graphPort.js";
import type { Chunk, ChunkOptions, IngestedDocument, RagBundle } from "./types.js";

/** Options for building a self-contained `RagBundle`. */
export interface BuildBundleOptions {
  /** Scope issuer. */
  issuer: string;
  /** Scope tenant. */
  tenant: string;
  /** Snapshot revision identifier. */
  revision: string;
  /** Optional chunking parameters. */
  chunkOptions?: ChunkOptions;
}

/** Result of verifying a `RagBundle` via canonical replay and citation checks. */
export interface BundleCheckReport {
  /** True when replay, digest, scope, and citation checks all pass. */
  ok: boolean;
  /** Verified SHA-256 digest of the canonical graph export. */
  graphSha256: string;
  /** Number of graph nodes. */
  nodeCount: number;
  /** Number of unresolved edges. */
  unresolvedCount: number;
  /** Number of chunks verified. */
  chunkCount: number;
  /** Number of documents carrying review flags. */
  flaggedDocuments: number;
  /** Failure reasons if `ok` is false. */
  errors: readonly string[];
}

interface BundleAccumulator {
  allowedMap: Map<string, Citation>;
  nodes: NodeRecord[];
  edges: EdgeRecord[];
  chunks: Chunk[];
}

function ingestDocumentIntoBundle(
  doc: IngestedDocument,
  scope: Scope,
  options: BuildBundleOptions,
  acc: BundleAccumulator,
): void {
  if (doc.issuer !== options.issuer || doc.tenant !== options.tenant) {
    throw new Error(`document ${doc.docKey} scope mismatch`);
  }
  const nodeCit = new Citation(doc.digest, `${doc.docKey}#L1`);
  acc.allowedMap.set(nodeCit.keyString(), nodeCit);
  acc.nodes.push(new NodeRecord(scope, doc.docKey, nodeCit));

  for (const link of doc.links) {
    const edgeCit = new Citation(doc.digest, `${doc.docKey}#L${String(link.line)}`);
    acc.allowedMap.set(edgeCit.keyString(), edgeCit);
    acc.edges.push(new EdgeRecord(scope, doc.docKey, link.relation, link.target, edgeCit));
  }

  for (const ch of chunkDocument(doc, options.chunkOptions)) {
    const chCit = new Citation(ch.citation[0], ch.citation[1]);
    acc.allowedMap.set(chCit.keyString(), chCit);
    acc.chunks.push(ch);
  }
}

function summarizeBundleDocument(d: IngestedDocument): RagBundle["documents"][number] {
  const base: RagBundle["documents"][number] = {
    docKey: d.docKey,
    title: d.title,
    format: d.format,
    digest: d.digest,
  };
  if (d.review !== undefined) {
    base.review = d.review;
  }
  return base;
}

/** Build a deterministic, cited `RagBundle` from ingested documents. */
export function buildBundle(
  documents: readonly IngestedDocument[],
  options: BuildBundleOptions,
): RagBundle {
  const scope = new Scope(options.issuer, options.tenant);
  const acc: BundleAccumulator = {
    allowedMap: new Map<string, Citation>(),
    nodes: [],
    edges: [],
    chunks: [],
  };

  for (const doc of documents) {
    ingestDocumentIntoBundle(doc, scope, options, acc);
  }

  const allowedList = [...acc.allowedMap.values()].sort((a, b) => Citation.compare(a, b));
  const context = new Context(scope, options.revision, allowedList);
  const graph = Graph.build(context, acc.nodes, acc.edges);
  const exportBytes = graph.export(context);
  const graphSha256 = sha256Hex(exportBytes);

  return {
    schema: 1,
    scope: [options.issuer, options.tenant],
    revision: options.revision,
    graphExportBase64: Buffer.from(exportBytes).toString("base64"),
    graphSha256,
    allowed: allowedList.map((c) => c.pair()),
    documents: documents.map(summarizeBundleDocument),
    chunks: acc.chunks,
  };
}

/** Reconstruct a verified `Context` and `Graph` from a serialized `RagBundle`. */
export function replayBundleGraph(bundle: RagBundle): { context: Context; graph: Graph } {
  const scope = new Scope(bundle.scope[0], bundle.scope[1]);
  const allowed = bundle.allowed.map(([d, a]) => new Citation(d, a));
  const context = new Context(scope, bundle.revision, allowed);
  const bytes = new Uint8Array(Buffer.from(bundle.graphExportBase64, "base64"));
  const graph = Graph.replay(context, bytes, bundle.graphSha256);
  return { context, graph };
}

interface ChunkVerifyContext {
  scope: readonly [string, string];
  docDigests: ReadonlyMap<string, string>;
  context: Context;
  errors: string[];
}

function expectedChunkId(ch: Chunk): string {
  return sha256Hex(
    canonicalJsonBytes({
      docKey: ch.docKey,
      startLine: ch.startLine,
      endLine: ch.endLine,
      text: ch.text,
    }),
  );
}

function verifySingleChunk(ch: Chunk, ctx: ChunkVerifyContext): void {
  if (ch.issuer !== ctx.scope[0] || ch.tenant !== ctx.scope[1]) {
    ctx.errors.push(`chunk ${ch.chunkId} scope mismatch`);
  }
  if (ctx.docDigests.get(ch.docKey) !== ch.citation[0]) {
    ctx.errors.push(`chunk ${ch.chunkId} digest mismatch`);
  }
  if (ch.chunkId !== expectedChunkId(ch)) {
    ctx.errors.push(`chunk ${ch.chunkId} content mismatch`);
  }
  const cit = new Citation(ch.citation[0], ch.citation[1]);
  if (!ctx.context.isAllowed(cit)) {
    ctx.errors.push(`chunk ${ch.chunkId} citation not in allowed grant`);
  }
}

/** Verify a `RagBundle` end-to-end: canonical replay, digest, scope, and chunk citations. */
export function verifyBundle(bundle: RagBundle): BundleCheckReport {
  const errors: string[] = [];
  let nodeCount = 0;
  let unresolvedCount = 0;

  try {
    const { context, graph } = replayBundleGraph(bundle);
    nodeCount = graph.nodeKeys(context).length;
    unresolvedCount = graph.unresolvedEdges(context).length;
    const docDigests = new Map(bundle.documents.map((d) => [d.docKey, d.digest]));
    for (const ch of bundle.chunks) {
      verifySingleChunk(ch, { scope: bundle.scope, docDigests, context, errors });
    }
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }

  const flaggedDocuments = bundle.documents.filter(
    (d) => d.review !== undefined && d.review.flags.length > 0,
  ).length;

  return {
    ok: errors.length === 0,
    graphSha256: bundle.graphSha256,
    nodeCount,
    unresolvedCount,
    chunkCount: bundle.chunks.length,
    flaggedDocuments,
    errors,
  };
}
