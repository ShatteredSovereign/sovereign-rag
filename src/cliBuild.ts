/**
 * CLI `build` input expansion, binary skipping, and summary / JSON emission.
 *
 * @packageDocumentation
 */

import { lstatSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildBundle } from "./bundle.js";
import {
  detectBinaryFormat,
  formatBinarySkipHint,
  mixedFolderHint,
  skippedBinaryRecord,
  type SkippedBinaryFile,
} from "./binaryDetect.js";
import { assertCliPath, parseCommandArgs, loadInputDocumentFromBytes, readBoundedFile } from "./cliHelpers.js";
import type { IngestedDocument, RagBundle } from "./types.js";

const EXIT_OK = 0;
const EXIT_FAILURE = 1;
const EXIT_USAGE = 2;
const MAX_BUILD_FILES = 4096;
const MAX_WALK_DEPTH = 32;

/** Stdout / stderr writers used by the build command. */
export interface BuildIo {
  /** Standard output writer. */
  stdout: (text: string) => void;
  /** Standard error writer. */
  stderr: (text: string) => void;
}

/** Documents accepted for indexing and binary files skipped during `build`. */
interface LoadedBuildInputs {
  docs: IngestedDocument[];
  skipped: SkippedBinaryFile[];
}

function refuseSymlink(filePath: string): void {
  assertCliPath(filePath);
  if (lstatSync(filePath).isSymbolicLink()) {
    throw new Error(`refusing symlinked input file: ${filePath}`);
  }
}

function walkDirectory(dirPath: string, depth: number, files: string[]): void {
  if (depth > MAX_WALK_DEPTH) {
    throw new Error(`directory ${dirPath} exceeds maximum walk depth of ${String(MAX_WALK_DEPTH)}`);
  }
  const entries = readdirSync(dirPath, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const child = join(dirPath, entry.name);
    refuseSymlink(child);
    if (entry.isDirectory()) {
      walkDirectory(child, depth + 1, files);
      continue;
    }
    if (!entry.isFile()) {
      throw new Error(`file ${child} is not a regular file`);
    }
    files.push(child);
  }
}

function expandOneInput(inputPath: string, files: string[]): void {
  refuseSymlink(inputPath);
  const st = lstatSync(inputPath);
  if (st.isDirectory()) {
    walkDirectory(inputPath, 1, files);
    return;
  }
  if (!st.isFile()) {
    throw new Error(`file ${inputPath} is not a regular file`);
  }
  files.push(inputPath);
}

/** Expand file and directory arguments into a deterministic list of regular files. */
export function expandBuildInputs(positionals: readonly string[]): string[] {
  const files: string[] = [];
  for (const inputPath of positionals) {
    expandOneInput(inputPath, files);
  }
  if (files.length > MAX_BUILD_FILES) {
    throw new Error(`build input exceeds maximum of ${String(MAX_BUILD_FILES)} files`);
  }
  return files;
}

function classifyFile(
  filePath: string,
  issuer: string,
  tenant: string,
  loaded: LoadedBuildInputs,
): void {
  const raw = readBoundedFile(filePath);
  const detection = detectBinaryFormat(raw, filePath);
  if (detection !== null) {
    loaded.skipped.push(skippedBinaryRecord(filePath, detection));
    return;
  }
  loaded.docs.push(loadInputDocumentFromBytes(filePath, raw, issuer, tenant));
}

/** Load indexable documents and collect skipped binary files. */
export function loadBuildInputs(
  filePaths: readonly string[],
  issuer: string,
  tenant: string,
): LoadedBuildInputs {
  const loaded: LoadedBuildInputs = { docs: [], skipped: [] };
  for (const filePath of filePaths) {
    classifyFile(filePath, issuer, tenant, loaded);
  }
  return loaded;
}

function emitSkipDiagnostics(skipped: readonly SkippedBinaryFile[], io: BuildIo): void {
  for (const item of skipped) {
    io.stderr(formatBinarySkipHint(item.path, item) + "\n");
  }
  const mixed = mixedFolderHint(skipped);
  if (mixed !== null) io.stderr(mixed + "\n");
  if (skipped.length > 0) {
    io.stderr(JSON.stringify({ skippedBinaryFiles: skipped }) + "\n");
  }
}

function bundleJson(bundle: RagBundle, skipped: readonly SkippedBinaryFile[]): string {
  if (skipped.length === 0) return JSON.stringify(bundle, null, 2) + "\n";
  return JSON.stringify({ ...bundle, skippedBinaryFiles: skipped }, null, 2) + "\n";
}

function writeBuildOutput(
  bundle: RagBundle,
  skipped: readonly SkippedBinaryFile[],
  outPath: string | undefined,
  io: BuildIo,
): void {
  const json = bundleJson(bundle, skipped);
  if (!outPath) {
    io.stdout(json);
    return;
  }
  assertCliPath(outPath);
  writeFileSync(outPath, json, "utf8");
  io.stdout(
    `Built bundle (${String(bundle.documents.length)} docs, ${String(bundle.chunks.length)} chunks, sha256=${bundle.graphSha256}) -> ${outPath}\n`,
  );
  if (skipped.length > 0) {
    io.stdout("skippedBinaryFiles: " + JSON.stringify(skipped) + "\n");
  }
}

function failAllBinary(skipped: readonly SkippedBinaryFile[], io: BuildIo): number {
  emitSkipDiagnostics(skipped, io);
  io.stderr("Error: no indexable text documents; all input files were skipped as binary.\n");
  io.stdout(JSON.stringify({ skippedBinaryFiles: skipped }, null, 2) + "\n");
  return EXIT_FAILURE;
}

function failNoDocuments(io: BuildIo): number {
  io.stderr("Error: no indexable text documents in the build input.\n");
  return EXIT_FAILURE;
}

/** Run `sovereign-rag build` with binary skipping and directory expansion. */
export function runBuildCommand(args: readonly string[], io: BuildIo): number {
  const { flags, positionals } = parseCommandArgs("build", args);
  const issuer = flags.get("issuer") ?? "local";
  const tenant = flags.get("tenant") ?? "default";
  const revision = flags.get("revision") ?? "r1";
  const outPath = flags.get("out");
  if (positionals.length === 0) {
    io.stderr(
      "Usage: sovereign-rag build <file-or-dir...> [--issuer X] [--tenant Y] [--revision R] [--out bundle.json]\n",
    );
    return EXIT_USAGE;
  }
  const files = expandBuildInputs(positionals);
  const loaded = loadBuildInputs(files, issuer, tenant);
  if (loaded.docs.length === 0 && loaded.skipped.length > 0) {
    return failAllBinary(loaded.skipped, io);
  }
  if (loaded.docs.length === 0) return failNoDocuments(io);
  const bundle = buildBundle(loaded.docs, { issuer, tenant, revision });
  emitSkipDiagnostics(loaded.skipped, io);
  writeBuildOutput(bundle, loaded.skipped, outPath, io);
  return EXIT_OK;
}
