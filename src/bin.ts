#!/usr/bin/env node
/**
 * Executable entrypoint for the `sovereign-rag` CLI binary.
 *
 * @packageDocumentation
 */
import { CLI_VERSION, runCli } from "./cli.js";
import { buildAgeHintLine, TOOL_RELEASE_DATE } from "./updateNotice.js";

const ci = process.env["CI"];
const isCi = Boolean(ci && ci !== "false" && ci !== "0");
const argv = process.argv.slice(2);

const code = await runCli(argv, {
  stdout: (t: string) => process.stdout.write(t),
  stderr: (t: string) => process.stderr.write(t),
  isInteractive: process.stdout.isTTY && !isCi,
  isCi,
  ...(process.argv[1] !== undefined ? { scriptPath: process.argv[1] } : {}),
  env: process.env,
  cwd: process.cwd(),
});

const ageHint = buildAgeHintLine({
  toolName: "sovereign-rag",
  version: CLI_VERSION,
  releaseDate: TOOL_RELEASE_DATE,
  now: new Date(),
  isStderrTty: process.stderr.isTTY,
  argv,
  env: process.env,
});
if (ageHint !== null) process.stderr.write(ageHint + "\n");

process.exitCode = code;
