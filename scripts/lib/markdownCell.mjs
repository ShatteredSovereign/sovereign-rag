/**
 * Escape a value so it stays inside one Markdown table cell.
 *
 * Backslashes are escaped before pipes: escaping only pipes would leave an input
 * backslash able to cancel the added escape (for example "\|" would render as a
 * literal backslash followed by a cell separator).
 */
export function escapeMarkdownCell(value) {
  return String(value).replace(/[\\|]/g, "\\$&");
}
