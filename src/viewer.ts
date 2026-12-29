/**
 * Read-only local web viewer for `sovereign-rag` bundles.
 *
 * Security invariants:
 * - Binds strictly to `127.0.0.1` (refuses `0.0.0.0`, `::`, or any non-loopback host).
 * - Validates incoming `Host` header against `127.0.0.1:<port>` / `localhost:<port>` to block DNS rebinding.
 * - Zero external CDNs, fonts, scripts, or network calls.
 * - Read-only: rejects non-GET/HEAD requests with HTTP 405.
 * - Strict Content-Security-Policy (`script-src 'self'`, no inline scripts) and HTML escaping on all rendered output.
 *
 * @packageDocumentation
 */
import { CPA_PRESENTATION_JS } from "./cpa-presentation.js";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { replayBundleGraph } from "./bundle.js";
import { SOVEREIGN_THEME_TOGGLE_JS } from "./viewerBrand.js";
import { renderIndexHtml } from "./viewerPage.js";
import { viewerDisplayBundle, welcomePreview } from "./viewerWelcome.js";
import type { Context, Graph } from "./graphPort.js";
import { searchChunks } from "./retriever.js";
import type { RagBundle } from "./types.js";

const MAX_QUERY_CHARS = 2000;
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_METHOD_NOT_ALLOWED = 405;
const DEFAULT_VIEWER_PORT = 4173;

const CSP_HEADER = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "script-src 'self'",
  "img-src 'none'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

const APP_JS = [
"(() => {\n  const out = document.getElementById(\"out\");\n  const form = document.getElementById(\"search-form\");\n  let requestNumber = 0;\n  const titles = new Map(Array.from(document.querySelectorAll(\".lookup-btn\")).map(b => [b.dataset.key, b.dataset.title]));\n  function name(key) {\n    if (titles.has(key)) return titles.get(key);\n    const text = String(key || \"\").replace(/^[a-z][a-z0-9_-]*:/, \"\").replace(/[_-]+/g, \" \");\n    return text ? text.charAt(0).toUpperCase() + text.slice(1) : \"Untitled document\";\n  }\n  function add(parent, tag, text) {\n    const el = document.createElement(tag);\n    el.textContent = String(text == null ? \"\" : text);\n    parent.appendChild(el);\n    return el;\n  }\n  function plain(text) { return String(text || \"\").replace(/^\\s*#{1,6}\\s+/gm, \"\"); }\n  async function show(path, render) {\n    if (!out) return;\n    const current = ++requestNumber;\n    out.textContent = \"Loading…\";\n    try {\n      const response = await fetch(path);\n      if (!response.ok) throw new Error(\"Request failed\");\n      const data = await response.json();\n      if (current !== requestNumber) return;\n      out.replaceChildren();\n      render(data);\n    } catch (_) {\n      if (current === requestNumber) out.textContent = \"The documents could not be loaded. Try your search again or choose another document.\";\n    }\n  }\n  if (form) form.addEventListener(\"submit\", (e) => {\n    e.preventDefault();\n    const q = document.getElementById(\"q\")?.value ?? \"\";\n    show(\"/api/search?q=\" + encodeURIComponent(q), data => {\n      const hits = Array.isArray(data.hits) ? data.hits : [];\n      if (!hits.length) { add(out, \"p\", \"No matching documents found. Try different keywords.\"); return; }\n      for (const hit of hits) {\n        const article = add(out, \"article\", \"\");\n        add(article, \"h3\", name(hit.docKey));\n        if (hit.section && hit.section !== name(hit.docKey)) add(article, \"p\", hit.section);\n        add(article, \"p\", plain(hit.text)).className = \"sov-excerpt\";\n      }\n    });\n  });\n  for (const b of document.querySelectorAll(\".lookup-btn\")) {\n    b.addEventListener(\"click\", () => {\n      show(\"/api/lookup?key=\" + encodeURIComponent(b.dataset.key || \"\") + \"&view=document\", data => {\n        add(out, \"h3\", name(data.key));\n        if (data.status !== \"found\") { add(out, \"p\", \"This document is no longer available.\"); return; }\n        if (data.document) {\n          add(out, \"p\", plain(data.document.text)).className = \"sov-excerpt\";\n          if (data.document.truncated) add(out, \"p\", \"Only the beginning of this document is shown. Use Search to find other passages.\");\n        }\n        const items = Array.isArray(data.items) ? data.items : [];\n        if (items.length) {\n          add(out, \"h3\", \"Related documents\");\n          const list = add(out, \"ul\", \"\");\n          for (const item of items) add(list, \"li\", name(item.source === data.key ? item.target : item.source));\n        } else if (!data.document) add(out, \"p\", \"No related documents were found.\");\n      });\n    });\n  }\n})();",
  SOVEREIGN_THEME_TOGGLE_JS,
].join("\n");

