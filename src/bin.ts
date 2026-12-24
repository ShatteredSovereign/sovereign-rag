#!/usr/bin/env node
/**
 * Executable entrypoint for the `sovereign-rag` CLI binary.
 *
 * @packageDocumentation
 */
import { runCli } from "./cli.js";

const code = await runCli(process.argv.slice(2));
process.exitCode = code;
