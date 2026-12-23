/**
 * Command-line interface for `sovereign-rag`.
 *
 * Subcommands: `build`, `lookup`, `search`, `export`, `replay`, `check`,
 * `serve`, `feedback`, and manual-only `check-update`.
 *
 * @packageDocumentation
 */

import { readFileSync, writeFileSync } from "node:fs";
import { basename, extname } from "node:path";
import { ingestMarkdown, ingestOoxml, ingestPdf } from "./adapters/index.js";
import type { OoxmlExtractorOutput } from "./adapters/index.js";
import { buildBundle, replayBundleGraph, verifyBundle } from "./bundle.js";
import { checkForUpdate } from "./checkUpdate.js";
import { buildFeedbackUrl } from "./feedback.js";
import { Graph, sha256Hex } from "./graphPort.js";
import { searchChunks } from "./retriever.js";
import type { IngestedDocument, RagBundle } from "./types.js";
import { startViewerServer } from "./viewer.js";

/**
 * Exit codes, aligned with the other sovereign command-line tools:
 * 0 success, 1 the command ran but failed (unreadable file, failed check, refused host),
 * 2 usage error (unknown command, missing arguments, no command).
 */
export const EXIT_OK = 0;
/** The command ran but failed. */
export const EXIT_FAILURE = 1;
/** The command line was wrong. */
export const EXIT_USAGE = 2;

/** Package version reported by CLI commands. */
export const CLI_VERSION = "0.1.0";

/** Output stream sinks for testable CLI execution. */
export interface CliIo {
  /** Standard output writer. */
  stdout: (text: string) => void;
  /** Standard error writer. */
  stderr: (text: string) => void;
}

const DEFAULT_IO: CliIo = {
  stdout: (t: string) => process.stdout.write(t),
  stderr: (t: string) => process.stderr.write(t),
};

interface ParsedArgs {
  flags: Map<string, string>;
  positionals: string[];
}

function parseFlags(args: readonly string[]): ParsedArgs {
  const flags = new Map<string, string>();
  const positionals: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags.set(key, next);
        i += 1;
      } else {
        flags.set(key, "true");
      }
    } else {
      positionals.push(arg);
    }
  }
  return { flags, positionals };
}

function sanitizeKeySlug(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9_.-]+/g, "-").replace(/^[^A-Za-z0-9]+/, "");
  return (cleaned.length > 0 ? cleaned : "item").slice(0, 79);
}

/**
 * Recognize `sovereign-pdf-extract` JSON. Layout output has `pages`, multi-page text contains
 * form feeds, and every JSON output carries `pageCount` plus the PDF-only diagnostics
 * `pageLimitReached` and `skippedPages`. Without the last three, a single-page PDF JSON
 * written without `--layout` was routed to the OOXML adapter and lost its PDF diagnostics.
 */
function isPdfExtractionJson(parsed: Record<string, unknown>): boolean {
  if ("pages" in parsed || "pageCount" in parsed || "pageLimitReached" in parsed || "skippedPages" in parsed) {
    return true;
  }
  return typeof parsed["text"] === "string" && parsed["text"].includes("");
}

function loadInputDocument(filePath: string, issuer: string, tenant: string): IngestedDocument {
  const ext = extname(filePath).toLowerCase();
  const base = basename(filePath, ext);
  const slug = sanitizeKeySlug(base);
  const raw = readFileSync(filePath);

  if (ext === ".json") {
    const parsed = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
    if (isPdfExtractionJson(parsed)) {
      return ingestPdf({
        docKey: `pdf:${slug}`,
        issuer,
        tenant,
        title: basename(filePath),
        extraction: parsed,
      });
    }
    return ingestOoxml({
      docKey: `ooxml:${slug}`,
      issuer,
      tenant,
      title: basename(filePath),
      extraction: parsed as unknown as OoxmlExtractorOutput,
    });
  }

  return ingestMarkdown({
    docKey: `doc:${slug}`,
    issuer,
    tenant,
    title: basename(filePath),
    content: new Uint8Array(raw),
    plainText: ext === ".txt",
  });
}

function readBundleFile(path: string): RagBundle {
  return JSON.parse(readFileSync(path, "utf8")) as RagBundle;
}

function runBuild(args: readonly string[], io: CliIo): number {
  const { flags, positionals } = parseFlags(args);
  const issuer = flags.get("issuer") ?? "local";
  const tenant = flags.get("tenant") ?? "default";
  const revision = flags.get("revision") ?? "r1";
  const outPath = flags.get("out");
  if (positionals.length === 0) {
    io.stderr("Usage: sovereign-rag build <file...> [--issuer X] [--tenant Y] [--revision R] [--out bundle.json]\n");
    return EXIT_USAGE;
  }
  const docs = positionals.map((p) => loadInputDocument(p, issuer, tenant));
  const bundle = buildBundle(docs, { issuer, tenant, revision });
  const json = JSON.stringify(bundle, null, 2) + "\n";
  if (outPath) {
    writeFileSync(outPath, json, "utf8");
    io.stdout(`Built bundle (${String(bundle.documents.length)} docs, ${String(bundle.chunks.length)} chunks, sha256=${bundle.graphSha256}) -> ${outPath}\n`);
  } else {
    io.stdout(json);
  }
  return 0;
}

