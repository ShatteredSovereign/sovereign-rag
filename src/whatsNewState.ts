/**
 * Local first-launch What's New state. Reads and writes a caller-supplied
 * state file only. Never phones home and refuses sensitive vault directories.
 *
 * @packageDocumentation
 */

import { closeSync, constants as fsConstants, fstatSync, mkdirSync, openSync, readSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { compareSemver } from "./checkUpdate.js";
import { normalizeVersion } from "./changelogParse.js";
import { assertSafeWhatsNewPath, WhatsNewPathError } from "./whatsNewPath.js";

/** On-disk What's New state. */
export interface WhatsNewState {
  /** Last version whose notes were shown. */
  readonly lastSeenVersion: string | null;
  /** Version dismissed by the user. */
  readonly dismissedVersion: string | null;
}

const STATE_FILE_MODE = 0o600;
const MAX_STATE_BYTES = 4096;

/** Empty What's New state for a first launch. */
export function emptyWhatsNewState(): WhatsNewState {
  return { lastSeenVersion: null, dismissedVersion: null };
}

/**
 * Read What's New state from a safe local path.
 * Missing or malformed files are treated as first launch.
 */
export function loadWhatsNewState(statePath: string): WhatsNewState {
  const resolved = assertSafeWhatsNewPath(statePath);
  const raw = readStateFile(resolved);
  if (raw === null) return emptyWhatsNewState();
  return parseState(raw);
}

/**
 * Persist `version` as seen. Throws {@link WhatsNewPathError} for unsafe paths.
 */
export function markVersionSeen(statePath: string, version: string): WhatsNewState {
  const prior = loadWhatsNewState(statePath);
  const next: WhatsNewState = { lastSeenVersion: requireVersion(version), dismissedVersion: prior.dismissedVersion };
  writeStateFile(assertSafeWhatsNewPath(statePath), next);
  return next;
}

/** Dismiss What's New for `version` at a user-chosen safe path. */
export function dismissWhatsNew(statePath: string, version: string): WhatsNewState {
  const normalized = requireVersion(version);
  const next: WhatsNewState = { lastSeenVersion: normalized, dismissedVersion: normalized };
  writeStateFile(assertSafeWhatsNewPath(statePath), next);
  return next;
}

/**
 * Return true when a dismissible What's New report should be shown for
 * `currentVersion`. First launch returns true.
 */
export function shouldShowWhatsNew(state: WhatsNewState, currentVersion: string): boolean {
  const current = normalizeVersion(currentVersion);
  if (current === null) return false;
  if (state.dismissedVersion !== null && compareSemver(current, state.dismissedVersion) <= 0) return false;
  if (state.lastSeenVersion === null) return true;
  return compareSemver(current, state.lastSeenVersion) > 0;
}

function requireVersion(version: string): string {
  const normalized = normalizeVersion(version);
  if (normalized === null) throw new WhatsNewPathError(`What's New version is not valid semver: ${version}`);
  return normalized;
}

function readStateFile(resolved: string): string | null {
  try {
    return readBoundedState(resolved);
  } catch {
    // intentional-fallback: missing or unreadable state is treated as unseen.
    return null;
  }
}

function readBoundedState(resolved: string): string | null {
  const noFollow = typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0;
  const fd = openSync(resolved, fsConstants.O_RDONLY | noFollow);
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > MAX_STATE_BYTES) return null;
    const buffer = Buffer.alloc(st.size);
    const bytesRead = st.size === 0 ? 0 : readSync(fd, buffer, 0, st.size, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

function parseState(raw: string): WhatsNewState {
  try {
    const parsed = JSON.parse(raw) as { lastSeenVersion?: unknown; dismissedVersion?: unknown };
    return {
      lastSeenVersion: typeof parsed.lastSeenVersion === "string" ? parsed.lastSeenVersion : null,
      dismissedVersion: typeof parsed.dismissedVersion === "string" ? parsed.dismissedVersion : null,
    };
  } catch {
    // intentional-fallback: malformed state is treated as unseen.
    return emptyWhatsNewState();
  }
}

function writeStateFile(resolved: string, state: WhatsNewState): void {
  const payload = JSON.stringify(state, null, 2) + "\n";
  const tmp = assertSafeWhatsNewPath(resolved + ".tmp");
  mkdirSync(path.dirname(resolved), { recursive: true });
  writeFileSync(tmp, payload, { encoding: "utf8", mode: STATE_FILE_MODE });
  renameSync(tmp, resolved);
}
