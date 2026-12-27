/**
 * Fail-closed CLI flag parsing for `sovereign-rag`.
 *
 * Unknown flags, short options, `--flag=value` on unknown names, and missing
 * values for value flags are usage errors. `--` ends option parsing.
 *
 * @packageDocumentation
 */

/** Parsed CLI flags and positional arguments. */
export interface ParsedArgs {
  /** Key-value flag map (`--flag value` or boolean `"true"`). */
  flags: Map<string, string>;
  /** Positional arguments in order. */
  positionals: string[];
}

/** Allowed value and boolean flags for one CLI command. */
interface CommandFlagSpec {
  /** Flags that require a following value (`--out bundle.json`). */
  readonly valueFlags: readonly string[];
  /** Boolean flags stored as `"true"` (`--once`). */
  readonly boolFlags: readonly string[];
}

/** Inclusive integer bounds for a numeric CLI flag. */
export interface IntFlagBounds {
  /** Value used when the flag is absent. */
  readonly fallback: number;
  /** Inclusive minimum. */
  readonly min: number;
  /** Inclusive maximum. */
  readonly max: number;
}

/** Usage error that must exit with code 2. */
export class CliUsageError extends Error {
  /** Create a usage error with a stderr-ready message. */
  constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

const HELP_TOKENS = new Set(["--help", "-h"]);

/** Per-command allowlists. Help flags are accepted separately by the dispatcher. */
const COMMAND_FLAG_SPECS: ReadonlyMap<string, CommandFlagSpec> = new Map<string, CommandFlagSpec>([
  ["build", { valueFlags: ["issuer", "tenant", "revision", "out"], boolFlags: [] }],
  ["check", { valueFlags: [], boolFlags: [] }],
  ["lookup", { valueFlags: ["limit", "offset"], boolFlags: [] }],
  ["search", { valueFlags: ["limit"], boolFlags: [] }],
  ["export", { valueFlags: ["out"], boolFlags: [] }],
  ["replay", { valueFlags: ["sha256"], boolFlags: [] }],
  ["serve", { valueFlags: ["port", "host"], boolFlags: ["once"] }],
  ["feedback", { valueFlags: ["kind", "title", "summary", "repro"], boolFlags: ["json"] }],
  ["check-update", { valueFlags: ["changelog", "manifest", "from", "to"], boolFlags: ["json", "quiet"] }],
  ["whats-new", { valueFlags: ["state", "changelog", "from"], boolFlags: ["json", "dismiss", "peek"] }],
  ["update", { valueFlags: [], boolFlags: ["json", "dry-run", "quiet"] }],
]);

interface ParseState {
  command: string;
  spec: CommandFlagSpec;
  flags: Map<string, string>;
  positionals: string[];
  args: readonly string[];
  endFlags: boolean;
}

function unknownOption(command: string, token: string): CliUsageError {
  return new CliUsageError(`Unknown option for ${command}: ${token}`);
}

function missingValue(command: string, flag: string): CliUsageError {
  return new CliUsageError(`Missing value for --${flag} on ${command}`);
}

function splitEquals(token: string): { key: string; value: string | undefined } {
  const body = token.slice(2);
  const eq = body.indexOf("=");
  if (eq < 0) return { key: body, value: undefined };
  return { key: body.slice(0, eq), value: body.slice(eq + 1) };
}

function takeValue(state: ParseState, key: string, inline: string | undefined, index: number): { value: string; nextIndex: number } {
  if (inline !== undefined) {
    if (inline.length === 0) throw missingValue(state.command, key);
    return { value: inline, nextIndex: index };
  }
  const next = state.args[index + 1];
  if (next === undefined || next.startsWith("-")) throw missingValue(state.command, key);
  return { value: next, nextIndex: index + 1 };
}

function applyLongFlag(state: ParseState, token: string, index: number): number {
  const { key, value } = splitEquals(token);
  if (HELP_TOKENS.has("--" + key) || key === "help") throw unknownOption(state.command, token);
  if (state.spec.boolFlags.includes(key)) {
    if (value !== undefined) throw unknownOption(state.command, token);
    state.flags.set(key, "true");
    return index;
  }
  if (!state.spec.valueFlags.includes(key)) throw unknownOption(state.command, token);
  const taken = takeValue(state, key, value, index);
  state.flags.set(key, taken.value);
  return taken.nextIndex;
}

function isShortOption(arg: string): boolean {
  return arg.startsWith("-") && arg !== "-";
}

function consumeOptionOrPositional(state: ParseState, arg: string, index: number): number {
  if (arg.startsWith("--")) return applyLongFlag(state, arg, index);
  if (isShortOption(arg)) throw unknownOption(state.command, arg);
  state.positionals.push(arg);
  return index;
}

function consumeArg(state: ParseState, index: number): number {
  const arg = state.args[index] ?? "";
  if (state.endFlags) {
    state.positionals.push(arg);
    return index;
  }
  if (arg === "--") {
    state.endFlags = true;
    return index;
  }
  return consumeOptionOrPositional(state, arg, index);
}

/**
 * Parse arguments for `command` against its allowlist.
 * Throws {@link CliUsageError} for unknown flags, short options, or missing values.
 */
export function parseCommandArgs(command: string, args: readonly string[]): ParsedArgs {
  const spec = COMMAND_FLAG_SPECS.get(command);
  if (spec === undefined) throw new CliUsageError(`Unknown command: ${command}`);
  const state: ParseState = {
    command,
    spec,
    flags: new Map<string, string>(),
    positionals: [],
    args,
    endFlags: false,
  };
  for (let i = 0; i < args.length; i += 1) {
    i = consumeArg(state, i);
  }
  return { flags: state.flags, positionals: state.positionals };
}

/** Return the first trailing token that is not a help flag, if any. */
export function firstUnknownHelpArg(args: readonly string[]): string | undefined {
  return args.find((arg) => !HELP_TOKENS.has(arg));
}

/** True when `token` is a help request token. */
export function isHelpToken(token: string | undefined): boolean {
  return token === "--help" || token === "-h" || token === "help";
}

/** True when `token` is a version request token. */
export function isVersionToken(token: string | undefined): boolean {
  return token === "--version" || token === "-v";
}

/**
 * Parse a base-10 integer flag or return `bounds.fallback`.
 * Throws {@link CliUsageError} when the value is not an integer in range.
 */
export function intFlag(flags: Map<string, string>, name: string, bounds: IntFlagBounds): number {
  if (!flags.has(name)) return bounds.fallback;
  const raw = flags.get(name) ?? "";
  const value = /^-?[0-9]+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isInteger(value) || value < bounds.min || value > bounds.max) {
    throw new CliUsageError(`--${name} must be an integer in [${String(bounds.min)}, ${String(bounds.max)}]`);
  }
  return value;
}
