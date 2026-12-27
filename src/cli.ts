/**
 * Command-line interface for `sovereign-rag`.
 *
 * Subcommands: `build`, `lookup`, `search`, `export`, `replay`, `check`,
 * `serve`, `feedback`, local `check-update`, `whats-new`, and manual `update`.
 *
 * @packageDocumentation
 */

import { writeFileSync } from "node:fs";
import { replayBundleGraph, verifyBundle } from "./bundle.js";
import type { RegistryFetcher } from "./checkUpdate.js";
import { runNotesCommand } from "./whatsNewCli.js";
import type { CommandRunner } from "./whatsNewCli.js";
import { runBuildCommand } from "./cliBuild.js";
import {
  CliUsageError,
  assertCliPath,
  firstUnknownHelpArg,
  intFlag,
  isHelpToken,
  isVersionToken,
  parseCommandArgs,
  readBoundedFile,
  readBundleFile,
} from "./cliHelpers.js";
import { CLI_VERSION, USAGE, renderUsage, showInteractiveFooter, starLine } from "./cliFooter.js";
import { buildFeedbackUrl } from "./feedback.js";
import { Graph, MAX_PAGE, MAX_ROWS, sha256Hex } from "./graphPort.js";
import { searchChunks } from "./retriever.js";
import { startViewerServer } from "./viewer.js";

/** Exit codes: 0 success, 1 command failed, 2 usage error. */
export const EXIT_OK = 0;
/** The command ran but failed. */
export const EXIT_FAILURE = 1;
/** The command line was wrong. */
export const EXIT_USAGE = 2;

export { CLI_VERSION, USAGE };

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
  /** Working directory used to locate a local CHANGELOG.md. */
  cwd?: string;
}

const DEFAULT_IO: CliIo = {
  stdout: (t: string) => process.stdout.write(t),
  stderr: (t: string) => process.stderr.write(t),
};

function runLookup(args: readonly string[], io: CliIo): number {
  const { flags, positionals } = parseCommandArgs("lookup", args);
  const bundlePath = positionals[0];
  const key = positionals[1];
  if (!bundlePath || !key) {
    io.stderr("Usage: sovereign-rag lookup <bundle.json> <nodeKey> [--limit N] [--offset N]\n");
    return EXIT_USAGE;
  }
  const bundle = readBundleFile(bundlePath);
  const { context, graph } = replayBundleGraph(bundle);
  const limit = intFlag(flags, "limit", { fallback: DEFAULT_LOOKUP_LIMIT, min: 1, max: MAX_PAGE });
  const offset = intFlag(flags, "offset", { fallback: 0, min: 0, max: MAX_ROWS });
  io.stdout(JSON.stringify(graph.lookup(context, key, { limit, offset }), null, 2) + "\n");
  return EXIT_OK;
}

function runSearch(args: readonly string[], io: CliIo): number {
  const { flags, positionals } = parseCommandArgs("search", args);
  const bundlePath = positionals[0];
  const query = positionals.slice(1).join(" ");
  if (!bundlePath || query.trim().length === 0) {
    io.stderr("Usage: sovereign-rag search <bundle.json> <query> [--limit N]\n");
    return EXIT_USAGE;
  }
  if (query.includes("\0")) {
    io.stderr("Error: search query contains a NUL byte\n");
    return EXIT_USAGE;
  }
  if (query.length > MAX_QUERY_LENGTH) {
    io.stderr(`Error: search query exceeds maximum length of ${String(MAX_QUERY_LENGTH)} characters\n`);
    return EXIT_USAGE;
  }
  const bundle = readBundleFile(bundlePath);
  const report = verifyBundle(bundle);
  if (!report.ok) throw new Error(report.errors[0] ?? "bundle failed verification");
  const limit = intFlag(flags, "limit", { fallback: DEFAULT_SEARCH_LIMIT, min: 1, max: 100 });
  const result = searchChunks(bundle.chunks, query, {
    issuer: bundle.scope[0],
    tenant: bundle.scope[1],
    limit,
  });
  io.stdout(JSON.stringify(result, null, 2) + "\n");
  return EXIT_OK;
}

function runExport(args: readonly string[], io: CliIo): number {
  const { flags, positionals } = parseCommandArgs("export", args);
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
    assertCliPath(outPath);
    writeFileSync(outPath, bytes);
    io.stdout(`Exported canonical snapshot (sha256=${sha256Hex(bytes)}) -> ${outPath}\n`);
  } else {
    io.stdout(new TextDecoder("ascii").decode(bytes) + "\n");
  }
  return EXIT_OK;
}

