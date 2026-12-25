/**
 * Command-line interface for `sovereign-rag`.
 *
 * Subcommands: `build`, `lookup`, `search`, `export`, `replay`, `check`,
 * `serve`, `feedback`, and manual-only `check-update`.
 *
 * @packageDocumentation
 */

import { writeFileSync } from "node:fs";
import { buildBundle, replayBundleGraph, verifyBundle } from "./bundle.js";
import type { RegistryFetcher } from "./checkUpdate.js";
import { handleUpdateCommand } from "./updateCommand.js";
import type { CommandRunner } from "./updateCommand.js";
import { loadInputDocument, parseFlags, readBoundedFile, readBundleFile } from "./cliHelpers.js";
import { renderUsage, showInteractiveFooter, starLine } from "./cliFooter.js";
import { buildFeedbackUrl } from "./feedback.js";
import { Graph, sha256Hex } from "./graphPort.js";
import { searchChunks } from "./retriever.js";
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
export const CLI_VERSION = "0.2.0";

const MAX_QUERY_LENGTH = 2000;
const DEFAULT_LOOKUP_LIMIT = 8;
const DEFAULT_SEARCH_LIMIT = 10;
const DEFAULT_SERVE_PORT = 4173;

/** Output stream sinks for testable CLI execution. */
export interface CliIo {
  /** Standard output writer. */
  stdout: (text: string) => void;
  /** Standard error writer. */
  stderr: (text: string) => void;
  /** True when stdout is an interactive terminal. Omitted or false means non-interactive (pipes, CI). */
  isInteractive?: boolean;
  /** True when running under CI (`CI` set to anything but "false" or "0"). */
  isCi?: boolean;
  /** Optional registry fetcher override for update commands. */
  fetcher?: RegistryFetcher;
  /** Path of the running CLI script, used to detect the install mode. */
  scriptPath?: string;
  /** Process environment map. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Optional package-manager runner override for update commands. */
  commandRunner?: CommandRunner;
}

const DEFAULT_IO: CliIo = {
  stdout: (t: string) => process.stdout.write(t),
  stderr: (t: string) => process.stderr.write(t),
};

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
  return EXIT_OK;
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
  const limit = flags.has("limit") ? Number(flags.get("limit")) : DEFAULT_LOOKUP_LIMIT;
  const offset = flags.has("offset") ? Number(flags.get("offset")) : 0;
  io.stdout(JSON.stringify(graph.lookup(context, key, { limit, offset }), null, 2) + "\n");
  return EXIT_OK;
}

function runSearch(args: readonly string[], io: CliIo): number {
  const { flags, positionals } = parseFlags(args);
  const bundlePath = positionals[0];
  const query = positionals.slice(1).join(" ");
  if (!bundlePath || query.length === 0) {
    io.stderr("Usage: sovereign-rag search <bundle.json> <query> [--limit N]\n");
    return EXIT_USAGE;
  }
  if (query.length > MAX_QUERY_LENGTH) {
    io.stderr(`Error: search query exceeds maximum length of ${String(MAX_QUERY_LENGTH)} characters\n`);
    return EXIT_USAGE;
  }
  const bundle = readBundleFile(bundlePath);
  const limit = flags.has("limit") ? Number(flags.get("limit")) : DEFAULT_SEARCH_LIMIT;
  const result = searchChunks(bundle.chunks, query, {
    issuer: bundle.scope[0],
    tenant: bundle.scope[1],
    limit,
  });
  io.stdout(JSON.stringify(result, null, 2) + "\n");
  return EXIT_OK;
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
  return EXIT_OK;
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
  const data = new Uint8Array(readBoundedFile(snapshotPath));
  const replayed = Graph.replay(context, data, expected);
  io.stdout(
    JSON.stringify({ ok: true, sha256: expected, nodes: replayed.nodeKeys(context).length }, null, 2) + "\n",
  );
  return EXIT_OK;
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
  const port = flags.has("port") ? Number(flags.get("port")) : DEFAULT_SERVE_PORT;
  const handle = await startViewerServer(bundle, { host, port });
  io.stdout(`sovereign-rag read-only viewer listening at ${handle.url}\n`);
  if (flags.get("once") === "true") {
    await handle.close();
  }
  return EXIT_OK;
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
  io.stdout(starLine(showInteractiveFooter(io, flags.get("json") === "true")));
  return EXIT_OK;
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
  "  check-update [--apply] [--dry-run] [--json]",
  "                                   ask npm once whether a newer version is published (manual only)",
  "  update [--dry-run] [--json]      explicitly upgrade a global install (prints command for local/npx)",
  "",
  "Exit codes: 0 success, 1 the command ran but failed, 2 usage error.",
  "",
].join("\n");

type CliCommandHandler = (a: readonly string[], o: CliIo) => number | Promise<number>;

const COMMAND_HANDLERS: ReadonlyMap<string, CliCommandHandler> = new Map<string, CliCommandHandler>([
  ["build", runBuild],
  ["lookup", runLookup],
  ["search", runSearch],
  ["export", runExport],
  ["replay", runReplay],
  ["check", runCheck],
  ["serve", runServe],
  ["feedback", runFeedback],
  ["check-update", (a, o): Promise<number> => handleUpdateCommand("check-update", a, o, CLI_VERSION)],
  ["update", (a, o): Promise<number> => handleUpdateCommand("update", a, o, CLI_VERSION)],
]);

function wantsJson(argv: readonly string[]): boolean {
  return argv.includes("--json");
}

function isHelpRequest(cmd: string | undefined, rest: readonly string[]): boolean {
  if (cmd === "--help" || cmd === "-h") return true;
  return cmd !== undefined && (rest.includes("--help") || rest.includes("-h"));
}

function isVersionRequest(cmd: string): boolean {
  return cmd === "--version" || cmd === "-v";
}

/** Execute a `sovereign-rag` CLI invocation and return an exit code. */
export async function runCli(argv: readonly string[], io: CliIo = DEFAULT_IO): Promise<number> {
  const [cmd, ...rest] = argv;
  if (isHelpRequest(cmd, rest)) {
    io.stdout(renderUsage(USAGE, showInteractiveFooter(io, wantsJson(argv))));
    return EXIT_OK;
  }
  if (!cmd) {
    io.stderr(USAGE);
    return EXIT_USAGE;
  }
  if (isVersionRequest(cmd)) {
    io.stdout(CLI_VERSION + "\n");
    return EXIT_OK;
  }
  const handler = COMMAND_HANDLERS.get(cmd);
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
