/**
 * Unknown CLI flags fail closed on every subcommand and on top-level help/version.
 * Checked in-process and through the built dist/bin.js binary.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runCli, type CliIo } from "../src/cli.js";
import { intFlag, parseCommandArgs } from "../src/cliFlags.js";
import { assertCliPath } from "../src/cliHelpers.js";

function makeIo(): { io: CliIo; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { stdout: (t) => out.push(t), stderr: (t) => err.push(t) }, out, err };
}

const root = fileURLToPath(new URL("..", import.meta.url));
const bin = join(root, "dist", "bin.js");

const COMMANDS = [
  "build",
  "check",
  "lookup",
  "search",
  "export",
  "replay",
  "serve",
  "feedback",
  "check-update",
  "whats-new",
  "update",
] as const;

const UNKNOWN_FLAGS = ["--bogus", "-Z", "--unknown=1"] as const;

async function expectUsage(argv: string[]): Promise<string> {
  const h = makeIo();
  expect(await runCli(argv, h.io), argv.join(" ")).toBe(2);
  const err = h.err.join("");
  expect(err.length).toBeGreaterThan(0);
  expect(h.out.join("")).toBe("");
  return err;
}

describe("unknown CLI flags fail closed", () => {
  it("help prints usage and rejects trailing unknown flags", async () => {
    for (const flag of ["--help", "-h", "help"]) {
      const ok = makeIo();
      expect(await runCli([flag], ok.io), flag).toBe(0);
      expect(ok.out.join("")).toContain("Usage: sovereign-rag <command> [options]");
      for (const bad of UNKNOWN_FLAGS) {
        const err = await expectUsage([flag, bad]);
        expect(err).toMatch(/Unknown option/);
      }
    }
  });

  it("--version and -v reject trailing unknown flags", async () => {
    for (const flag of ["--version", "-v"]) {
      const ok = makeIo();
      expect(await runCli([flag], ok.io)).toBe(0);
      for (const bad of UNKNOWN_FLAGS) {
        const err = await expectUsage([flag, bad]);
        expect(err).toContain("Unknown option");
      }
    }
  });

  it("top-level unknown flags exit 2 with a stderr error", async () => {
    for (const bad of UNKNOWN_FLAGS) {
      const err = await expectUsage([bad]);
      expect(err).toContain("Unknown option: " + bad);
    }
  });

  for (const cmd of COMMANDS) {
    it(cmd + " rejects unknown flags, including after --help", async () => {
      for (const bad of UNKNOWN_FLAGS) {
        const err = await expectUsage([cmd, bad]);
        expect(err.toLowerCase()).toMatch(/unknown option/);
        const helpErr = await expectUsage([cmd, "--help", bad]);
        expect(helpErr).toMatch(/Unknown option/);
        const shortHelpErr = await expectUsage([cmd, "-h", bad]);
        expect(shortHelpErr).toMatch(/Unknown option/);
        const jsonHelpErr = await expectUsage([cmd, "--help", "--json", bad]);
        expect(jsonHelpErr).toMatch(/Unknown option/);
      }
    });
  }

  it("rejects unknown flags even when required positionals are present", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sovereign-rag-flags-"));
    try {
      const doc = join(dir, "note.md");
      const bundle = join(dir, "bundle.json");
      writeFileSync(doc, "# Title\n\nAudit reserve text.\n", "utf8");
      const built = makeIo();
      expect(await runCli(["build", doc, "--out", bundle], built.io)).toBe(0);

      expect(await expectUsage(["build", doc, "--bogus"])).toMatch(/Unknown option/);
      expect(await expectUsage(["check", bundle, "--bogus"])).toMatch(/Unknown option/);
      expect(await expectUsage(["lookup", bundle, "doc:note", "-Z"])).toMatch(/Unknown option/);
      expect(await expectUsage(["search", bundle, "audit", "--unknown=1"])).toMatch(/Unknown option/);
      expect(await expectUsage(["export", bundle, "--bogus"])).toMatch(/Unknown option/);
      expect(await expectUsage(["serve", bundle, "--once", "--bogus"])).toMatch(/Unknown option/);
      expect(await expectUsage(["feedback", "--kind", "bug", "--bogus"])).toMatch(/Unknown option/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects a value flag with a missing value", async () => {
    const err = await expectUsage(["build", "note.md", "--issuer"]);
    expect(err).toContain("Missing value for --issuer");
    expect(await expectUsage(["check-update", "--changelog"])).toContain("Missing value for --changelog");
    expect(await expectUsage(["whats-new", "--state"])).toContain("Missing value for --state");
    expect(() => parseCommandArgs("build", ["--out="])).toThrow(/Missing value/);
    expect(() => parseCommandArgs("build", ["note.md", "--", "--out", "x"])).not.toThrow();
    expect(() => parseCommandArgs("nope", [])).toThrow(/Unknown command/);
    expect(() => parseCommandArgs("build", ["--help"])).toThrow(/Unknown option/);
    expect(() => parseCommandArgs("serve", ["bundle.json", "--once=1"])).toThrow(/Unknown option/);
    expect(parseCommandArgs("build", ["--out=bundle.json"]).flags.get("out")).toBe("bundle.json");
    expect(parseCommandArgs("build", ["note.md", "--", "--out", "x"]).positionals).toEqual(["note.md", "--out", "x"]);
    const flags = new Map<string, string>([["limit", "nope"]]);
    expect(() => intFlag(flags, "limit", { fallback: 10, min: 1, max: 100 })).toThrow(/integer/);
    flags.set("limit", "0");
    expect(() => intFlag(flags, "limit", { fallback: 10, min: 1, max: 100 })).toThrow(/integer/);
    expect(() => {
      assertCliPath("");
    }).toThrow(/empty path/);
  });

  it("the built dist/bin.js rejects unknown flags on every entry point", () => {
    if (!existsSync(bin)) return;
    const run = (args: string[]): { status: number | null; stderr: string; stdout: string } => {
      const r = spawnSync(process.execPath, [bin, ...args], { encoding: "utf8" });
      return { status: r.status, stderr: r.stderr, stdout: r.stdout };
    };
    const cases: string[][] = [
      ["--help", "--bogus"],
      ["-h", "-Z"],
      ["help", "--unknown=1"],
      ["--version", "--bogus"],
      ["-v", "-Z"],
      ["--bogus"],
      ["-Z"],
      ["--unknown=1"],
      ["no-such-command"],
      ["check-update", "--changelog"],
      ["whats-new", "--state"],
    ];
    for (const cmd of COMMANDS) {
      cases.push([cmd, "--bogus"], [cmd, "-Z"], [cmd, "--unknown=1"], [cmd, "--help", "--bogus"]);
    }
    for (const args of cases) {
      const result = run(args);
      expect(result.status, args.join(" ")).toBe(2);
      expect(result.stderr.length, args.join(" ")).toBeGreaterThan(0);
      expect(result.stdout, args.join(" ")).toBe("");
    }
    expect(run(["--help"]).status).toBe(0);
    expect(run(["help"]).status).toBe(0);
    expect(run(["--version"]).status).toBe(0);
  });
});
