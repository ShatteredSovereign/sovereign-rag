import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ingestMarkdown, ingestOoxml, ingestPdf } from "../src/extractors/index.js";
import { buildBundle, verifyBundle } from "../src/bundle.js";
import { checkForUpdate, compareSemver } from "../src/checkUpdate.js";
import { runCli, type CliIo } from "../src/cli.js";
import { buildFeedbackUrl, redactSensitiveText } from "../src/feedback.js";

function makeIo(): { io: CliIo; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      stdout: (t: string): void => {
        out.push(t);
      },
      stderr: (t: string): void => {
        err.push(t);
      },
    },
  };
}

describe("Bundle verifier, CLI subcommands, feedback, and check-update", () => {
  it("verifies clean bundles and detects tampered chunks or digests", () => {
    const doc = ingestMarkdown({
      docKey: "doc:policy",
      issuer: "org",
      tenant: "t1",
      title: "Policy",
      content: "# Control\nRequires [[enforces:doc:missing]] approval.",
    });
    const bundle = buildBundle([doc], { issuer: "org", tenant: "t1", revision: "r1" });
    const ok = verifyBundle(bundle);
    expect(ok.ok).toBe(true);
    expect(ok.nodeCount).toBe(1);
    expect(ok.unresolvedCount).toBe(1);

    const tampered = { ...bundle, graphSha256: "0".repeat(64) };
    const bad = verifyBundle(tampered);
    expect(bad.ok).toBe(false);
    expect(bad.errors.length).toBeGreaterThan(0);

    const wrongScopeDoc = ingestMarkdown({
      docKey: "doc:other",
      issuer: "other",
      tenant: "t1",
      title: "Other",
      content: "text",
    });
    expect(() => buildBundle([wrongScopeDoc], { issuer: "org", tenant: "t1", revision: "r1" })).toThrow(
      /scope mismatch/,
    );
  });

  it("runs build, lookup, search, export, replay, check, serve --once, and feedback CLI flows", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sovereign-rag-cli-"));
    try {
      const mdPath = join(dir, "policy.md");
      const ooxmlPath = join(dir, "budget.json");
      const pdfPath = join(dir, "lease.json");
      const bundlePath = join(dir, "bundle.json");
      const snapPath = join(dir, "snapshot.json");

      writeFileSync(mdPath, "# Policy\nSee [[references:ooxml:budget]] for audit.\n", "utf8");
      writeFileSync(
        ooxmlPath,
        JSON.stringify({
          text: "--- Sheet: Summary ---\nAudit reserve 42000",
          review: { tier: "review_recommended", flags: [{ code: "merged_cells", severity: "warn", message: "Merged" }] },
        }),
        "utf8",
      );
      writeFileSync(
        pdfPath,
        JSON.stringify({
          text: "Page one lease terms\fPage two signature block",
          review: { tier: "clean", flags: [] },
        }),
        "utf8",
      );

      const bIo = makeIo();
      expect(await runCli(["build", mdPath, ooxmlPath, pdfPath, "--issuer", "acme", "--tenant", "t1", "--out", bundlePath], bIo.io)).toBe(0);
      expect(bIo.out.join("")).toContain("Built bundle (3 docs");

      const cIo = makeIo();
      expect(await runCli(["check", bundlePath], cIo.io)).toBe(0);
      expect(JSON.parse(cIo.out.join(""))).toMatchObject({ ok: true, nodeCount: 3 });

      const lIo = makeIo();
      expect(await runCli(["lookup", bundlePath, "doc:policy"], lIo.io)).toBe(0);
      expect(JSON.parse(lIo.out.join(""))).toMatchObject({ status: "found", key: "doc:policy" });

      const sIo = makeIo();
      expect(await runCli(["search", bundlePath, "audit reserve"], sIo.io)).toBe(0);
      const searchOut = JSON.parse(sIo.out.join("")) as { hits: { docKey: string }[] };
      expect(searchOut.hits[0]?.docKey).toBe("ooxml:budget");

      const eIo = makeIo();
      expect(await runCli(["export", bundlePath, "--out", snapPath], eIo.io)).toBe(0);
      const bundleObj = JSON.parse(readFileSync(bundlePath, "utf8")) as { graphSha256: string };

      const rIo = makeIo();
      expect(await runCli(["replay", bundlePath, snapPath, "--sha256", bundleObj.graphSha256], rIo.io)).toBe(0);
      expect(JSON.parse(rIo.out.join(""))).toMatchObject({ ok: true, nodes: 3 });

      const svIo = makeIo();
      expect(await runCli(["serve", bundlePath, "--host", "127.0.0.1", "--port", "0", "--once"], svIo.io)).toBe(0);
      expect(svIo.out.join("")).toContain("http://127.0.0.1:");

      const badHostIo = makeIo();
      expect(await runCli(["serve", bundlePath, "--host", "0.0.0.0", "--port", "0", "--once"], badHostIo.io)).toBe(1);
      expect(badHostIo.err.join("")).toContain("non-loopback");

      const fbIo = makeIo();
      expect(
        await runCli(
          ["feedback", "--kind", "bug", "--title", "Bug in /Users/alice/repo", "--summary", "Token " + ["ghp", "1234567890abcdef123456"].join("_")],
          fbIo.io,
        ),
      ).toBe(0);
      const fbUrl = fbIo.out.join("").trim();
      expect(fbUrl).toContain("template=bug_report.yml");
      expect(fbUrl).not.toContain("alice");
      expect(fbUrl).not.toContain("1234567890abcdef");

      const helpIo = makeIo();
      expect(await runCli(["--help"], helpIo.io)).toBe(0);
      expect(await runCli(["--version"], helpIo.io)).toBe(0);
      expect(await runCli(["unknown-cmd"], helpIo.io)).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("checks updates only when manually invoked and redacts secrets in feedback", async () => {
    expect(compareSemver("0.2.0", "0.1.0")).toBe(1);
    expect(compareSemver("0.1.0", "0.1.0")).toBe(0);
    expect(compareSemver("0.1.0", "0.2.0")).toBe(-1);

    const newer = await checkForUpdate("0.1.0", {
      fetcher: async () => Promise.resolve({ ok: true, status: 200, json: async () => Promise.resolve({ version: "0.2.0" }) }),
    });
    expect(newer.updateAvailable).toBe(true);
    expect(newer.latestVersion).toBe("0.2.0");

    const failed = await checkForUpdate("0.1.0", {
      fetcher: async () => Promise.resolve({ ok: false, status: 503, json: async () => Promise.resolve({}) }),
    });
    expect(failed.updateAvailable).toBe(false);
    expect(failed.error).toContain("503");

    const redacted = redactSensitiveText("C:\\Users\\Bob\\secret " + "Bearer " + "eyJhbGci" + "OiJIUzI1NiJ9.abc");
    expect(redacted).not.toContain("Bob");
    expect(redacted).not.toContain("eyJhbGci");

    const featUrl = buildFeedbackUrl({ kind: "feature", title: "Add CSV", summary: "Support CSV", version: "0.1.0" });
    expect(featUrl).toContain("template=feature_request.yml");

    // Structured PDF pages + OOXML error branch
    const pdfStructured = ingestPdf({
      docKey: "pdf:struct",
      issuer: "org",
      tenant: "t1",
      title: "s.pdf",
      extraction: { pages: [{ page: 1, lines: [{ text: "Hello" }] }] },
    });
    expect(pdfStructured.sections[0]?.page).toBe(1);
    expect(() => ingestPdf({ docKey: "pdf:bad", issuer: "org", tenant: "t1", title: "b.pdf", extraction: {} })).toThrow();
    expect(() =>
      ingestOoxml({
        docKey: "ooxml:bad",
        issuer: "org",
        tenant: "t1",
        title: "b.xlsx",
        extraction: { text: 123 as unknown as string },
      }),
    ).toThrow();
  });
});