/** Options for starting the read-only local web viewer. */
export interface ViewerOptions {
  /** Host to bind. Must be `127.0.0.1` (default). Any non-loopback host is rejected. */
  host?: string;
  /** Port to listen on. Pass `0` for an ephemeral port. Default: 4173. */
  port?: number;
}

/** Running local viewer handle. */
export interface ViewerHandle {
  /** Underlying Node HTTP server. */
  server: Server;
  /** Bound URL (always `http://127.0.0.1:<port>`). */
  url: string;
  /** Bound numeric port. */
  port: number;
  /** Gracefully shut down the viewer server. */
  close: () => Promise<void>;
}

export { escapeHtml } from "./viewerPage.js";

function setSecurityHeaders(res: ServerResponse, contentType: string): void {
  res.setHeader("Content-Type", contentType);
  res.setHeader("Content-Security-Policy", CSP_HEADER);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  setSecurityHeaders(res, "application/json; charset=utf-8");
  res.statusCode = status;
  res.end(JSON.stringify(payload));
}

function isAllowedHostHeader(hostHeader: string | undefined, boundPort: number): boolean {
  if (!hostHeader) return false;
  const normalized = hostHeader.trim().toLowerCase();
  const portStr = String(boundPort);
  return (
    normalized === `127.0.0.1:${portStr}` ||
    normalized === `localhost:${portStr}` ||
    normalized === "127.0.0.1" ||
    normalized === "localhost"
  );
}

interface ViewerRequestContext {
  getBoundPort: () => number;
  indexHtml: string;
  bundle: RagBundle;
  graph: Graph;
  context: Context;
}

type ApiRouteHandler = (url: URL, res: ServerResponse, ctx: ViewerRequestContext) => void;

function handleSummaryRoute(_url: URL, res: ServerResponse, ctx: ViewerRequestContext): void {
  sendJson(res, HTTP_OK, {
    scope: ctx.bundle.scope,
    revision: ctx.bundle.revision,
    graphSha256: ctx.bundle.graphSha256,
    nodes: ctx.graph.nodeKeys(ctx.context).length,
    chunks: ctx.bundle.chunks.length,
    unresolved: ctx.graph.unresolvedEdges(ctx.context).length,
  });
}

function handleNodesRoute(_url: URL, res: ServerResponse, ctx: ViewerRequestContext): void {
  sendJson(res, HTTP_OK, { nodes: ctx.graph.nodeKeys(ctx.context) });
}

function handleUnresolvedRoute(_url: URL, res: ServerResponse, ctx: ViewerRequestContext): void {
  sendJson(res, HTTP_OK, { unresolved: ctx.graph.unresolvedEdges(ctx.context) });
}

function handleReviewRoute(_url: URL, res: ServerResponse, ctx: ViewerRequestContext): void {
  const flagged = ctx.bundle.documents.filter((d) => d.review && d.review.flags.length > 0);
  sendJson(res, HTTP_OK, { documents: flagged });
}

const DOCUMENT_PREVIEW_LIMIT = 12000;

function documentPreview(ctx: ViewerRequestContext, key: string): { title: string; text: string; truncated: boolean } | undefined {
  const doc = ctx.bundle.documents.find((d) => d.docKey === key);
  if (!doc) return undefined;
  const text = ctx.bundle.chunks.filter((chunk) => chunk.docKey === key).map((chunk) => chunk.text).join("\n\n");
  const visible = welcomePreview(doc.docKey, text);
  return { title: doc.title, text: visible.slice(0, DOCUMENT_PREVIEW_LIMIT), truncated: visible.length > DOCUMENT_PREVIEW_LIMIT };
}

function lookupResult(url: URL, ctx: ViewerRequestContext): unknown {
  const key = url.searchParams.get("key") ?? "";
  const result = ctx.graph.lookup(ctx.context, key);
  if (url.searchParams.get("view") !== "document" || result.status !== "found") return result;
  const document = documentPreview(ctx, key);
  return document ? { ...result, document } : result;
}

function handleLookupRoute(url: URL, res: ServerResponse, ctx: ViewerRequestContext): void {
  try {
    sendJson(res, HTTP_OK, lookupResult(url, ctx));
  } catch (err) {
    sendJson(res, HTTP_BAD_REQUEST, { error: err instanceof Error ? err.message : "invalid key" });
  }
}

