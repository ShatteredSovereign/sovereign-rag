/**
 * CLI handler for `whats-new`: dismissible first-launch notes from a local
 * CHANGELOG.md. Reads and writes a user-chosen state file only.
 *
 * @packageDocumentation
 */

import { computeChangelogDelta } from "./changelogDelta.js";
import { formatChangelogDelta } from "./changelogFormat.js";
import { ChangelogLoadError, readLocalChangelogMarkdown, readSafeLocalFile } from "./changelogLoad.js";
import { parseCommandArgs } from "./cliFlags.js";
import { handleLocalCheckUpdate } from "./localCheckUpdate.js";
import type { LocalUpdateIo } from "./localCheckUpdate.js";
import { handleUpdateCommand } from "./updateCommand.js";
import type { UpdateIo } from "./updateCommand.js";
import {
  dismissWhatsNew,
  loadWhatsNewState,
  markVersionSeen,
  shouldShowWhatsNew,
} from "./whatsNewState.js";
import { WhatsNewPathError } from "./whatsNewPath.js";

export type { CommandRunner } from "./updateCommand.js";

/** Commands that read release notes or perform an explicit package upgrade. */
export type NotesCommand = "check-update" | "whats-new" | "update";

/** Process I/O needed by changelog, What's New, and update commands. */
export interface NotesIo extends LocalUpdateIo, UpdateIo {}

/**
 * Run `check-update`, `whats-new`, or `update`.
 * `check-update` and `whats-new` stay local; `update` is the only network path.
 */
export async function runNotesCommand(
  command: NotesCommand,
  args: readonly string[],
  io: NotesIo,
  version: string,
): Promise<number> {
  if (command === "check-update") return handleLocalCheckUpdate(args, io, version);
  if (command === "whats-new") return handleWhatsNewCommand(args, io, version);
  return handleUpdateCommand("update", args, io, version);
}

/** Process I/O subset needed by the whats-new command. */
export interface WhatsNewCliIo {
  /** Standard output writer. */
  readonly stdout: (chunk: string) => void;
  /** Standard error writer. */
  readonly stderr: (chunk: string) => void;
  /** Path of the running CLI script, used to find the package CHANGELOG.md. */
  readonly scriptPath?: string;
  /** Working directory used as a changelog fallback. */
  readonly cwd?: string;
}

const EXIT_OK = 0;
const EXIT_FAILURE = 1;
const EXIT_USAGE = 2;

/**
 * Handle `whats-new --state PATH [--dismiss] [--peek] [--changelog PATH] [--json]`.
 * `--state` is required so the last-seen file stays on a user-chosen path.
 */
export function handleWhatsNewCommand(args: readonly string[], io: WhatsNewCliIo, version: string): number {
  const { flags, positionals } = parseCommandArgs("whats-new", args);
  if (positionals.length > 0) {
    io.stderr("Usage: sovereign-rag whats-new --state <path> [--dismiss] [--peek] [--changelog PATH] [--json]\n");
    return EXIT_USAGE;
  }
  const statePath = flags.get("state");
  if (statePath === undefined) {
    io.stderr("Usage: sovereign-rag whats-new --state <path> [--dismiss] [--peek] [--changelog PATH] [--json]\n");
    return EXIT_USAGE;
  }
  try {
    return runWhatsNew(flags, io, version, statePath);
  } catch (err) {
    return reportWhatsNewError(io, err);
  }
}

function runWhatsNew(
  flags: Map<string, string>,
  io: WhatsNewCliIo,
  version: string,
  statePath: string,
): number {
  if (flags.get("dismiss") === "true") {
    const state = dismissWhatsNew(statePath, version);
    writeDismiss(io, flags.get("json") === "true", statePath, state.dismissedVersion);
    return EXIT_OK;
  }
  return emitNotes(flags, io, version, statePath);
}

function emitNotes(
  flags: Map<string, string>,
  io: WhatsNewCliIo,
  version: string,
  statePath: string,
): number {
  const state = loadWhatsNewState(statePath);
  const show = shouldShowWhatsNew(state, version);
  const from = flags.get("from") ?? state.lastSeenVersion ?? "0.0.0";
  const markdown = readChangelog(flags.get("changelog"), io);
  const delta = computeChangelogDelta(markdown, from, version);
  writeNotes(io, { json: flags.get("json") === "true", show, version, statePath, delta });
  persistSeen(flags, show, statePath, version);
  return EXIT_OK;
}

function persistSeen(flags: Map<string, string>, show: boolean, statePath: string, version: string): void {
  if (!show || flags.get("peek") === "true") return;
  markVersionSeen(statePath, version);
}

function readChangelog(explicit: string | undefined, io: WhatsNewCliIo): string {
  if (explicit !== undefined) return readSafeLocalFile(explicit);
  return readLocalChangelogMarkdown(io.scriptPath, io.cwd ?? process.cwd());
}

function writeDismiss(io: WhatsNewCliIo, json: boolean, statePath: string, version: string | null): void {
  if (json) {
    io.stdout(JSON.stringify({ dismissed: true, statePath, version }, null, 2) + "\n");
    return;
  }
  io.stdout(`What's New dismissed for ${version ?? ""}\n`);
}

function writeNotes(
  io: WhatsNewCliIo,
  view: {
    readonly json: boolean;
    readonly show: boolean;
    readonly version: string;
    readonly statePath: string;
    readonly delta: ReturnType<typeof computeChangelogDelta>;
  },
): void {
  if (view.json) {
    io.stdout(JSON.stringify({ show: view.show, version: view.version, statePath: view.statePath, delta: view.delta }, null, 2) + "\n");
    return;
  }
  if (!view.show) {
    io.stdout("No unseen release notes.\n");
    return;
  }
  io.stdout(formatChangelogDelta(view.delta));
}

function reportWhatsNewError(io: WhatsNewCliIo, err: unknown): number {
  if (err instanceof WhatsNewPathError || err instanceof ChangelogLoadError) {
    io.stderr(err.message + "\n");
    return EXIT_FAILURE;
  }
  io.stderr(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
  return EXIT_FAILURE;
}
