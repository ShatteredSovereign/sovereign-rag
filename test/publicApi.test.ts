/**
 * The package entry point exports exactly the documented library surface: no CLI, viewer,
 * update-check or feedback internals.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as api from "../src/index.js";

const EXPECTED_RUNTIME_EXPORTS = [
  "Citation", "Context", "EdgeRecord", "Graph", "MAX_BYTES", "MAX_PAGE", "MAX_ROWS", "NodeRecord", "Scope",
  "buildBundle", "canonicalJsonBytes", "chunkDocument", "ingestMarkdown", "ingestOoxml", "ingestPdf",
  "normalizeExtractorReview", "replayBundleGraph", "searchChunks", "sha256Hex", "tokenize", "verifyBundle",
].sort();

const INTERNAL = [
  "runCli", "CLI_VERSION", "USAGE", "EXIT_OK", "EXIT_FAILURE", "EXIT_USAGE",
  "startViewerServer", "escapeHtml",
  "checkForUpdate", "compareSemver",
  "buildFeedbackUrl", "redactSensitiveText",
];

describe("public API surface", () => {
  it("exports exactly the documented runtime values", () => {
    expect(Object.keys(api).sort()).toEqual(EXPECTED_RUNTIME_EXPORTS);
  });

  it("does not leak CLI, viewer, check-update or feedback internals", () => {
    for (const name of INTERNAL) expect(name in api, name).toBe(false);
  });

  it("src/index.ts uses explicit named exports, not export *", () => {
    const src = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(/export \*/);
  });
});
