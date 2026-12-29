/**
 * HTML rendering for the read-only local viewer, styled with the public
 * Sovereign brand (Crown emblem, obsidian/deep-purple/gold/green tokens).
 *
 * Every untrusted value (node keys, edge endpoints, review flags, scope,
 * revision, digest) passes through {@link escapeHtml} before it reaches markup.
 *
 * @packageDocumentation
 */
import { displayDocumentTitle } from "./viewerWelcome.js";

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

function documentTitles(bundle: RagBundle): { documentTitle: (key: string) => string; title: (key: string) => string } {
  const titles = new Map(bundle.documents.map((d) => [d.docKey, displayDocumentTitle(d.title)]));
  const documentTitle = (key: string): string => {
    const known = titles.get(key);
    if (known !== undefined) return known;
    const name = key.replace(/^[a-z][a-z0-9_-]*:/, "").replace(/[_-]+/g, " ").trim();
    return name ? name.charAt(0).toUpperCase() + name.slice(1) : "Untitled document";
  };
  const title = (key: string): string => escapeHtml(documentTitle(key));
  return { documentTitle, title };
}

function renderListSections(bundle: RagBundle, graph: Graph, context: Context): ListSections {
  const nodes = graph.nodeKeys(context);
  const unresolved = graph.unresolvedEdges(context);
  const flaggedDocs = bundle.documents.filter((d) => d.review && d.review.flags.length > 0);
  const { documentTitle, title } = documentTitles(bundle);
  const nodeRows = nodes
    .map(
      (k) =>
     '<li><span>' + title(k) + '</span> <button type="button" data-key="' + escapeHtml(k) + '" data-title="' + title(k) + '" class="sov-btn lookup-btn">View document</button></li>',
    )
    .join("");
  const unresolvedRows =
    unresolved.length === 0
      ? '<p class="sov-empty">No missing links between documents.</p>'
      : `<ul>${unresolved
          .map(
            (u) =>
               '<li>' + title(u.source) + ' refers to a missing document: ' + escapeHtml((u.missing.length ? u.missing : [u.target]).map(documentTitle).join(', ')) + '</li>',
          )
          .join("")}</ul>`;
  const flagRows =
    flaggedDocs.length === 0
      ? '<p class="sov-empty">No documents need review.</p>'
      : `<ul>${flaggedDocs
          .map((d) => {
            const flags = (d.review?.flags ?? [])
              .map((f) => escapeHtml(f.severity.charAt(0).toUpperCase() + f.severity.slice(1).replace(/_/g, ' ')) + ': ' + escapeHtml(f.message))
              .join("; ");
              return '<li><strong>' + title(d.docKey) + '</strong> <span class="sov-badge sov-badge-warn">Needs review</span>: ' + flags + '</li>';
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
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>Sovereign Documents</title>
<style>
${SOVEREIGN_VIEWER_CSS}
</style>
</head>
<body>
<header class="sov-topbar">
<span class="sov-wordmark">${SOVEREIGN_CROWN_SVG}<span><strong>Sovereign Documents</strong><small>Search and review your documents on this computer</small></span></span>
<button type="button" id="theme-toggle" class="sov-btn" aria-pressed="false">Dark theme</button>
</header>
<main class="sov-main">
<section class="sov-card" aria-label="Document library">
<dl class="sov-meta">
<div><dt>Library</dt><dd>${escapeHtml(bundle.scope[0] === "local" && bundle.scope[1] === "default" ? "Documents on this computer" : bundle.scope[1])}</dd></div>
<div><dt>Documents</dt><dd>${String(bundle.documents.length)}</dd></div>
</dl>
</section>
<section class="sov-card">
<h2>Search</h2>
<form id="search-form" class="sov-search"><input id="q" class="sov-input" type="search" placeholder="Enter keywords..." aria-label="Search keywords"><button type="submit" class="sov-btn sov-btn-primary">Search</button></form>
<div id="out" class="sov-results" aria-live="polite">Choose a document or search for keywords.</div>
</section>
<section class="sov-card">
<h2>Documents ${countBadge(s.nodes.length, "")}</h2>
<ul>${s.nodeRows}</ul>
</section>
<section class="sov-card">
<h2>Missing links ${countBadge(s.unresolvedCount, "sov-badge-warn")}</h2>
${s.unresolvedRows}
</section>
<section class="sov-card">
<h2>Documents needing review ${countBadge(s.flaggedCount, "sov-badge-danger")}</h2>
${s.flagRows}
</section>
</main>
<footer class="sov-footer">Your documents stay on this computer.</footer>
<script src="/app.js" defer></script>
</body>
</html>`;
}
