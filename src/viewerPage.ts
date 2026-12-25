/**
 * HTML rendering for the read-only local viewer, styled with the public
 * Sovereign brand (Crown emblem, obsidian/deep-purple/gold/green tokens).
 *
 * Every untrusted value (node keys, edge endpoints, review flags, scope,
 * revision, digest) passes through {@link escapeHtml} before it reaches markup.
 *
 * @packageDocumentation
 */

import type { RagBundle } from "./types.js";
import type { Context, Graph } from "./graphPort.js";
import { SOVEREIGN_CROWN_SVG, SOVEREIGN_VIEWER_CSS } from "./viewerBrand.js";

/** Escape HTML special characters so untrusted text cannot inject markup or scripts. */
export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

interface ListSections {
  nodes: string[];
  nodeRows: string;
  unresolvedCount: number;
  unresolvedRows: string;
  flaggedCount: number;
  flagRows: string;
}

function renderListSections(bundle: RagBundle, graph: Graph, context: Context): ListSections {
  const nodes = graph.nodeKeys(context);
  const unresolved = graph.unresolvedEdges(context);
  const flaggedDocs = bundle.documents.filter((d) => d.review && d.review.flags.length > 0);
  const nodeRows = nodes
    .map(
      (k) =>
        `<li><code>${escapeHtml(k)}</code> <button type="button" data-key="${escapeHtml(k)}" class="sov-btn lookup-btn">Inspect</button></li>`,
    )
    .join("");
  const unresolvedRows =
    unresolved.length === 0
      ? '<p class="sov-empty">No unresolved links.</p>'
      : `<ul>${unresolved
          .map(
            (u) =>
              `<li><code>${escapeHtml(u.source)}</code> --[${escapeHtml(u.relation)}]--> <code>${escapeHtml(u.target)}</code> (missing: ${escapeHtml(u.missing.join(", "))})</li>`,
          )
          .join("")}</ul>`;
  const flagRows =
    flaggedDocs.length === 0
      ? '<p class="sov-empty">No review flags.</p>'
      : `<ul>${flaggedDocs
          .map((d) => {
            const flags = (d.review?.flags ?? [])
              .map((f) => `[${escapeHtml(f.severity)}] ${escapeHtml(f.code)}: ${escapeHtml(f.message)}`)
              .join("; ");
            return `<li><strong>${escapeHtml(d.docKey)}</strong> <span class="sov-badge sov-badge-warn">${escapeHtml(d.review?.tier ?? "clean")}</span>: ${flags}</li>`;
          })
          .join("")}</ul>`;
  return {
    nodes,
    nodeRows,
    unresolvedCount: unresolved.length,
    unresolvedRows,
    flaggedCount: flaggedDocs.length,
    flagRows,
  };
}

function countBadge(count: number, tone: string): string {
  const cls = count > 0 && tone !== "" ? `sov-badge ${tone}` : "sov-badge";
  return `<span class="${cls}">${String(count)}</span>`;
}

/** Render the complete viewer index page for a replayed bundle graph. */
export function renderIndexHtml(bundle: RagBundle, graph: Graph, context: Context): string {
  const s = renderListSections(bundle, graph, context);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>sovereign-rag - Local Read-Only Viewer</title>
<style>
${SOVEREIGN_VIEWER_CSS}
</style>
</head>
<body>
<header class="sov-topbar">
<span class="sov-wordmark">${SOVEREIGN_CROWN_SVG}<span><strong>Sovereign RAG</strong><small>sovereign-rag &middot; Read-Only Local Viewer</small></span></span>
<button type="button" id="theme-toggle" class="sov-btn" aria-pressed="false">Dark theme</button>
</header>
<main class="sov-main">
<section class="sov-card" aria-label="Bundle">
<dl class="sov-meta">
<div><dt>Scope</dt><dd><code>${escapeHtml(bundle.scope[0])}/${escapeHtml(bundle.scope[1])}</code></dd></div>
<div><dt>Revision</dt><dd><code>${escapeHtml(bundle.revision)}</code></dd></div>
<div><dt>Graph SHA-256</dt><dd><code>${escapeHtml(bundle.graphSha256)}</code></dd></div>
</dl>
</section>
<section class="sov-card">
<h2>Search</h2>
<form id="search-form" class="sov-search"><input id="q" class="sov-input" type="search" placeholder="Enter keywords..." aria-label="Search keywords"><button type="submit" class="sov-btn sov-btn-primary">Search</button></form>
<pre id="out">Select a node or run a search.</pre>
</section>
<section class="sov-card">
<h2>Nodes ${countBadge(s.nodes.length, "")}</h2>
<ul>${s.nodeRows}</ul>
</section>
<section class="sov-card">
<h2>Unresolved Links ${countBadge(s.unresolvedCount, "sov-badge-warn")}</h2>
${s.unresolvedRows}
</section>
<section class="sov-card">
<h2>Review Flags ${countBadge(s.flaggedCount, "sov-badge-danger")}</h2>
${s.flagRows}
</section>
</main>
<footer class="sov-footer">Local-first. Open-source. Zero lock-in.</footer>
<script src="/app.js" defer></script>
</body>
</html>`;
}
