/**
 * Keep-a-Changelog parser for Sovereign Suite release notes.
 * Fail-safe: malformed or empty input yields an empty list and never throws.
 *
 * @packageDocumentation
 */

/** Grouped changelog buckets used by the What's New aggregator. */
export type ChangelogGroup = "features" | "bugFixes" | "taxLawUpdates";

/** One parsed release, with notes already mapped into the three standard groups. */
export interface ChangelogRelease {
  /** Version tag, or `Unreleased`. */
  readonly version: string;
  /** Feature notes. */
  readonly features: readonly string[];
  /** Bug-fix notes. */
  readonly bugFixes: readonly string[];
  /** Tax-law / statutory notes. */
  readonly taxLawUpdates: readonly string[];
}

interface MutableRelease {
  version: string;
  features: string[];
  bugFixes: string[];
  taxLawUpdates: string[];
}

interface ParseState {
  readonly releases: MutableRelease[];
  current: MutableRelease | null;
  group: ChangelogGroup | null;
}

const VERSION_HEADER = /^##\s+\[?v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?|Unreleased)\]?/i;
const SECTION_HEADER = /^###\s+(.+?)\s*$/;
const BULLET = /^\s*[-*+]\s+(.+?)\s*$/;
const SEMVER_CORE = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;
const MAX_CHANGELOG_CHARS = 1_048_576;

const SECTION_GROUPS: Readonly<Record<string, ChangelogGroup>> = {
  added: "features",
  features: "features",
  "new features": "features",
  "new feature": "features",
  changed: "features",
  breaking: "features",
  "breaking changes": "features",
  fixed: "bugFixes",
  "bug fixes": "bugFixes",
  "bug fix": "bugFixes",
  "tax-law updates": "taxLawUpdates",
  "tax law updates": "taxLawUpdates",
  "statutory updates": "taxLawUpdates",
};

/**
 * Normalize a version or tag to `major.minor.patch` with an optional pre-release.
 * Returns `null` when the value is missing or not semver-shaped.
 */
export function normalizeVersion(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const match = SEMVER_CORE.exec(raw.trim());
  return match?.[1] ?? null;
}

/**
 * Parse Keep a Changelog markdown into release records.
 * Unreleased sections are kept with version `Unreleased`. Never throws.
 */
export function parseChangelogMarkdown(markdown: unknown): ChangelogRelease[] {
  if (typeof markdown !== "string" || markdown.trim() === "") return [];
  const text = markdown.length > MAX_CHANGELOG_CHARS ? markdown.slice(0, MAX_CHANGELOG_CHARS) : markdown;
  const state: ParseState = { releases: [], current: null, group: null };
  for (const rawLine of text.split(/\r?\n/)) consumeChangelogLine(state, rawLine);
  if (state.current !== null) state.releases.push(state.current);
  return state.releases.map(freezeRelease);
}

function consumeChangelogLine(state: ParseState, rawLine: string): void {
  const line = rawLine.replace(/\s+$/, "");
  if (startReleaseIfHeader(state, line)) return;
  if (state.current === null) return;
  if (applySectionHeader(state, line)) return;
  appendBullet(state.current, state.group, line);
}

function startReleaseIfHeader(state: ParseState, line: string): boolean {
  const match = VERSION_HEADER.exec(line);
  if (match === null || match[1] === undefined) return false;
  if (state.current !== null) state.releases.push(state.current);
  const version = match[1].toLowerCase() === "unreleased" ? "Unreleased" : match[1];
  state.current = emptyMutable(version);
  state.group = null;
  return true;
}

function applySectionHeader(state: ParseState, line: string): boolean {
  const match = SECTION_HEADER.exec(line);
  if (match === null || match[1] === undefined) return false;
  state.group = SECTION_GROUPS[normalizeSectionTitle(match[1])] ?? null;
  return true;
}

function normalizeSectionTitle(title: string): string {
  return title.trim().toLowerCase().replace(/[:#]+$/g, "").trim();
}

function appendBullet(current: MutableRelease, group: ChangelogGroup | null, line: string): void {
  if (group === null) return;
  const match = BULLET.exec(line);
  if (match === null || match[1] === undefined) return;
  const item = match[1].trim();
  if (item === "") return;
  current[group].push(item);
}

function emptyMutable(version: string): MutableRelease {
  return { version, features: [], bugFixes: [], taxLawUpdates: [] };
}

function freezeRelease(entry: MutableRelease): ChangelogRelease {
  return {
    version: entry.version,
    features: entry.features,
    bugFixes: entry.bugFixes,
    taxLawUpdates: entry.taxLawUpdates,
  };
}
