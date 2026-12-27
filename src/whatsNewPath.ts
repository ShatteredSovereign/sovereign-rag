/**
 * Fail-closed path guard for What's New state files.
 * Symlinks, vault/secret directories, and file-as-parent paths are refused
 * on POSIX and Windows.
 *
 * @packageDocumentation
 */

import { lstatSync } from "node:fs";
import type { Stats } from "node:fs";
import path from "node:path";

/** Error thrown when a What's New state path is refused. */
export class WhatsNewPathError extends Error {
  /** Create a path-guard error with a stderr-ready message. */
  constructor(message: string) {
    super(message);
    this.name = "WhatsNewPathError";
  }
}

const FORBIDDEN_SEGMENTS = new Set([
  ".vault",
  "vault",
  "vaults",
  "sovereign-vault",
  ".sovereign-vault",
  "secret",
  "secrets",
  ".secrets",
  "credentials",
  ".env",
  ".ssh",
]);

/**
 * Resolve and refuse unsafe What's New state paths.
 * Throws {@link WhatsNewPathError} with a clear message.
 */
export function assertSafeWhatsNewPath(filePath: string): string {
  if (filePath.trim() === "") throw new WhatsNewPathError("What's New state path must not be empty");
  if (filePath.includes("\0")) throw new WhatsNewPathError("What's New state path contains a NUL byte");
  refuseForbiddenSegments(filePath);
  const resolved = path.resolve(filePath);
  refuseForbiddenSegments(resolved);
  refuseSymlinkAndFileParents(resolved);
  return resolved;
}

/**
 * True when `left` and `right` name the same path, using case-insensitive
 * comparison on Windows drive letters and path segments.
 */
export function pathsEqual(left: string, right: string): boolean {
  if (process.platform === "win32") return left.toLowerCase() === right.toLowerCase();
  return left === right;
}

function refuseForbiddenSegments(raw: string): void {
  for (const segment of splitSegments(raw)) {
    const lowered = segment.toLowerCase();
    if (FORBIDDEN_SEGMENTS.has(lowered) || lowered.startsWith(".env.")) {
      throw new WhatsNewPathError(`What's New state refuses vault or secret path: ${raw}`);
    }
  }
}

function splitSegments(raw: string): string[] {
  return raw.split(/[\\/]+/).filter((part) => part.length > 0 && part !== ".");
}

function refuseSymlinkAndFileParents(resolved: string): void {
  walkExistingParents(path.dirname(resolved));
  refuseUnsafeExistingPath(resolved);
}

function walkExistingParents(start: string): void {
  let current = start;
  for (;;) {
    const next = nextParentOrStop(current);
    if (next === null) return;
    current = next;
  }
}

function nextParentOrStop(current: string): string | null {
  const kind = ancestorKind(current);
  if (kind === "file") {
    throw new WhatsNewPathError(`What's New state path parent is not a directory: ${current}`);
  }
  if (kind === "symlink") {
    throw new WhatsNewPathError(`What's New state refuses symlinked path: ${current}`);
  }
  if (kind === "dir") return null;
  return missingParentOrStop(current);
}

function missingParentOrStop(current: string): string | null {
  const parent = path.dirname(current);
  return pathsEqual(parent, current) ? null : parent;
}

function refuseUnsafeExistingPath(resolved: string): void {
  const stat = statIfPresent(resolved);
  if (stat === null) return;
  if (stat.isSymbolicLink()) {
    throw new WhatsNewPathError(`What's New state refuses symlinked path: ${resolved}`);
  }
  if (!stat.isFile()) {
    throw new WhatsNewPathError(`What's New state path is not a file: ${resolved}`);
  }
}

function statIfPresent(resolved: string): Stats | null {
  try {
    return lstatSync(resolved);
  } catch (err) {
    if (!isAbsent(err)) throw err;
    return null;
  }
}

type AncestorKind = "missing" | "file" | "dir" | "symlink";

function ancestorKind(current: string): AncestorKind {
  const stat = statIfPresent(current);
  if (stat === null) return "missing";
  if (stat.isSymbolicLink()) return "symlink";
  if (stat.isDirectory()) return "dir";
  return "file";
}

function isAbsent(err: unknown): boolean {
  if (typeof err !== "object" || err === null || !("code" in err)) return false;
  return err.code === "ENOENT" || err.code === "ENOTDIR";
}

/**
 * POSIX-only synthetic check used by tests: refuse vault segments on a
 * slash-separated path without touching the host filesystem.
 */
export function posixPathHasForbiddenSegment(posixPath: string): boolean {
  return path.posix
    .normalize(posixPath)
    .split("/")
    .some((part) => FORBIDDEN_SEGMENTS.has(part.toLowerCase()));
}