function handleSearchRoute(url: URL, res: ServerResponse, ctx: ViewerRequestContext): void {
  const q = url.searchParams.get("q") ?? "";
  if (q.length > MAX_QUERY_CHARS) {
    sendJson(res, HTTP_BAD_REQUEST, {
      error: `query exceeds maximum length of ${String(MAX_QUERY_CHARS)} characters`,
    });
    return;
  }
  const result = searchChunks(ctx.bundle.chunks, q, {
    issuer: ctx.bundle.scope[0],
    tenant: ctx.bundle.scope[1],
  });
  sendJson(res, HTTP_OK, result);
}

const API_ROUTES: ReadonlyMap<string, ApiRouteHandler> = new Map([
  ["/api/summary", handleSummaryRoute],
  ["/api/nodes", handleNodesRoute],
  ["/api/unresolved", handleUnresolvedRoute],
  ["/api/review", handleReviewRoute],
  ["/api/lookup", handleLookupRoute],
  ["/api/search", handleSearchRoute],
]);

function handleApiRoute(url: URL, res: ServerResponse, ctx: ViewerRequestContext): void {
  const handler = API_ROUTES.get(url.pathname);
  if (!handler) {
    sendJson(res, HTTP_NOT_FOUND, { error: "not found" });
    return;
  }
  handler(url, res, ctx);
}

function sendStaticAsset(
  res: ServerResponse,
  contentType: string,
  body: string,
  method: string,
): void {
  setSecurityHeaders(res, contentType);
  res.statusCode = HTTP_OK;
  res.end(method === "HEAD" ? undefined : body);
}

function hasTraversalMarker(value: string): boolean {
  return value.includes("..") || value.includes("\\") || value.includes("\0");
}

function decodeViewerTarget(raw: string): string {
  try { return decodeURIComponent(raw); } catch { return "\0"; }
}
function isHostileViewerPath(raw: string): boolean {
  return hasTraversalMarker(raw) || hasTraversalMarker(decodeViewerTarget(raw));
}

function routeViewerPath(url: URL, method: string, res: ServerResponse, ctx: ViewerRequestContext): void {
  if (url.pathname === "/") {
    sendStaticAsset(res, "text/html; charset=utf-8", ctx.indexHtml, method);
    return;
  }
  if (url.pathname === "/app.js") {
    sendStaticAsset(res, "application/javascript; charset=utf-8", APP_JS + "\n;\n" + CPA_PRESENTATION_JS, method);
    return;
  }
  if (url.pathname.startsWith("/api/")) {
    handleApiRoute(url, res, ctx);
    return;
  }
  sendJson(res, HTTP_NOT_FOUND, { error: "not found" });
}

function dispatchViewerRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ViewerRequestContext,
): void {
  if (!isAllowedHostHeader(req.headers.host, ctx.getBoundPort())) {
    sendJson(res, HTTP_FORBIDDEN, { error: "forbidden host header" });
    return;
  }
  const method = req.method ?? "GET";
  if (method !== "GET" && method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    sendJson(res, HTTP_METHOD_NOT_ALLOWED, { error: "read-only viewer allows GET and HEAD only" });
    return;
  }
  const raw = req.url ?? "/";
  if (isHostileViewerPath(raw)) {
    sendJson(res, HTTP_NOT_FOUND, { error: "not found" });
    return;
  }
  routeViewerPath(new URL(raw, "http://127.0.0.1"), method, res, ctx);
}

function viewerState(bundle: RagBundle, displayed: RagBundle): { context: Context; graph: Graph; indexHtml: string } {
  const { context, graph } = replayBundleGraph(bundle);
  return { context, graph, indexHtml: renderIndexHtml(displayed, graph, context) };
}

/**
 * Create and start the read-only local web viewer server on `127.0.0.1`.
 * Throws immediately if `host` is not `127.0.0.1`.
 */
export async function startViewerServer(
  bundle: RagBundle,
  options: ViewerOptions = {},
): Promise<ViewerHandle> {
  const host = options.host ?? "127.0.0.1";
  if (host !== "127.0.0.1") {
    throw new Error(`Refusing to bind viewer to non-loopback host "${host}". Only 127.0.0.1 is allowed.`);
  }
  const port = options.port ?? DEFAULT_VIEWER_PORT;
  const displayed = viewerDisplayBundle(bundle);
  const { context, graph, indexHtml } = viewerState(bundle, displayed);
  let boundPort = port;
  const reqCtx: ViewerRequestContext = {
    getBoundPort: () => boundPort,
    indexHtml,
    bundle: displayed,
    graph,
    context,
  };

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    dispatchViewerRequest(req, res, reqCtx);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  boundPort = addr.port;
  return {
    server,
    port: addr.port,
    url: `http://127.0.0.1:${String(addr.port)}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      }),
  };
}
