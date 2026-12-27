/**
 * Optional Star on GitHub / Send feedback footer for the `sovereign-rag` CLI.
 *
 * The links appear only in interactive `--help` and `feedback` output on a terminal outside CI,
 * never in piped output, CI, `--json`, usage errors or other commands. No network calls, no state.
 *
 * @packageDocumentation
 */

/** Repository URL used for the Star on GitHub link. */
export const REPO_URL = "https://github.com/ShatteredSovereign/sovereign-rag";

/** Package version reported by CLI commands. */
export const CLI_VERSION = "0.2.0";

/** Full usage text printed by `--help`, `-h`, `help` and `<command> --help`. */
export const USAGE = [
  "sovereign-rag " + CLI_VERSION + ": cited knowledge graph, deterministic chunking and BM25 retrieval for Grok Build (BYOK-only)",
  "",
  "Usage: sovereign-rag <command> [options]",
  "       sovereign-rag --help | -h | help | --version | -v",
  "",
  "Commands",
  "  build <file-or-dir...> [--issuer X] [--tenant Y] [--revision R] [--out bundle.json]",
  "                                   build a bundle from Markdown, .txt, or OOXML/PDF extractor JSON; skip binary files",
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
  "  check-update [--changelog PATH] [--manifest PATH] [--from V] [--to V] [--json]",
  "                                   local changelog delta grouped by Features, Bug fixes, and Tax-law updates",
  "  whats-new --state PATH [--dismiss] [--peek] [--changelog PATH] [--json]",
  "                                   dismissible first-launch notes; refuses vault, secret, and symlink paths",
  "  update [--dry-run] [--json]      explicitly upgrade a global install (prints command for local/npx)",
  "",
  "Unknown flags, including trailing flags after --help or --version, exit 2.",
  "Exit codes: 0 success, 1 the command ran but failed, 2 usage error.",
  "",
].join("\n");

/** Terminal and CI facts the footer decision needs (a subset of the CLI's I/O object). */
export interface FooterContext {
  /** True when stdout is an interactive terminal. */
  readonly isInteractive?: boolean;
  /** True when running under CI. */
  readonly isCi?: boolean;
}

/**
 * Return true only when Star and feedback links may be shown: interactive terminal, not CI,
 * and the caller did not ask for machine-readable output.
 */
export function showInteractiveFooter(io: FooterContext, json = false): boolean {
  return io.isInteractive === true && io.isCi !== true && !json;
}

/** Append the suite-style Star + Feedback footer to non-interactive usage text when allowed. */
export function renderUsage(usage: string, interactiveFooter: boolean): string {
  if (!interactiveFooter) return usage;
  return (
    usage +
    "\nStar on GitHub: " + REPO_URL +
    "\nSend feedback:  sovereign-rag feedback  (" + REPO_URL + "/issues/new/choose)\n"
  );
}

/** The Star line appended to interactive `feedback` output. */
export function starLine(show: boolean): string {
  return show ? "Star on GitHub: " + REPO_URL + "\n" : "";
}
