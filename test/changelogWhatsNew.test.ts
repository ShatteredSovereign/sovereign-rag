/**
 * Local changelog delta, dismissible What's New state, and fail-closed path guards.
 * Cross-platform: native separators, no chmod, Windows-style vault segments, file-as-parent.
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { computeChangelogDelta, computeManifestDelta, latestNumberedVersion } from "../src/changelogDelta.js";
import { formatChangelogDelta } from "../src/changelogFormat.js";
import { ChangelogLoadError, readLocalChangelogMarkdown, readSafeLocalFile } from "../src/changelogLoad.js";
import { normalizeVersion, parseChangelogMarkdown } from "../src/changelogParse.js";
import { runCli, type CliIo } from "../src/cli.js";
import { handleLocalCheckUpdate } from "../src/localCheckUpdate.js";
import { handleWhatsNewCommand } from "../src/whatsNewCli.js";
import {
  assertSafeWhatsNewPath,
  pathsEqual,
  posixPathHasForbiddenSegment,
  WhatsNewPathError,
} from "../src/whatsNewPath.js";
import {
  dismissWhatsNew,
  emptyWhatsNewState,
  loadWhatsNewState,
  markVersionSeen,
  shouldShowWhatsNew,
} from "../src/whatsNewState.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const bin = join(root, "dist", "bin.js");
const dirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sovereign-rag-notes-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

function makeIo(extra: Partial<CliIo> = {}): { io: CliIo; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      stdout: (t) => out.push(t),
      stderr: (t) => err.push(t),
      cwd: root,
      scriptPath: join(root, "src", "cli.ts"),
      ...extra,
    },
  };
}

const SAMPLE = `# Changelog

## [Unreleased]
### Features
- Hidden unreleased note

## [0.3.0] - 2026-12-26
### Features
- New cited export
### Bug fixes
- Refuse hostile flags
### Tax-law updates
- None. This package does not ship tax-law packs.

## [0.2.0] - 2026-12-24
### Added
- Age hint
### Fixed
- PDF review flag
`;

describe("changelog parse and multi-version delta", () => {
  it("maps Keep-a-Changelog sections into Features, Bug fixes, and Tax-law updates", () => {
    expect(normalizeVersion(1)).toBeNull();
    expect(normalizeVersion("v0.2.0")).toBe("0.2.0");
    expect(parseChangelogMarkdown("")).toEqual([]);
    expect(parseChangelogMarkdown(12)).toEqual([]);
    const releases = parseChangelogMarkdown(SAMPLE);
    expect(releases.map((r) => r.version)).toEqual(["Unreleased", "0.3.0", "0.2.0"]);
    expect(releases[1]?.features).toEqual(["New cited export"]);
    expect(releases[1]?.bugFixes).toEqual(["Refuse hostile flags"]);
    expect(releases[2]?.features).toEqual(["Age hint"]);
    expect(releases[2]?.bugFixes).toEqual(["PDF review flag"]);
  });

  it("aggregates every numbered release newer than from and ignores Unreleased", () => {
    const delta = computeChangelogDelta(SAMPLE, "0.1.0", "0.3.0");
    expect(delta.versions.map((r) => r.version)).toEqual(["0.3.0", "0.2.0"]);
    expect(delta.features).toEqual(["New cited export", "Age hint"]);
    expect(delta.bugFixes).toEqual(["Refuse hostile flags", "PDF review flag"]);
    expect(delta.taxLawUpdates[0]).toContain("does not ship tax-law packs");
    expect(computeChangelogDelta(SAMPLE, "0.3.0").versions).toEqual([]);
    expect(computeChangelogDelta(SAMPLE, 1, "not-semver").targetVersion).toBe("not-semver");
    expect(computeChangelogDelta("## [nightly]\n### Features\n- skip\n", "0.1.0", "0.3.0").versions).toEqual([]);
    expect(latestNumberedVersion("no versions", "0.2.0")).toBe("0.2.0");
    expect(latestNumberedVersion([{ version: "0.1.0" }, { version: "0.3.0" }, { nope: true }], "0.0.0")).toBe("0.3.0");
    expect(computeChangelogDelta([{ version: "0.2.0", features: ["x"], bugFixes: [], taxLawUpdates: [] }], "0.1.0").features).toEqual(["x"]);
    expect(computeChangelogDelta(null, "0.1.0").versions).toEqual([]);
  });

  it("reads JSON manifests and formats grouped What's New text", () => {
    const manifest = {
      versions: [
        { version: "0.3.0", Features: ["Manifest feature"], bug_fixes: ["Manifest fix"], tax_law_updates: ["Rate table"] },
        { version: 2 },
        "skip",
      ],
    };
    const delta = computeManifestDelta(manifest, "0.2.0");
    expect(delta.features).toEqual(["Manifest feature"]);
    expect(delta.bugFixes).toEqual(["Manifest fix"]);
    expect(delta.taxLawUpdates).toEqual(["Rate table"]);
    expect(computeManifestDelta("nope", "0.1.0").versions).toEqual([]);
    expect(computeManifestDelta({ version: "0.2.0", features: ["solo"] }, "0.1.0").features).toEqual(["solo"]);
    const text = formatChangelogDelta(delta);
    expect(text).toContain("Features");
    expect(text).toContain("Bug fixes");
    expect(text).toContain("Tax-law updates");
    expect(formatChangelogDelta(computeChangelogDelta(SAMPLE, "0.3.0"))).toContain("No documented changes");
    expect(formatChangelogDelta({
      currentVersion: "custom",
      targetVersion: "also-custom",
      versions: [],
      features: ["only"],
      bugFixes: [],
      taxLawUpdates: [],
    })).toContain("- None");
  });
});

describe("What's New path guards", () => {
  it("refuses empty, NUL, vault, and secret segments on POSIX and Windows-style paths", () => {
    expect(() => assertSafeWhatsNewPath("")).toThrow(WhatsNewPathError);
    expect(() => assertSafeWhatsNewPath("notes\0.json")).toThrow(/NUL/);
    expect(() => assertSafeWhatsNewPath(join(tempDir(), ".vault", "state.json"))).toThrow(/vault or secret/);
    expect(() => assertSafeWhatsNewPath("C:\\Users\\me\\vault\\state.json")).toThrow(/vault or secret/);
    expect(() => assertSafeWhatsNewPath("/home/me/secrets/state.json")).toThrow(/vault or secret/);
    expect(() => assertSafeWhatsNewPath("/home/me/.env.local")).toThrow(/vault or secret/);
    expect(posixPathHasForbiddenSegment("/tmp/.vault/state.json")).toBe(true);
    expect(posixPathHasForbiddenSegment("/tmp/notes/state.json")).toBe(false);
    expect(path.posix.normalize("/tmp/vault/../notes/state.json")).toBe("/tmp/notes/state.json");
  });

  it("compares Windows drive letters case-insensitively and keeps POSIX case", () => {
    if (process.platform === "win32") {
      expect(pathsEqual("C:\\Temp\\State.json", "c:\\temp\\state.json")).toBe(true);
    } else {
      expect(pathsEqual("/tmp/State.json", "/tmp/state.json")).toBe(false);
      expect(pathsEqual("/tmp/state.json", "/tmp/state.json")).toBe(true);
    }
  });

  it("refuses file-as-parent paths by walking ancestors, including on Windows ENOENT semantics", () => {
    const dir = tempDir();
    const file = join(dir, "not-a-dir");
    writeFileSync(file, "x", "utf8");
    expect(() => assertSafeWhatsNewPath(join(file, "child", "state.json"))).toThrow(/parent is not a directory/);
    mkdirSync(join(dir, "ok"));
    expect(assertSafeWhatsNewPath(join(dir, "ok", "state.json"))).toContain("state.json");
    expect(() => assertSafeWhatsNewPath(dir)).toThrow(/not a file/);
  });

  it("refuses symlink state files and symlink parents when the platform can create them", () => {
    const dir = tempDir();
    const target = join(dir, "real.json");
    const link = join(dir, "link.json");
    writeFileSync(target, "{}\n", "utf8");
    try {
      symlinkSync(target, link);
    } catch {
      return;
    }
    expect(() => assertSafeWhatsNewPath(link)).toThrow(/symlink/);
    const realParent = join(dir, "real-parent");
    const linkParent = join(dir, "link-parent");
    mkdirSync(realParent);
    symlinkSync(realParent, linkParent);
    expect(() => assertSafeWhatsNewPath(join(linkParent, "state.json"))).toThrow(/symlink/);
  });
});

describe("What's New state and CLI", () => {
  it("treats missing or malformed state as first launch and persists dismiss", () => {
    const dir = tempDir();
    const statePath = join(dir, "state.json");
    expect(loadWhatsNewState(statePath)).toEqual(emptyWhatsNewState());
    expect(shouldShowWhatsNew(emptyWhatsNewState(), "0.2.0")).toBe(true);
    expect(shouldShowWhatsNew(emptyWhatsNewState(), "nope")).toBe(false);
    writeFileSync(statePath, "{not json", "utf8");
    expect(loadWhatsNewState(statePath)).toEqual(emptyWhatsNewState());
    writeFileSync(statePath, "x".repeat(5000), "utf8");
    expect(loadWhatsNewState(statePath)).toEqual(emptyWhatsNewState());
    const seen = markVersionSeen(statePath, "0.2.0");
    expect(seen.lastSeenVersion).toBe("0.2.0");
    expect(shouldShowWhatsNew(seen, "0.2.0")).toBe(false);
    expect(shouldShowWhatsNew(seen, "0.3.0")).toBe(true);
    const dismissed = dismissWhatsNew(statePath, "0.3.0");
    expect(shouldShowWhatsNew(dismissed, "0.3.0")).toBe(false);
    expect(() => markVersionSeen(statePath, "bad")).toThrow(/not valid semver/);
  });

  it("shows first-launch notes, peeks without writing, and dismisses", async () => {
    const dir = tempDir();
    const statePath = join(dir, "whats-new.json");
    const changelog = join(dir, "CHANGELOG.md");
    writeFileSync(changelog, SAMPLE, "utf8");

    const peek = makeIo();
    expect(await runCli(["whats-new", "--state", statePath, "--changelog", changelog, "--from", "0.1.0", "--peek"], peek.io)).toBe(0);
    expect(peek.out.join("")).toContain("Features");
    expect(existsSync(statePath)).toBe(false);

    const firstPlain = makeIo();
    expect(await runCli(["whats-new", "--state", join(dir, "plain.json"), "--changelog", changelog], firstPlain.io)).toBe(0);
    expect(firstPlain.out.join("")).toContain("What's New");

    const first = makeIo();
    expect(await runCli(["whats-new", "--state", statePath, "--changelog", changelog, "--json"], first.io)).toBe(0);
    const shown = JSON.parse(first.out.join("")) as { show: boolean };
    expect(shown.show).toBe(true);
    expect(existsSync(statePath)).toBe(true);

    const again = makeIo();
    expect(await runCli(["whats-new", "--state", statePath, "--changelog", changelog], again.io)).toBe(0);
    expect(again.out.join("")).toContain("No unseen release notes.");

    const dismiss = makeIo();
    expect(await runCli(["whats-new", "--state", statePath, "--dismiss", "--json"], dismiss.io)).toBe(0);
    expect(JSON.parse(dismiss.out.join("")) as { dismissed: boolean }).toMatchObject({ dismissed: true });

    const plainDismiss = makeIo();
    expect(await runCli(["whats-new", "--state", join(dir, "other.json"), "--dismiss"], plainDismiss.io)).toBe(0);
    expect(plainDismiss.out.join("")).toContain("What's New dismissed");
  });

  it("fails closed on vault paths, extra positionals, and missing changelog files", async () => {
    const dir = tempDir();
    const vault = makeIo();
    expect(await runCli(["whats-new", "--state", join(dir, ".vault", "state.json")], vault.io)).toBe(1);
    expect(vault.err.join("")).toMatch(/vault or secret/);

    const extra = makeIo();
    expect(await runCli(["whats-new", "--state", join(dir, "state.json"), "extra"], extra.io)).toBe(2);

    const missing = makeIo();
    expect(await runCli(["whats-new", "--state", join(dir, "state.json"), "--changelog", join(dir, "missing.md")], missing.io)).toBe(1);
    expect(missing.err.join("")).toContain("Unable to read local update file");
  });
});

describe("local check-update", () => {
  it("prints a local grouped delta and never opens the network", async () => {
    const dir = tempDir();
    const changelog = join(dir, "CHANGELOG.md");
    writeFileSync(changelog, SAMPLE, "utf8");
    let fetches = 0;
    const original = globalThis.fetch;
    globalThis.fetch = ((): Promise<Response> => {
      fetches += 1;
      return Promise.reject(new Error("network forbidden"));
    });
    try {
      const json = makeIo();
      expect(await runCli(["check-update", "--changelog", changelog, "--from", "0.1.0", "--to", "0.3.0", "--json"], json.io)).toBe(0);
      const parsed = JSON.parse(json.out.join("")) as { network: boolean; features: string[] };
      expect(parsed.network).toBe(false);
      expect(parsed.features).toContain("New cited export");

      const text = makeIo();
      expect(await runCli(["check-update", "--changelog", changelog, "--from", "0.3.0"], text.io)).toBe(0);
      expect(text.out.join("")).toContain("Up to date");

      const notes = makeIo();
      expect(await runCli(["check-update", "--changelog", changelog, "--from", "0.1.0"], notes.io)).toBe(0);
      expect(notes.out.join("")).toContain("Update notes available");
      expect(fetches).toBe(0);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("reads a manifest, rejects extra args, and fails closed on bad files", async () => {
    const dir = tempDir();
    const manifest = join(dir, "manifest.json");
    writeFileSync(manifest, JSON.stringify({ versions: [{ version: "0.3.0", features: ["From manifest"] }] }), "utf8");
    const ok = makeIo();
    expect(await runCli(["check-update", "--manifest", manifest, "--from", "0.2.0", "--json"], ok.io)).toBe(0);
    expect(ok.out.join("")).toContain("From manifest");

    const extra = makeIo();
    expect(await runCli(["check-update", "extra"], extra.io)).toBe(2);

    const bad = makeIo();
    writeFileSync(join(dir, "bad.json"), "{", "utf8");
    expect(await runCli(["check-update", "--manifest", join(dir, "bad.json")], bad.io)).toBe(1);
    expect(bad.err.join("")).toContain("Unable to parse local update manifest");

    const missing = makeIo();
    expect(await runCli(["check-update", "--changelog", join(dir, "nope.md")], missing.io)).toBe(1);
  });

  it("loads the package changelog and refuses a symlinked changelog", () => {
    const text = readLocalChangelogMarkdown(join(root, "src", "cli.ts"), root);
    expect(text).toContain("## [0.2.0]");
    expect(text).toContain("### Features");
    const dir = tempDir();
    const real = join(dir, "CHANGELOG.md");
    const link = join(dir, "linked.md");
    writeFileSync(real, SAMPLE, "utf8");
    expect(readSafeLocalFile(real)).toContain("0.3.0");
    try {
      symlinkSync(real, link);
      expect(() => readSafeLocalFile(link)).toThrow(ChangelogLoadError);
    } catch (err) {
      if (err instanceof ChangelogLoadError) throw err;
    }
    mkdirSync(join(dir, "as-dir.md"));
    expect(() => readSafeLocalFile(join(dir, "as-dir.md"))).toThrow(/Unable to read/);
    const empty = tempDir();
    expect(() => readLocalChangelogMarkdown(join(empty, "missing", "bin.js"), empty)).toThrow(/Unable to read local CHANGELOG.md/);
    expect(readLocalChangelogMarkdown(undefined, root)).toContain("## [0.2.0]");
    writeFileSync(join(empty, "CHANGELOG.md"), SAMPLE, "utf8");
    expect(readLocalChangelogMarkdown(join(empty, "bin.js"), empty)).toContain("0.3.0");
  });

  it("reports unexpected writer failures as command failures", () => {
    const io = {
      stdout: (): void => {
        throw new Error("stdout closed");
      },
      stderr: (_t: string): void => undefined,
      cwd: root,
    };
    const err: string[] = [];
    io.stderr = (t: string): void => {
      err.push(t);
    };
    expect(handleLocalCheckUpdate([], io, "0.2.0")).toBe(1);
    expect(err.join("")).toContain("stdout closed");
    expect(handleWhatsNewCommand(["--state", join(tempDir(), "s.json")], {
      stdout: (): void => {
        throw new Error("plain");
      },
      stderr: (t: string): void => {
        err.push(t);
      },
      cwd: root,
    }, "0.2.0")).toBe(1);
  });
});

describe("built binary check-update and whats-new", () => {
  it("invokes dist/bin.js through process.execPath", () => {
    if (!existsSync(bin)) return;
    const dir = tempDir();
    const changelog = join(dir, "CHANGELOG.md");
    const statePath = join(dir, "state.json");
    writeFileSync(changelog, SAMPLE, "utf8");
    const run = (args: string[]): { status: number | null; stdout: string; stderr: string } => {
      const r = spawnSync(process.execPath, [bin, ...args], { encoding: "utf8" });
      return { status: r.status, stdout: r.stdout, stderr: r.stderr };
    };
    const delta = run(["check-update", "--changelog", changelog, "--from", "0.1.0", "--json"]);
    expect(delta.status).toBe(0);
    expect(delta.stdout).toContain("\"network\": false");
    const shown = run(["whats-new", "--state", statePath, "--changelog", changelog, "--json"]);
    expect(shown.status).toBe(0);
    expect(JSON.parse(shown.stdout) as { show: boolean }).toMatchObject({ show: true });
    const dismissed = run(["whats-new", "--state", statePath, "--dismiss"]);
    expect(dismissed.status).toBe(0);
    expect(run(["whats-new", "--state", join(dir, "vault", "state.json")]).status).toBe(1);
    expect(run(["check-update", "--bogus"]).status).toBe(2);
    expect(run(["whats-new", "-Z"]).status).toBe(2);
    expect(readFileSync(statePath, "utf8")).toContain("dismissedVersion");
  });
});