function runReplay(args: readonly string[], io: CliIo): number {
  const { flags, positionals } = parseCommandArgs("replay", args);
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
  const { positionals } = parseCommandArgs("check", args);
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
  const { flags, positionals } = parseCommandArgs("serve", args);
  const bundlePath = positionals[0];
  if (!bundlePath) {
    io.stderr("Usage: sovereign-rag serve <bundle.json> [--port 4173] [--host 127.0.0.1]\n");
    return EXIT_USAGE;
  }
  const bundle = readBundleFile(bundlePath);
  const host = flags.get("host") ?? "127.0.0.1";
  const port = intFlag(flags, "port", { fallback: DEFAULT_SERVE_PORT, min: 0, max: 65535 });
  const handle = await startViewerServer(bundle, { host, port });
  io.stdout(`sovereign-rag read-only viewer listening at ${handle.url}\n`);
  if (flags.get("once") === "true") {
    await handle.close();
  }
  return EXIT_OK;
}

function runFeedback(args: readonly string[], io: CliIo): number {
  const { flags } = parseCommandArgs("feedback", args);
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

type CliCommandHandler = (a: readonly string[], o: CliIo) => number | Promise<number>;

const COMMAND_HANDLERS: ReadonlyMap<string, CliCommandHandler> = new Map<string, CliCommandHandler>([
  ["build", runBuildCommand],
  ["lookup", runLookup],
  ["search", runSearch],
  ["export", runExport],
  ["replay", runReplay],
  ["check", runCheck],
  ["serve", runServe],
  ["feedback", runFeedback],
  ["check-update", (a, o): Promise<number> => runNotesCommand("check-update", a, o, CLI_VERSION)],
  ["whats-new", (a, o): Promise<number> => runNotesCommand("whats-new", a, o, CLI_VERSION)],
  ["update", (a, o): Promise<number> => runNotesCommand("update", a, o, CLI_VERSION)],
]);

function wantsJson(argv: readonly string[]): boolean {
  return argv.includes("--json");
}

function isHelpRequest(cmd: string | undefined, rest: readonly string[]): boolean {
  if (isHelpToken(cmd)) return true;
  return cmd !== undefined && rest.some((arg) => arg === "--help" || arg === "-h");
}

function isHelpModifier(arg: string): boolean {
  return arg === "--help" || arg === "-h" || arg === "--json";
}

function rejectHelpExtras(cmd: string | undefined, rest: readonly string[], io: CliIo): number | undefined {
  const extras = firstUnknownHelpArg(rest.filter((arg) => !isHelpModifier(arg)));
  if (extras === undefined) return undefined;
  if (!isHelpToken(cmd) && !extras.startsWith("-")) return undefined;
  io.stderr(`Unknown option for ${cmd ?? "help"}: ${extras}\n`);
  return EXIT_USAGE;
}

function rejectVersionExtras(rest: readonly string[], io: CliIo): number | undefined {
  if (rest.length === 0) return undefined;
  io.stderr(`Unknown option for --version: ${rest[0] ?? ""}\n`);
  return EXIT_USAGE;
}

function reportCliError(err: unknown, io: CliIo): number {
  if (err instanceof CliUsageError) {
    io.stderr(err.message + "\n");
    return EXIT_USAGE;
  }
  io.stderr(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
  return EXIT_FAILURE;
}

function printHelp(argv: readonly string[], io: CliIo): number {
  io.stdout(renderUsage(USAGE, showInteractiveFooter(io, wantsJson(argv))));
  return EXIT_OK;
}

function printVersion(rest: readonly string[], io: CliIo): number {
  const rejected = rejectVersionExtras(rest, io);
  if (rejected !== undefined) return rejected;
  io.stdout(CLI_VERSION + "\n");
  return EXIT_OK;
}

function unknownCommand(cmd: string, io: CliIo): number {
  const label = cmd.startsWith("-") ? "Unknown option" : "Unknown command";
  io.stderr(`${label}: ${cmd}\n\n` + USAGE);
  return EXIT_USAGE;
}

async function runHandler(handler: CliCommandHandler, rest: readonly string[], io: CliIo): Promise<number> {
  try {
    return await handler(rest, io);
  } catch (err) {
    return reportCliError(err, io);
  }
}

/** Execute a `sovereign-rag` CLI invocation and return an exit code. */
export async function runCli(argv: readonly string[], io: CliIo = DEFAULT_IO): Promise<number> {
  const [cmd, ...rest] = argv;
  if (isHelpRequest(cmd, rest)) return rejectHelpExtras(cmd, rest, io) ?? printHelp(argv, io);
  if (!cmd) {
    io.stderr(USAGE);
    return EXIT_USAGE;
  }
  if (isVersionToken(cmd)) return printVersion(rest, io);
  const handler = COMMAND_HANDLERS.get(cmd);
  if (!handler) return unknownCommand(cmd, io);
  return runHandler(handler, rest, io);
}
