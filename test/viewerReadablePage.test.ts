import { afterEach, describe, expect, it, vi } from "vitest";
import { buildBundle, replayBundleGraph } from "../src/bundle.js";
import { ingestMarkdown } from "../src/extractors/index.js";
import type { RagBundle } from "../src/types.js";
import { Graph, type LookupItem } from "../src/graphPort.js";
import { renderIndexHtml } from "../src/viewerPage.js";

function fixture(): { bundle: RagBundle } & ReturnType<typeof replayBundleGraph> {
  const document = ingestMarkdown({
    docKey: "doc:annual",
    issuer: "local",
    tenant: "default",
    title: "Annual <Return>",
    content: "# Annual\n\nAnnual return notes\n",
  });
  const bundle = buildBundle([document], { issuer: "local", tenant: "default", revision: "r1" });
  return { bundle, ...replayBundleGraph(bundle) };
}

function link(source: string, target: string, missing: string[]): LookupItem {
  return {
    source,
    relation: "references",
    target,
    evidence: ["a".repeat(64), "doc:annual#L1"],
    missing,
    status: "unresolved",
    peer_evidence: null,
  };
}

describe("readable document library", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows document titles and friendly fallback names for documents and missing links", () => {
    const { bundle, graph, context } = fixture();
    vi.spyOn(Graph.prototype, "nodeKeys").mockReturnValue(["doc:annual", "doc:payroll_summary", "doc:___"]);
    vi.spyOn(Graph.prototype, "unresolvedEdges").mockReturnValue([
      link("doc:annual", "doc:bank_statement-2025", ["doc:bank_statement-2025"]),
      link("doc:annual", "<missing>", []),
    ]);
    const html = renderIndexHtml(bundle, graph, context);
    expect(html).toContain("<span>Annual &lt;Return&gt;</span>");
    expect(html).not.toContain("Annual <Return>");
    expect(html).toContain("<span>Payroll summary</span>");
    expect(html).toContain("<span>Untitled document</span>");
    expect(html).toContain("Annual &lt;Return&gt; refers to a missing document: Bank statement 2025");
    expect(html).toContain("refers to a missing document: &lt;missing&gt;");
    expect(html).toContain("Documents on this computer");
    expect(html).toContain("No documents need review.");
  });

  it("shows the selected library and an empty state when no documents or links are missing", () => {
    const { bundle, graph, context } = fixture();
    const html = renderIndexHtml({ ...bundle, scope: ["acme", "Client library"] }, graph, context);
    expect(html).toContain("<dd>Client library</dd>");
    expect(html).toContain("No missing links between documents.");
  });
});
