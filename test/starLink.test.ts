/**
 * Star on GitHub link: shown only in interactive, non-CI `--help` and `feedback` output.
 * CI, piped/non-TTY, `--json`, usage errors and every other command stay free of it.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { USAGE, runCli, type CliIo } from "../src/cli.js";
import { REPO_URL, renderUsage, showInteractiveFooter } from "../src/cliFooter.js";

const STAR = "Star on GitHub: " + REPO_URL;
const FEEDBACK_LINK = "Send feedback:  sovereign-rag feedback  (" + REPO_URL + "/issues/new/choose)";

interface Mode {
  isInteractive?: boolean;
  isCi?: boolean;
}

function makeIo(mode: Mode): { io: CliIo; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { stdout: (t) => out.push(t), stderr: (t) => err.push(t), ...mode }, out, err };
}

const INTERACTIVE: Mode = { isInteractive: true, isCi: false };
const SILENT_MODES: ReadonlyArray<[string, Mode]> = [
  ["no terminal info (library default)", {}],
  ["piped / non-TTY", { isInteractive: false, isCi: false }],
  ["CI on a TTY", { isInteractive: true, isCi: true }],
  ["CI piped", { isInteractive: false, isCi: true }],
];

describe("Star on GitHub link", () => {
  it("points at the sovereign-rag repository", () => {
    expect(REPO_URL).toBe("https://github.com/ShatteredSovereign/sovereign-rag");
  });

  it("showInteractiveFooter requires an interactive terminal, no CI and no --json", () => {
    expect(showInteractiveFooter(makeIo(INTERACTIVE).io)).toBe(true);
    expect(showInteractiveFooter(makeIo(INTERACTIVE).io, true)).toBe(false);
    for (const [, mode] of SILENT_MODES) expect(showInteractiveFooter(makeIo(mode).io)).toBe(false);
  });

  it("renderUsage appends the suite-style Star + Feedback footer only when asked", () => {
    expect(renderUsage(USAGE, false)).toBe(USAGE);
    expect(renderUsage(USAGE, true)).toBe(USAGE + "\n" + STAR + "\n" + FEEDBACK_LINK + "\n");
    expect(USAGE).not.toContain("Star on GitHub");
  });

  for (const args of [["--help"], ["-h"], ["build", "--help"], ["feedback", "-h"]]) {
    it(args.join(" ") + " shows Star and Feedback links on an interactive terminal", async () => {
      const h = makeIo(INTERACTIVE);
      expect(await runCli(args, h.io)).toBe(0);
      expect(h.out.join("")).toBe(renderUsage(USAGE, true));
      expect(h.out.join("")).toContain(STAR);
    });

    for (const [label, mode] of SILENT_MODES) {
      it(args.join(" ") + " has no Star link when " + label, async () => {
        const h = makeIo(mode);
        expect(await runCli(args, h.io)).toBe(0);
        expect(h.out.join("")).toBe(USAGE);
      });
    }

    it(args.join(" ") + " has no Star link with --json even on an interactive terminal", async () => {
      const h = makeIo(INTERACTIVE);
      expect(await runCli([...args, "--json"], h.io)).toBe(0);
      expect(h.out.join("")).toBe(USAGE);
    });
  }

  it("interactive feedback prints the issue URL followed by the Star link", async () => {
    const h = makeIo(INTERACTIVE);
    expect(await runCli(["feedback", "--kind", "feature", "--title", "Add CSV"], h.io)).toBe(0);
    const lines = h.out.join("").trimEnd().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("template=feature_request.yml");
    expect(lines[1]).toBe(STAR);
  });

  for (const [label, mode] of SILENT_MODES) {
    it("feedback prints only the issue URL when " + label, async () => {
      const h = makeIo(mode);
      expect(await runCli(["feedback"], h.io)).toBe(0);
      expect(h.out.join("").trimEnd().split("\n")).toHaveLength(1);
      expect(h.out.join("")).not.toContain("Star on GitHub");
    });
  }

  it("feedback --json prints only the issue URL even on an interactive terminal", async () => {
    const h = makeIo(INTERACTIVE);
    expect(await runCli(["feedback", "--json"], h.io)).toBe(0);
    expect(h.out.join("").trimEnd().split("\n")).toHaveLength(1);
  });

  it("usage errors and check-update --json never carry the Star link, even interactively", async () => {
    const noCmd = makeIo(INTERACTIVE);
    expect(await runCli([], noCmd.io)).toBe(2);
    expect(noCmd.err.join("")).toBe(USAGE);
    const unknown = makeIo(INTERACTIVE);
    expect(await runCli(["nope"], unknown.io)).toBe(2);
    expect(unknown.err.join("")).not.toContain("Star on GitHub");
    const missing = makeIo(INTERACTIVE);
    expect(await runCli(["build"], missing.io)).toBe(2);
    expect(missing.err.join("") + missing.out.join("")).not.toContain("Star on GitHub");
    const version = makeIo(INTERACTIVE);
    expect(await runCli(["--version"], version.io)).toBe(0);
    expect(version.out.join("")).not.toContain("Star on GitHub");
    const notes = makeIo(INTERACTIVE);
    expect(await runCli(["check-update", "--json"], notes.io)).toBe(0);
    expect(notes.out.join("") + notes.err.join("")).not.toContain("Star on GitHub");
  });

  describe("through the built dist/bin.js", () => {
    const bin = join(fileURLToPath(new URL("..", import.meta.url)), "dist", "bin.js");
    const run = (args: string[], env: Record<string, string>): string => {
      const r = spawnSync(process.execPath, [bin, ...args], { encoding: "utf8", env: { ...process.env, ...env } });
      return r.stdout + r.stderr;
    };

    it("piped runs (CI unset or set) print no Star link for --help or feedback", () => {
      if (!existsSync(bin)) return; // dist is built by npm run build
      for (const ci of ["", "true"]) {
        expect(run(["--help"], { CI: ci })).not.toContain("Star on GitHub");
        expect(run(["feedback"], { CI: ci })).not.toContain("Star on GitHub");
      }
    });
  });
});
