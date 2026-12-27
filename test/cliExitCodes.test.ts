/**
 * CLI contract: exit codes (0 success, 1 ran but failed, 2 usage error), full help for
 * --help/-h and "<command> --help", and --version/-v, checked in-process and through dist/bin.js.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { EXIT_FAILURE, EXIT_OK, EXIT_USAGE, USAGE, runCli, type CliIo } from "../src/cli.js";

function makeIo(): { io: CliIo; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { stdout: (t) => out.push(t), stderr: (t) => err.push(t) }, out, err };
}

const root = fileURLToPath(new URL("..", import.meta.url));
const bin = join(root, "dist", "bin.js");
const pkgVersion = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string }).version;

describe("CLI exit codes and help", () => {
  it("defines the fleet exit codes", () => {
    expect([EXIT_OK, EXIT_FAILURE, EXIT_USAGE]).toEqual([0, 1, 2]);
  });

  for (const flag of ["--help", "-h"]) {
    it(flag + " prints the full usage on stdout and exits 0", async () => {
      const h = makeIo();
      expect(await runCli([flag], h.io)).toBe(0);
      const text = h.out.join("");
      expect(text).toBe(USAGE);
      for (const cmd of ["build", "check", "lookup", "search", "export", "replay", "serve", "feedback", "check-update", "whats-new", "update"]) {
        expect(text).toContain(cmd);
      }
      expect(text).toContain("Exit codes: 0 success, 1 the command ran but failed, 2 usage error.");
      expect(h.err).toEqual([]);
    });
  }

  for (const cmd of ["build", "check", "lookup", "search", "export", "replay", "serve", "feedback", "check-update", "whats-new", "update"]) {
    it(cmd + " --help and " + cmd + " -h print the full usage and exit 0 without running the command", async () => {
      for (const flag of ["--help", "-h"]) {
        const h = makeIo();
        expect(await runCli([cmd, flag], h.io)).toBe(0);
        expect(h.out.join("")).toBe(USAGE);
        expect(h.err).toEqual([]);
      }
    });
  }

  it("no command prints the usage on stderr and exits 2", async () => {
    const h = makeIo();
    expect(await runCli([], h.io)).toBe(2);
    expect(h.err.join("")).toBe(USAGE);
    expect(h.out).toEqual([]);
  });

  it("an unknown command exits 2 and shows the usage", async () => {
    const h = makeIo();
    expect(await runCli(["frobnicate"], h.io)).toBe(2);
    expect(h.err.join("")).toContain("Unknown command: frobnicate");
    expect(h.err.join("")).toContain("Usage: sovereign-rag <command> [options]");
  });

  it("missing arguments for every command exit 2", async () => {
    for (const cmd of ["build", "lookup", "search", "export", "replay", "check", "serve"]) {
      const h = makeIo();
      expect(await runCli([cmd], h.io), cmd).toBe(2);
      expect(h.err.join("")).toContain("Usage: sovereign-rag " + cmd);
    }
    const h = makeIo();
    expect(await runCli(["lookup", "bundle.json"], h.io)).toBe(2);
    expect(await runCli(["replay", "bundle.json", "snapshot.json"], h.io)).toBe(2);
    const whatsNew = makeIo();
    expect(await runCli(["whats-new"], whatsNew.io)).toBe(2);
    expect(whatsNew.err.join("")).toContain("Usage: sovereign-rag whats-new --state");
  });

  it("a file that cannot be read exits 1, not 2", async () => {
    const h = makeIo();
    expect(await runCli(["check", join(tmpdir(), "sovereign-rag-does-not-exist.json")], h.io)).toBe(1);
    expect(h.err.join("")).toContain("Error:");
  });

  it("a bundle that fails verification exits 1", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sovereign-rag-exit-"));
    try {
      const doc = join(dir, "note.md");
      const bundle = join(dir, "bundle.json");
      writeFileSync(doc, "# Title\n\nAudit reserve text.\n", "utf8");
      const b = makeIo();
      expect(await runCli(["build", doc, "--out", bundle], b.io)).toBe(0);
      const parsed = JSON.parse(readFileSync(bundle, "utf8")) as { graphSha256: string };
      parsed.graphSha256 = "0".repeat(64);
      writeFileSync(bundle, JSON.stringify(parsed), "utf8");
      const c = makeIo();
      expect(await runCli(["check", bundle], c.io)).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  for (const flag of ["--version", "-v"]) {
    it(flag + " prints the version from package.json and exits 0", async () => {
      const h = makeIo();
      expect(await runCli([flag], h.io)).toBe(0);
      expect(h.out.join("")).toBe(pkgVersion + "\n");
    });
  }

  it("the built dist/bin.js returns the same exit codes to the shell", () => {
    if (!existsSync(bin)) return; // dist is built by npm run build; covered again by the pack smoke test
    const run = (args: string[]): { status: number | null; stdout: string } => {
      const r = spawnSync(process.execPath, [bin, ...args], { encoding: "utf8" });
      return { status: r.status, stdout: r.stdout };
    };
    expect(run(["--help"]).status).toBe(0);
    expect(run(["build", "--help"]).stdout).toBe(USAGE);
    expect(run(["-v"]).stdout).toBe(pkgVersion + "\n");
    expect(run(["--version"]).status).toBe(0);
    expect(run([]).status).toBe(2);
    expect(run(["nope"]).status).toBe(2);
    expect(run(["build"]).status).toBe(2);
    expect(run(["whats-new"]).status).toBe(2);
    expect(run(["--bogus"]).status).toBe(2);
    expect(run(["-Z"]).status).toBe(2);
    expect(run(["check", join(tmpdir(), "sovereign-rag-does-not-exist.json")]).status).toBe(1);
  });
});