function runLookup(args: readonly string[], io: CliIo): number {
  const { flags, positionals } = parseFlags(args);
  const bundlePath = positionals[0];
  const key = positionals[1];
  if (!bundlePath || !key) {
    io.stderr("Usage: sovereign-rag lookup <bundle.json> <nodeKey> [--limit N] [--offset N]\n");
    return EXIT_USAGE;
  }
  const bundle = readBundleFile(bundlePath);
  const { context, graph } = replayBundleGraph(bundle);
  const limit = flags.has("limit") ? Number(flags.get("limit")) : 8;
  const offset = flags.has("offset") ? Number(flags.get("offset")) : 0;
  io.stdout(JSON.stringify(graph.lookup(context, key, { limit, offset }), null, 2) + "\n");
  return 0;
}

function runSearch(args: readonly string[], io: CliIo): number {
  const { flags, positionals } = parseFlags(args);
  const bundlePath = positionals[0];
  const query = positionals.slice(1).join(" ");
  if (!bundlePath || query.length === 0) {
    io.stderr("Usage: sovereign-rag search <bundle.json> <query> [--limit N]\n");
    return EXIT_USAGE;
  }
  if (query.length > 2000) {
    io.stderr("Error: search query exceeds maximum length of 2000 characters\n");
    return EXIT_USAGE;
  }
  const bundle = readBundleFile(bundlePath);
  const limit = flags.has("limit") ? Number(flags.get("limit")) : 10;
  const result = searchChunks(bundle.chunks, query, {
    issuer: bundle.scope[0],
    tenant: bundle.scope[1],
    limit,
  });
  io.stdout(JSON.stringify(result, null, 2) + "\n");
  return 0;
}

function runExport(args: readonly string[], io: CliIo): number {
  const { flags, positionals } = parseFlags(args);
  const bundlePath = positionals[0];
  if (!bundlePath) {
    io.stderr("Usage: sovereign-rag export <bundle.json> [--out snapshot.json]\n");
    return EXIT_USAGE;
  }
  const bundle = readBundleFile(bundlePath);
  const { context, graph } = replayBundleGraph(bundle);
  const bytes = graph.export(context);
  const outPath = flags.get("out");
  if (outPath) {
    writeFileSync(outPath, bytes);
    io.stdout(`Exported canonical snapshot (sha256=${sha256Hex(bytes)}) -> ${outPath}\n`);
  } else {
    io.stdout(new TextDecoder("ascii").decode(bytes) + "\n");
  }
  return 0;
}

function runReplay(args: readonly string[], io: CliIo): number {
  const { flags, positionals } = parseFlags(args);
  const bundlePath = positionals[0];
  const snapshotPath = positionals[1];
  const expected = flags.get("sha256");
  if (!bundlePath || !snapshotPath || !expected) {
    io.stderr("Usage: sovereign-rag replay <bundle.json> <snapshot.json> --sha256 <hex>\n");
    return EXIT_USAGE;
  }
  const bundle = readBundleFile(bundlePath);
  const { context } = replayBundleGraph(bundle);
  const data = new Uint8Array(readFileSync(snapshotPath));
  const replayed = Graph.replay(context, data, expected);
  io.stdout(
    JSON.stringify({ ok: true, sha256: expected, nodes: replayed.nodeKeys(context).length }, null, 2) + "\n",
  );
  return 0;
}

function runCheck(args: readonly string[], io: CliIo): number {
  const { positionals } = parseFlags(args);
  const bundlePath = positionals[0];
  if (!bundlePath) {
    io.stderr("Usage: sovereign-rag check <bundle.json>\n");
    return EXIT_USAGE;
  }
  const report = verifyBundle(readBundleFile(bundlePath));
  io.stdout(JSON.stringify(report, null, 2) + "\n");
  return report.ok ? EXIT_OK : EXIT_FAILURE;
}

async function runServe(args: readonly string[], io: CliIo): Promise<number> {
  const { flags, positionals } = parseFlags(args);
  const bundlePath = positionals[0];
  if (!bundlePath) {
    io.stderr("Usage: sovereign-rag serve <bundle.json> [--port 4173] [--host 127.0.0.1]\n");
    return EXIT_USAGE;
  }
  const bundle = readBundleFile(bundlePath);
  const host = flags.get("host") ?? "127.0.0.1";
  const port = flags.has("port") ? Number(flags.get("port")) : 4173;
  const handle = await startViewerServer(bundle, { host, port });
  io.stdout(`sovereign-rag read-only viewer listening at ${handle.url}\n`);
  if (flags.get("once") === "true") {
    await handle.close();
  }
  return 0;
}

