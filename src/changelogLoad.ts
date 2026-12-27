/**
 * Load a local CHANGELOG.md or JSON manifest for manual update checks.
 * Zero network calls. Symlinked files are refused.
 *
 * @packageDocumentation
 */

import { closeSync, constants as fsConstants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MAX_CHANGELOG_BYTES = 1_048_576;
const MAX_ROOT_WALK = 6;

/** Error thrown when a local changelog or manifest cannot be read. */
export class ChangelogLoadError extends Error {
  /** Create a load error with a stderr-ready message. */
  constructor(message: string) {
    super(message);
    this.name = "ChangelogLoadError";
  }
}

/**
 * Read CHANGELOG.md from the running package root, then the working directory.
 * Throws {@link ChangelogLoadError} when no readable changelog is found.
 */
export function readLocalChangelogMarkdown(scriptPath: string | undefined, cwd: string): string {
  for (const root of candidateChangelogRoots(scriptPath, cwd)) {
    const text = tryReadSafeFile(path.join(root, "CHANGELOG.md"));
    if (text !== null) return text;
  }
  throw new ChangelogLoadError("Unable to read local CHANGELOG.md");
}

/** Read a user-specified changelog or manifest file. Refuses symlinks. */
export function readSafeLocalFile(filePath: string): string {
  const text = tryReadSafeFile(filePath);
  if (text === null) throw new ChangelogLoadError(`Unable to read local update file: ${filePath}`);
  return text;
}

function candidateChangelogRoots(scriptPath: string | undefined, cwd: string): string[] {
  const roots: string[] = [];
  const packageRoot = findPackageRoot(scriptPath);
  if (packageRoot !== null) roots.push(packageRoot);
  const resolvedCwd = path.resolve(cwd);
  if (cwd.trim() !== "" && !roots.includes(resolvedCwd)) roots.push(resolvedCwd);
  return roots;
}

function findPackageRoot(scriptPath: string | undefined): string | null {
  const start = scriptPath !== undefined && scriptPath.trim() !== "" ? scriptPath : fileURLToPath(import.meta.url);
  let dir = path.dirname(path.resolve(start));
  for (let i = 0; i < MAX_ROOT_WALK; i += 1) {
    if (tryReadSafeFile(path.join(dir, "package.json")) !== null) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

function tryReadSafeFile(filePath: string): string | null {
  try {
    const stat = lstatSync(filePath);
    if (stat.isSymbolicLink()) {
      throw new ChangelogLoadError(`refusing symlinked update file: ${filePath}`);
    }
    if (!stat.isFile() || stat.size > MAX_CHANGELOG_BYTES) return null;
    return readBoundedUtf8(filePath, MAX_CHANGELOG_BYTES);
  } catch (err) {
    if (err instanceof ChangelogLoadError) throw err;
    return null;
  }
}

function readBoundedUtf8(filePath: string, maxBytes: number): string | null {
  const noFollow = typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0;
  const fd = openSync(filePath, fsConstants.O_RDONLY | noFollow);
  try {
    return readFdUtf8(fd, maxBytes);
  } finally {
    closeSync(fd);
  }
}

function readFdUtf8(fd: number, maxBytes: number): string | null {
  const st = fstatSync(fd);
  if (!st.isFile() || st.size > maxBytes) return null;
  const buffer = Buffer.alloc(st.size);
  const bytesRead = st.size === 0 ? 0 : readSync(fd, buffer, 0, st.size, 0);
  return buffer.subarray(0, bytesRead).toString("utf8");
}
