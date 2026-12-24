#!/usr/bin/env node
/**
 * Executable entrypoint for the `sovereign-rag` CLI binary.
 *
 * @packageDocumentation
 */
import { runCli } from "./cli.js";

const ci = process.env["CI"];
const isCi = Boolean(ci && ci !== "false" && ci !== "0");

const code = await runCli(process.argv.slice(2), {
  stdout: (t: string) => process.stdout.write(t),
  stderr: (t: string) => process.stderr.write(t),
  isInteractive: process.stdout.isTTY && !isCi,
  isCi,
});
process.exitCode = code;
