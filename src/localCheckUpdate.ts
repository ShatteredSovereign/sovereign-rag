/**
 * User-initiated offline `check-update`: compare the installed version against
 * a local CHANGELOG.md or JSON manifest. Never opens a network connection.
 *
 * @packageDocumentation
 */

import { computeChangelogDelta, computeManifestDelta, latestNumberedVersion } from "./changelogDelta.js";
import type { ChangelogDelta } from "./changelogDelta.js";
import { formatChangelogDelta } from "./changelogFormat.js";
import { ChangelogLoadError, readLocalChangelogMarkdown, readSafeLocalFile } from "./changelogLoad.js";
import { parseCommandArgs } from "./cliFlags.js";

/** Process I/O subset needed by the local check-update command. */
export interface LocalUpdateIo {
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

/**
 * Handle `check-update [--changelog PATH] [--manifest PATH] [--from V] [--to V] [--json]`.
 * Reads local files only.
 */
export function handleLocalCheckUpdate(args: readonly string[], io: LocalUpdateIo, version: string): number {
  const { flags, positionals } = parseCommandArgs("check-update", args);
  if (positionals.length > 0) {
    io.stderr("Usage: sovereign-rag check-update [--changelog PATH] [--manifest PATH] [--from V] [--to V] [--json]\n");
    return 2;
  }
  try {
    const delta = computeRequestedDelta(flags, io, version);
    writeDelta(io, flags.get("json") === "true", delta);
    return EXIT_OK;
  } catch (err) {
    return reportLoadError(io, err);
  }
}

function computeRequestedDelta(
  flags: Map<string, string>,
  io: LocalUpdateIo,
  version: string,
): ChangelogDelta {
  const from = flags.get("from") ?? version;
  const to = flags.get("to");
  const manifestPath = flags.get("manifest");
  if (manifestPath !== undefined) {
    return computeManifestDelta(parseManifestJson(readSafeLocalFile(manifestPath)), from, to);
  }
  const markdown = readChangelogMarkdown(flags.get("changelog"), io);
  return computeChangelogDelta(markdown, from, to ?? latestNumberedVersion(markdown, from));
}

function readChangelogMarkdown(explicit: string | undefined, io: LocalUpdateIo): string {
  if (explicit !== undefined) return readSafeLocalFile(explicit);
  return readLocalChangelogMarkdown(io.scriptPath, io.cwd ?? process.cwd());
}

function writeDelta(io: LocalUpdateIo, json: boolean, delta: ChangelogDelta): void {
  if (json) {
    io.stdout(JSON.stringify({ ...delta, network: false }, null, 2) + "\n");
    return;
  }
  const status =
    delta.versions.length === 0
      ? `Up to date (${delta.currentVersion})\n`
      : `Update notes available: ${delta.currentVersion} -> ${delta.targetVersion}\n`;
  io.stdout(status + formatChangelogDelta(delta));
}

function parseManifestJson(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new ChangelogLoadError("Unable to parse local update manifest");
  }
}

function reportLoadError(io: LocalUpdateIo, err: unknown): number {
  if (err instanceof ChangelogLoadError) {
    io.stderr(err.message + "\n");
    return EXIT_FAILURE;
  }
  io.stderr(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
  return EXIT_FAILURE;
}