function runFeedback(args: readonly string[], io: CliIo): number {
  const { flags } = parseFlags(args);
  const kind = flags.get("kind") === "feature" ? "feature" : "bug";
  const title = flags.get("title");
  const summary = flags.get("summary");
  const repro = flags.get("repro");
  const input: Parameters<typeof buildFeedbackUrl>[0] = { kind, version: CLI_VERSION };
  if (title !== undefined) input.title = title;
  if (summary !== undefined) input.summary = summary;
  if (repro !== undefined) input.repro = repro;
  io.stdout(buildFeedbackUrl(input) + "\n");
  return 0;
}

async function runCheckUpdate(args: readonly string[], io: CliIo): Promise<number> {
  const { flags } = parseFlags(args);
  const result = await checkForUpdate(CLI_VERSION);
  if (flags.get("json") === "true") {
    io.stdout(JSON.stringify(result, null, 2) + "\n");
  } else if (result.error) {
    io.stderr(`check-update failed: ${result.error}\n`);
    return EXIT_FAILURE;
  } else if (result.updateAvailable && result.latestVersion) {
    io.stdout(`Update available: ${result.currentVersion} -> ${result.latestVersion}\n`);
  } else {
    io.stdout(`Up to date (${result.currentVersion})\n`);
  }
  return result.error ? EXIT_FAILURE : EXIT_OK;
}

/** Full usage text printed by `--help`, `-h` and `<command> --help`. */
export const USAGE = [
  "sovereign-rag " + CLI_VERSION + ": local-first cited knowledge graph, deterministic chunking and BM25 retrieval",
  "",
  "Usage: sovereign-rag <command> [options]",
  "       sovereign-rag --help | -h | --version | -v",
  "",
  "Commands",
  "  build <file...> [--issuer X] [--tenant Y] [--revision R] [--out bundle.json]",
  "                                   build a bundle from Markdown, .txt, or OOXML/PDF extractor JSON",
  "  check <bundle.json>              verify a bundle; exit 1 when it does not verify",
  "  lookup <bundle.json> <nodeKey> [--limit N] [--offset N]",
  "                                   one-hop neighbours of a node, paged",
  "  search <bundle.json> <query> [--limit N]",
  "                                   BM25 keyword search within the bundle's scope",
  "  export <bundle.json> [--out snapshot.json]",
  "                                   canonical graph snapshot",
  "  replay <bundle.json> <snapshot.json> --sha256 <hex>",
  "                                   replay a snapshot against its pinned SHA-256",
  "  serve <bundle.json> [--port 4173] [--host 127.0.0.1]",
  "                                   read-only local web viewer (loopback only)",
  "  feedback [--kind bug|feature] [--title T] [--summary S] [--repro R]",
  "                                   print a prefilled, redacted GitHub issue URL",
  "  check-update [--json]            ask npm once whether a newer version is published (manual only)",
  "",
  "Exit codes: 0 success, 1 the command ran but failed, 2 usage error.",
  "",
].join("\n");

function printHelp(io: CliIo): number {
  io.stdout(USAGE);
  return EXIT_OK;
}

function wantsHelp(args: readonly string[]): boolean {
  return args.includes("--help") || args.includes("-h");
}

/** Execute a `sovereign-rag` CLI invocation and return an exit code. */
export async function runCli(argv: readonly string[], io: CliIo = DEFAULT_IO): Promise<number> {
  const [cmd, ...rest] = argv;
  if (cmd === "--help" || cmd === "-h" || (cmd !== undefined && wantsHelp(rest))) return printHelp(io);
  if (!cmd) {
    io.stderr(USAGE);
    return EXIT_USAGE;
  }
  if (cmd === "--version" || cmd === "-v") {
    io.stdout(CLI_VERSION + "\n");
    return EXIT_OK;
  }
  const handlers: Record<string, (a: readonly string[], o: CliIo) => number | Promise<number>> = {
    build: runBuild,
    lookup: runLookup,
    search: runSearch,
    export: runExport,
    replay: runReplay,
    check: runCheck,
    serve: runServe,
    feedback: runFeedback,
    "check-update": runCheckUpdate,
  };
  const handler = handlers[cmd];
  if (!handler) {
    io.stderr(`Unknown command: ${cmd}\n\n` + USAGE);
    return EXIT_USAGE;
  }
  try {
    return await handler(rest, io);
  } catch (err) {
    io.stderr(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    return EXIT_FAILURE;
  }
}
