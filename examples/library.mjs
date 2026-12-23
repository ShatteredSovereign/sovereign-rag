// Library example: ingest, chunk, bundle and search from code, without the CLI.
// Run: npm run build && node examples/library.mjs
import { buildBundle, chunkDocument, ingestMarkdown, replayBundleGraph, searchChunks } from "../dist/index.js";

const encoder = new TextEncoder();
const policy = ingestMarkdown({
  docKey: "doc:policy",
  issuer: "example-co",
  tenant: "fy2026",
  title: "Records Policy",
  content: encoder.encode("# Records Policy\n\nThe audit reserve is reviewed every quarter.\n"),
});

const chunks = chunkDocument(policy);
console.log("chunks:", chunks.length, "first chunk lines", chunks[0]?.startLine + "-" + chunks[0]?.endLine);

const bundle = buildBundle([policy], { issuer: "example-co", tenant: "fy2026", revision: "r1" });
console.log("bundle graph sha256:", bundle.graphSha256);

const { context, graph } = replayBundleGraph(bundle);
console.log("nodes:", graph.nodeKeys(context).length);

const result = searchChunks(bundle.chunks, "audit reserve", { issuer: "example-co", tenant: "fy2026", limit: 3 });
for (const hit of result.hits) console.log("hit:", hit.chunkId, "score", hit.score.toFixed(4));
