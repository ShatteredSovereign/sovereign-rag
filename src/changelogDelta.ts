/**
 * Multi-version changelog delta aggregator for local CHANGELOG.md text and
 * JSON release manifests. Fail-safe: invalid input yields an empty delta.
 *
 * @packageDocumentation
 */

import { compareSemver } from "./checkUpdate.js";
import { normalizeVersion, parseChangelogMarkdown } from "./changelogParse.js";
import type { ChangelogRelease } from "./changelogParse.js";

/** Aggregated notes between two versions, plus per-release metadata. */
export interface ChangelogDelta {
  /** Installed or caller-supplied starting version. */
  readonly currentVersion: string;
  /** Newest version included in the delta. */
  readonly targetVersion: string;
  /** Releases strictly newer than `currentVersion` and at most `targetVersion`. */
  readonly versions: readonly ChangelogRelease[];
  /** Aggregated feature notes. */
  readonly features: readonly string[];
  /** Aggregated bug-fix notes. */
  readonly bugFixes: readonly string[];
  /** Aggregated tax-law notes. */
  readonly taxLawUpdates: readonly string[];
}

/**
 * Aggregate every numbered release strictly greater than `fromVersion` and
 * less than or equal to `toVersion`. Unreleased is ignored. Never throws.
 */
export function computeChangelogDelta(
  source: unknown,
  fromVersion: unknown,
  toVersion?: unknown,
): ChangelogDelta {
  const from = typeof fromVersion === "string" ? fromVersion : "";
  const fromNorm = normalizeVersion(from) ?? "0.0.0";
  const releases = loadReleases(source);
  const to = resolveTarget(releases, fromNorm, toVersion);
  const selected = selectDeltaReleases(releases, fromNorm, to);
  return buildDelta(fromNorm, to, selected);
}

/** Compute a delta from a JSON release manifest. Never throws. */
export function computeManifestDelta(
  manifest: unknown,
  fromVersion: unknown,
  toVersion?: unknown,
): ChangelogDelta {
  return computeChangelogDelta(releasesFromManifest(manifest), fromVersion, toVersion);
}

/** Return true when a delta contains at least one grouped note. */
export function changelogDeltaHasNotes(delta: ChangelogDelta): boolean {
  return delta.features.length + delta.bugFixes.length + delta.taxLawUpdates.length > 0;
}

/** Latest numbered version in a changelog, or `fallback` when none exist. */
export function latestNumberedVersion(source: unknown, fallback: string): string {
  const numbered = loadReleases(source)
    .map((release) => normalizeVersion(release.version))
    .filter((version): version is string => version !== null);
  if (numbered.length === 0) return fallback;
  return numbered.reduce((best, version) => (compareSemver(version, best) > 0 ? version : best), numbered[0] ?? fallback);
}

function loadReleases(source: unknown): ChangelogRelease[] {
  if (typeof source === "string") return parseChangelogMarkdown(source);
  if (Array.isArray(source)) return source.filter(isRelease);
  return [];
}

function isRelease(value: unknown): value is ChangelogRelease {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record["version"] === "string";
}

function resolveTarget(releases: readonly ChangelogRelease[], fromNorm: string, toVersion: unknown): string {
  if (typeof toVersion === "string" && toVersion.trim() !== "") {
    return normalizeVersion(toVersion) ?? toVersion.trim();
  }
  return latestNumberedVersion(releases, fromNorm);
}

function selectDeltaReleases(
  releases: readonly ChangelogRelease[],
  fromNorm: string,
  toNorm: string,
): ChangelogRelease[] {
  const selected = releases.filter((release) => isReleaseInDelta(release, fromNorm, toNorm));
  selected.sort((a, b) => compareSemver(b.version, a.version));
  return selected;
}

function isReleaseInDelta(release: ChangelogRelease, fromNorm: string, toNorm: string): boolean {
  if (release.version.toLowerCase() === "unreleased") return false;
  const version = normalizeVersion(release.version);
  if (version === null) return false;
  return compareSemver(version, fromNorm) > 0 && compareSemver(version, toNorm) <= 0;
}

function buildDelta(from: string, to: string, releases: readonly ChangelogRelease[]): ChangelogDelta {
  return {
    currentVersion: from,
    targetVersion: to,
    versions: releases,
    features: flattenGroup(releases, "features"),
    bugFixes: flattenGroup(releases, "bugFixes"),
    taxLawUpdates: flattenGroup(releases, "taxLawUpdates"),
  };
}

function flattenGroup(releases: readonly ChangelogRelease[], group: ChangelogGroupName): string[] {
  const items: string[] = [];
  for (const release of releases) items.push(...release[group]);
  return items;
}

type ChangelogGroupName = "features" | "bugFixes" | "taxLawUpdates";

function releasesFromManifest(manifest: unknown): ChangelogRelease[] {
  const record = asRecord(manifest);
  if (record === null) return [];
  const rows = Array.isArray(record["versions"]) ? record["versions"] : [manifest];
  const out: ChangelogRelease[] = [];
  for (const row of rows) {
    const parsed = manifestBlock(row);
    if (parsed !== null) out.push(parsed);
  }
  return out;
}

function manifestBlock(raw: unknown): ChangelogRelease | null {
  const record = asRecord(raw);
  if (record === null || typeof record["version"] !== "string") return null;
  return {
    version: record["version"],
    features: stringList(record["features"] ?? record["Features"]),
    bugFixes: stringList(record["bugFixes"] ?? record["bug_fixes"]),
    taxLawUpdates: stringList(record["taxLawUpdates"] ?? record["tax_law_updates"]),
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}
