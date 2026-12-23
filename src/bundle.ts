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

/** Build a deterministic, cited `RagBundle` from ingested documents. */
export function buildBundle(
  documents: readonly IngestedDocument[],
  options: BuildBundleOptions,
): RagBundle {
  const scope = new Scope(options.issuer, options.tenant);
  const allowedMap = new Map<string, Citation>();
  const nodes: NodeRecord[] = [];
  const edges: EdgeRecord[] = [];
  const chunks: Chunk[] = [];

  for (const doc of documents) {
    if (doc.issuer !== options.issuer || doc.tenant !== options.tenant) {
      throw new Error(`document ${doc.docKey} scope mismatch`);
    }
    const nodeCit = new Citation(doc.digest, `${doc.docKey}#L1`);
    allowedMap.set(nodeCit.keyString(), nodeCit);
    nodes.push(new NodeRecord(scope, doc.docKey, nodeCit));

    for (const link of doc.links) {
      const edgeCit = new Citation(doc.digest, `${doc.docKey}#L${String(link.line)}`);
      allowedMap.set(edgeCit.keyString(), edgeCit);
      edges.push(new EdgeRecord(scope, doc.docKey, link.relation, link.target, edgeCit));
    }

    const docChunks = chunkDocument(doc, options.chunkOptions);
    for (const ch of docChunks) {
      const chCit = new Citation(ch.citation[0], ch.citation[1]);
      allowedMap.set(chCit.keyString(), chCit);
      chunks.push(ch);
    }
  }

  const allowedList = [...allowedMap.values()].sort((a, b) => Citation.compare(a, b));
  const context = new Context(scope, options.revision, allowedList);
  const graph = Graph.build(context, nodes, edges);
  const exportBytes = graph.export(context);
  const graphSha256 = sha256Hex(exportBytes);

  return {
    schema: 1,
    scope: [options.issuer, options.tenant],
    revision: options.revision,
    graphExportBase64: Buffer.from(exportBytes).toString("base64"),
    graphSha256,
    allowed: allowedList.map((c) => c.pair()),
    documents: documents.map((d) => {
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
    }),
    chunks,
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
      if (ch.issuer !== bundle.scope[0] || ch.tenant !== bundle.scope[1]) {
        errors.push(`chunk ${ch.chunkId} scope mismatch`);
      }
      const expectedDigest = docDigests.get(ch.docKey);
      if (expectedDigest !== ch.citation[0]) {
        errors.push(`chunk ${ch.chunkId} digest mismatch`);
      }
      const cit = new Citation(ch.citation[0], ch.citation[1]);
      if (!context.isAllowed(cit)) {
        errors.push(`chunk ${ch.chunkId} citation not in allowed grant`);
      }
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
