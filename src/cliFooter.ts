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
