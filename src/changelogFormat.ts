/**
 * Format a changelog delta as a concise What's New report grouped by
 * Features, Bug fixes, and Tax-law updates.
 *
 * @packageDocumentation
 */

import type { ChangelogDelta } from "./changelogDelta.js";
import { changelogDeltaHasNotes } from "./changelogDelta.js";
import { normalizeVersion } from "./changelogParse.js";

const GROUP_TITLES = [
  ["features", "Features"],
  ["bugFixes", "Bug fixes"],
  ["taxLawUpdates", "Tax-law updates"],
] as const;

/**
 * Render a What's New report for `delta` as plain text.
 * Never throws.
 */
export function formatChangelogDelta(delta: ChangelogDelta): string {
  const lines = [
    `What's New (${displayVersion(delta.currentVersion)} -> ${displayVersion(delta.targetVersion)})`,
    "",
  ];
  if (!changelogDeltaHasNotes(delta)) {
    lines.push("No documented changes in this range.");
    return lines.join("\n") + "\n";
  }
  appendTextGroups(lines, delta);
  return lines.join("\n") + "\n";
}

function appendTextGroups(lines: string[], delta: ChangelogDelta): void {
  for (const [key, title] of GROUP_TITLES) {
    const items = delta[key];
    lines.push(title);
    if (items.length === 0) lines.push("- None");
    for (const item of items) lines.push(`- ${item}`);
    lines.push("");
  }
  if (lines[lines.length - 1] === "") lines.pop();
}

function displayVersion(raw: string): string {
  const normalized = normalizeVersion(raw);
  return normalized === null ? raw : `v${normalized}`;
}
