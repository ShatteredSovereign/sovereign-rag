import { request as httpRequest } from "node:http";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ingestMarkdown, ingestOoxml, ingestPdf, normalizeExtractorReview } from "../src/extractors/index.js";
import { buildBundle, verifyBundle } from "../src/bundle.js";
import { checkForUpdate, compareSemver } from "../src/checkUpdate.js";
import { runCli, type CliIo } from "../src/cli.js";
import { loadInputDocument, readBoundedFile } from "../src/cliHelpers.js";
import { searchChunks } from "../src/retriever.js";
import { buildFeedbackUrl } from "../src/feedback.js";
import { startViewerServer } from "../src/viewer.js";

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

function rawGetWithHost(port: number, path: string, hostHeader: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: "127.0.0.1", port, path, method: "GET", headers: { Host: hostHeader } },
      (res) => {
        let body = "";
        res.on("data", (chunk: Buffer) => {
          body += chunk.toString("utf8");
        });
        res.on("end", () => {
          resolve({ status: res.statusCode ?? 0, body });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

describe("Gemini adversarial review regressions & branch coverage", () => {
  it("blocks DNS rebinding via Host header (GEM-2), enforces script-src self (GEM-3), and caps query length (GEM-4)", async () => {
    const doc = ingestMarkdown({
      docKey: "doc:sec",
      issuer: "org",
      tenant: "t1",
      title: "Sec",
      content: "# Security\nAudit trail line.",
    });
    const bundle = buildBundle([doc], { issuer: "org", tenant: "t1", revision: "r1" });
    const handle = await startViewerServer(bundle, { host: "127.0.0.1", port: 0 });
    try {
      // GEM-2: evil Host header -> 403
      const evil = await rawGetWithHost(handle.port, "/api/summary", `attacker.example:${String(handle.port)}`);
      expect(evil.status).toBe(403);

      // GEM-3: CSP forbids inline scripts and serves /app.js
      const rootResp = await fetch(`${handle.url}/`);
      const csp = rootResp.headers.get("content-security-policy") ?? "";
      expect(csp).toContain("script-src 'self'");
      expect(csp).not.toContain("script-src 'unsafe-inline'");

      const appJs = await fetch(`${handle.url}/app.js`);
      expect(appJs.status).toBe(200);
      expect(appJs.headers.get("content-type")).toContain("application/javascript");
      const headRoot = await fetch(`${handle.url}/`, { method: "HEAD" });
      expect(headRoot.status).toBe(200);
      const headJs = await fetch(`${handle.url}/app.js`, { method: "HEAD" });
      expect(headJs.status).toBe(200);

      // GEM-4: oversized query -> 400
      const bigQ = "a".repeat(2001);
      const over = await fetch(`${handle.url}/api/search?q=${bigQ}`);
      expect(over.status).toBe(400);
    } finally {
      await handle.close();
    }
  });

  it("detects chunk scope, digest, and grant tampering in verifyBundle", () => {
    const doc = ingestMarkdown({
      docKey: "doc:v1",
      issuer: "org",
      tenant: "t1",
      title: "V1",
      content: "Alpha line one\nBeta line two",
      plainText: true,
    });
    const bundle = buildBundle([doc], { issuer: "org", tenant: "t1", revision: "r1" });
    const firstChunk = bundle.chunks[0]!;

    const badScope = verifyBundle({
      ...bundle,
      chunks: [{ ...firstChunk, tenant: "evil-tenant" }],
    });
    expect(badScope.ok).toBe(false);
    expect(badScope.errors.some((e) => e.includes("scope mismatch"))).toBe(true);

    const badDigest = verifyBundle({
      ...bundle,
      chunks: [{ ...firstChunk, citation: ["f".repeat(64), firstChunk.citation[1]] }],
    });
    expect(badDigest.ok).toBe(false);
    expect(badDigest.errors.some((e) => e.includes("digest mismatch"))).toBe(true);

    const badGrant = verifyBundle({
      ...bundle,
      chunks: [{ ...firstChunk, citation: [firstChunk.citation[0], "doc:v1#L999"] }],
    });
    expect(badGrant.ok).toBe(false);
    expect(badGrant.errors.some((e) => e.includes("not in allowed grant"))).toBe(true);
  });

  it("covers CLI error paths, usage guards, oversized CLI query (GEM-4), and check-update failures", async () => {
    const io1 = makeIo();
    expect(await runCli(["build"], io1.io)).toBe(2);
    expect(await runCli(["lookup"], io1.io)).toBe(2);
    expect(await runCli(["search"], io1.io)).toBe(2);
    expect(await runCli(["export"], io1.io)).toBe(2);
    expect(await runCli(["replay"], io1.io)).toBe(2);
    expect(await runCli(["check"], io1.io)).toBe(2);
    expect(await runCli(["serve"], io1.io)).toBe(2);

    const dir = mkdtempSync(join(tmpdir(), "sovereign-rag-cov-"));
    try {
      const txtPath = join(dir, "note.txt");
      const bundlePath = join(dir, "bundle.json");
      writeFileSync(txtPath, "Plain text note without headings", "utf8");

      const bStdout = makeIo();
      expect(await runCli(["build", txtPath], bStdout.io)).toBe(0);
      writeFileSync(bundlePath, bStdout.out.join(""), "utf8");

      const eStdout = makeIo();
      expect(await runCli(["export", bundlePath], eStdout.io)).toBe(0);
      expect(eStdout.out.join("")).toContain('"schema":1');

      const bigSearch = makeIo();
      expect(await runCli(["search", bundlePath, "a".repeat(2001)], bigSearch.io)).toBe(2);
      expect(bigSearch.err.join("")).toContain("exceeds maximum length");

      const badCheck = makeIo();
      writeFileSync(bundlePath, JSON.stringify({ ...JSON.parse(bStdout.out.join("")), graphSha256: "0".repeat(64) }), "utf8");
      expect(await runCli(["check", bundlePath], badCheck.io)).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    expect(compareSemver("bad", "0.1.0")).toBe(0);
    const threw = await checkForUpdate("0.1.0", {
      fetcher: async () => Promise.reject(new Error("offline")),
    });
    expect(threw.error).toBe("offline");

    const fbMinimal = buildFeedbackUrl({ version: "0.1.0", repro: "npm test" });
    expect(fbMinimal).toContain("repro=npm+test");
  });

  it("covers adapter location variants and edge inputs", () => {
    const rev = normalizeExtractorReview({
      tier: "unknown",
      flags: [
        null,
        { code: "" },
        { code: "f1", severity: "weird", location: "custom-loc" },
        { code: "f2", severity: "info", message: "slide", location: { slide: 3 } },
        { code: "f3", severity: "warn", message: "part", location: { part: "word/document.xml" } },
      ],
    });
    expect(rev?.tier).toBe("clean");
    expect(rev?.flags.map((f) => f.location)).toEqual(["custom-loc", "slide:3", "word/document.xml"]);
    expect(normalizeExtractorReview(null)).toBeUndefined();

    const mdBytes = ingestMarkdown({
      docKey: "doc:bytes",
      issuer: "org",
      tenant: "t1",
      title: "Bytes",
      content: new TextEncoder().encode("No heading line 1\r\nNo heading line 2"),
    });
    expect(mdBytes.sections).toEqual([{ label: "Bytes", startLine: 1, endLine: 2 }]);

    const ooxmlPreamble = ingestOoxml({
      docKey: "ooxml:pre",
      issuer: "org",
      tenant: "t1",
      title: "Pre",
      extraction: { text: "Preamble\n--- Slide: Intro ---\nBody" },
    });
    expect(ooxmlPreamble.sections.map((s) => s.label)).toEqual(["Pre", "Intro"]);

    const ooxmlPlain = ingestOoxml({
      docKey: "ooxml:plain",
      issuer: "org",
      tenant: "t1",
      title: "Plain",
      extraction: { text: "Single line without marker" },
    });
    expect(ooxmlPlain.sections).toEqual([{ label: "Plain", startLine: 1, endLine: 1 }]);

    const pdfDirectText = ingestPdf({
      docKey: "pdf:pages",
      issuer: "org",
      tenant: "t1",
      title: "Pages",
      extraction: { pages: [{ page: 0, text: "First" }, { page: 2 }] },
    });
    expect(pdfDirectText.sections.map((s) => s.page)).toEqual([1, 2]);
  });

  it("rejects Object.prototype command names in CLI without invoking Object.prototype methods (FM-026)", async () => {
    for (const badCmd of ["constructor", "toString", "valueOf", "__proto__"]) {
      const { io, err } = makeIo();
      const code = await runCli([badCmd], io);
      expect(code).toBe(2);
      expect(err.join("")).toContain(`Unknown command: ${badCmd}`);
    }
  });

  it("refuses symlinks, non-regular files, and non-object JSON inputs on corpus ingestion (FM-011)", () => {
    const dir = mkdtempSync(join(tmpdir(), "sovereign-rag-hardening-"));
    try {
      const realDoc = join(dir, "doc.md");
      writeFileSync(realDoc, "# Heading\nhello world\n", "utf8");
      const linkDoc = join(dir, "link.md");
      symlinkSync(realDoc, linkDoc);

      expect(() => readBoundedFile(linkDoc)).toThrow();
      expect(() => readBoundedFile(dir)).toThrow(/not a regular file/);

      const nullJson = join(dir, "null.json");
      writeFileSync(nullJson, "null", "utf8");
      expect(() => loadInputDocument(nullJson, "org", "t1")).toThrow(/top-level object/);

      const arrJson = join(dir, "arr.json");
      writeFileSync(arrJson, "[]", "utf8");
      expect(() => loadInputDocument(arrJson, "org", "t1")).toThrow(/top-level object/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("scores prototype-property query and corpus terms safely in BM25 retrieval (FM-026)", () => {
    const doc = ingestMarkdown({
      docKey: "md:proto",
      issuer: "org",
      tenant: "t1",
      title: "Proto",
      content: "constructor toString __proto__ valueOf hasOwnProperty",
    });
    const bundle = buildBundle([doc], { issuer: "org", tenant: "t1", revision: "r1" });
    const res = searchChunks(bundle.chunks, "constructor toString __proto__", { issuer: "org", tenant: "t1" });
    expect(res.hits.length).toBeGreaterThan(0);
    expect(Number.isFinite(res.hits[0]?.score)).toBe(true);
  });
});
