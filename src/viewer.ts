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

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { replayBundleGraph } from "./bundle.js";
import { SOVEREIGN_THEME_TOGGLE_JS } from "./viewerBrand.js";
import { renderIndexHtml } from "./viewerPage.js";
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
  'const out = document.getElementById("out");',
  'const form = document.getElementById("search-form");',
  'if (form) form.addEventListener("submit", async (e) => {',
  "  e.preventDefault();",
  '  const q = document.getElementById("q")?.value ?? "";',
  '  const r = await fetch("/api/search?q=" + encodeURIComponent(q));',
  "  if (out) out.textContent = JSON.stringify(await r.json(), null, 2);",
  "});",
  'for (const b of document.querySelectorAll(".lookup-btn")) {',
  '  b.addEventListener("click", async () => {',
  '    const r = await fetch("/api/lookup?key=" + encodeURIComponent(b.dataset.key || ""));',
  "    if (out) out.textContent = JSON.stringify(await r.json(), null, 2);",
  "  });",
  "}",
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

function handleLookupRoute(url: URL, res: ServerResponse, ctx: ViewerRequestContext): void {
  const key = url.searchParams.get("key") ?? "";
  try {
    sendJson(res, HTTP_OK, ctx.graph.lookup(ctx.context, key));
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
    sendStaticAsset(res, "application/javascript; charset=utf-8", APP_JS, method);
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
  const { context, graph } = replayBundleGraph(bundle);
  const indexHtml = renderIndexHtml(bundle, graph, context);
  let boundPort = port;
  const reqCtx: ViewerRequestContext = {
    getBoundPort: () => boundPort,
    indexHtml,
    bundle,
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
