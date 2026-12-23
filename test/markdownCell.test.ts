import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { escapeMarkdownCell } from "../scripts/lib/markdownCell.mjs";

/** Split a Markdown table row on unescaped pipes, treating a backslash as escaping the next char. */
function splitCells(row: string): string[] {
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < row.length; i++) {
    const ch = row.charAt(i);
    if (ch === "\\") {
      cur += ch + row.charAt(i + 1);
      i++;
    } else if (ch === "|") {
      cells.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells;
}

describe("escapeMarkdownCell (benchmark report table cells)", () => {
  it("escapes pipes", () => {
    expect(escapeMarkdownCell("a|b")).toBe("a\\|b");
  });

  it("escapes backslashes before pipes so a backslash cannot cancel the pipe escape", () => {
    expect(escapeMarkdownCell("a\\|b")).toBe("a\\\\\\|b");
    expect(escapeMarkdownCell("trailing\\")).toBe("trailing\\\\");
  });

  it("leaves ordinary text unchanged and stringifies non-strings", () => {
    expect(escapeMarkdownCell("rejected, exit 1")).toBe("rejected, exit 1");
    expect(escapeMarkdownCell(42)).toBe("42");
  });

  it.each(["a|b", "a\\|b", "\\\\|", "|", "\\", "x\\", "plain"])(
    "keeps %j inside a single table cell",
    (value) => {
      const row = "| case | " + escapeMarkdownCell(value) + " |";
      // Leading and trailing separators give 4 pieces: "", case, value, "".
      expect(splitCells(row)).toHaveLength(4);
    },
  );

  it("shows the old pipe-only escape let a backslash-pipe break out of the cell", () => {
    const old = "a\\|b".replace(/\|/g, "\\|");
    expect(splitCells("| case | " + old + " |").length).toBeGreaterThan(4);
  });

  it("is what scripts/bench.mjs uses for the hostile-input table", () => {
    const bench = readFileSync(new URL("../scripts/bench.mjs", import.meta.url), "utf8");
    expect(bench).toContain("escapeMarkdownCell(h.result)");
    expect(bench).not.toMatch(/replace\(\/\\\|\/g/);
  });
});
