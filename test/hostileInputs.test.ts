/**
 * Hostile, corrupt, truncated, and oversized documents, queries, paths, and bundles fail closed.
 */
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { verifyBundle } from "../src/bundle.js";
import { runCli, type CliIo } from "../src/cli.js";
import { loadInputDocument, readBoundedFile, readBundleFile } from "../src/cliHelpers.js";
import { ingestMarkdown } from "../src/extractors/markdown.js";
import { ingestOoxml } from "../src/extractors/ooxml.js";
import { ingestPdf } from "../src/extractors/pdf.js";
import { startViewerServer } from "../src/viewer.js";
import { buildBundle } from "../src/bundle.js";

function makeIo(): { io: CliIo; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { stdout: (t) => out.push(t), stderr: (t) => err.push(t) }, out, err };
}

function rawViewerStatus(port: number, path: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method: "GET" }, (res) => {
      res.resume();
      res.on("end", () => {
        resolve(res.statusCode ?? 0);
      });
    });
    req.on("error", reject);
    req.end();
  });
}

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "sovereign-rag-hostile-"));
  try {
    await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("hostile documents, queries, paths, and index files", () => {
  it("refuses NUL bytes, malformed UTF-8, truncated JSON, and oversized files", async () => {
    await withTempDir(async (dir) => {
      const nul = join(dir, "nul.md");
      writeFileSync(nul, Buffer.from("hello\u0000world\n", "utf8"));
      const nulIo = makeIo();
      expect(await runCli(["build", nul], nulIo.io)).toBe(1);

      const badUtf = join(dir, "bad.md");
      writeFileSync(badUtf, Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x0a]));
      const utfIo = makeIo();
      expect(await runCli(["build", badUtf], utfIo.io)).toBe(1);

      const trunc = join(dir, "trunc.json");
      writeFileSync(trunc, '{"text":"hello"', "utf8");
      const truncIo = makeIo();
      expect(await runCli(["build", trunc], truncIo.io)).toBe(1);
      expect(truncIo.err.join("")).toContain("Error:");

      const huge = join(dir, "huge.md");
      writeFileSync(huge, Buffer.alloc(20 * 1024 * 1024 + 1, 0x61));
      expect(() => readBoundedFile(huge)).toThrow(/exceeds maximum size/);

      expect(() =>
        ingestMarkdown({
          docKey: "doc:bad",
          issuer: "org",
          tenant: "t1",
          title: "Bad",
          content: new Uint8Array([0xff, 0xfe]),
        }),
      ).toThrow(/UTF-8/);
      expect(() =>
        ingestMarkdown({
          docKey: "doc:nul",
          issuer: "org",
          tenant: "t1",
          title: "Nul",
          content: "hello\u0000world",
        }),
      ).toThrow(/NUL/);
      expect(() =>
        ingestOoxml({
          docKey: "ooxml:nul",
          issuer: "org",
          tenant: "t1",
          title: "n",
          extraction: { text: "a\u0000b" },
        }),
      ).toThrow(/NUL/);
      expect(() =>
        ingestPdf({
          docKey: "pdf:nul",
          issuer: "org",
          tenant: "t1",
          title: "n",
          extraction: { text: "a\u0000b" },
        }),
      ).toThrow(/NUL/);
    });
  });

  it("fails closed on empty, oversized, NUL, regex, and injection-shaped queries", async () => {
    await withTempDir(async (dir) => {
      const doc = join(dir, "note.md");
      const bundle = join(dir, "bundle.json");
      writeFileSync(doc, "# Title\n\nAudit reserve text.\n", "utf8");
      expect(await runCli(["build", doc, "--out", bundle], makeIo().io)).toBe(0);

      const empty = makeIo();
      expect(await runCli(["search", bundle], empty.io)).toBe(2);
      const blank = makeIo();
      expect(await runCli(["search", bundle, "   "], blank.io)).toBe(2);
      const over = makeIo();
      expect(await runCli(["search", bundle, "a".repeat(2001)], over.io)).toBe(2);

      const regex = makeIo();
      expect(await runCli(["search", bundle, "(a+)+$"], regex.io)).toBe(0);
      expect(JSON.parse(regex.out.join(""))).toMatchObject({ tokens: ["a"] });

      const inject = makeIo();
      expect(await runCli(["search", bundle, "'; DROP TABLE x; --"], inject.io)).toBe(0);

      const nul = makeIo();
      expect(await runCli(["search", bundle, "audit\u0000reserve"], nul.io)).toBe(2);
      expect(nul.err.join("")).toContain("NUL");
    });
  });

  it("refuses symlink escape, NUL paths, and viewer traversal while allowing explicit relative paths", async () => {
    await withTempDir(async (dir) => {
      const doc = join(dir, "note.md");
      const bundle = join(dir, "bundle.json");
      writeFileSync(doc, "# Title\n\nAudit reserve text.\n", "utf8");
      expect(await runCli(["build", doc, "--out", bundle], makeIo().io)).toBe(0);

      const nested = join(dir, "nested");
      writeFileSync(join(dir, "keep.md"), "# Keep\ntext\n", "utf8");
      const { mkdirSync } = await import("node:fs");
      mkdirSync(nested);
      const viaDotDot = makeIo();
      expect(await runCli(["check", join(nested, "..", "bundle.json")], viaDotDot.io)).toBe(0);

      const link = join(dir, "link.json");
      symlinkSync(bundle, link);
      const linkIo = makeIo();
      expect(await runCli(["check", link], linkIo.io)).toBe(1);
      expect(linkIo.err.join("")).toMatch(/symlink/);

      const outside = join(dir, "outside.md");
      writeFileSync(outside, "# Outside\nsecret\n", "utf8");
      const corpus = join(dir, "corpus");
      mkdirSync(corpus);
      symlinkSync(outside, join(corpus, "escape.md"));
      const escapeIo = makeIo();
      expect(await runCli(["build", corpus], escapeIo.io)).toBe(1);
      expect(escapeIo.err.join("")).toMatch(/symlink/);

      expect(() => readBoundedFile("bundle\u0000.json")).toThrow(/NUL/);
      expect(() => loadInputDocument("note\u0000.md", "org", "t1")).toThrow(/NUL/);

      const parsed = readBundleFile(bundle);
      const handle = await startViewerServer(parsed, { host: "127.0.0.1", port: 0 });
      try {
        const port = Number(new URL(handle.url).port);
        expect(await rawViewerStatus(port, "/../../etc/passwd")).toBe(404);
        expect(await rawViewerStatus(port, "/%2e%2e/%2e%2e/etc/passwd")).toBe(404);
        expect(await rawViewerStatus(port, "/foo%5cbar")).toBe(404);
        expect(await rawViewerStatus(port, "/foo\\bar")).toBe(404);
        expect(await rawViewerStatus(port, "/foo%00bar")).toBe(404);
        expect(await rawViewerStatus(port, "/%")).toBe(404);
      } finally {
        await handle.close();
      }
    });
  });

  it("fails closed on truncated, tampered, and shape-invalid bundles and snapshots", async () => {
    await withTempDir(async (dir) => {
      const doc = join(dir, "note.md");
      const bundlePath = join(dir, "bundle.json");
      const snapPath = join(dir, "snap.json");
      writeFileSync(doc, "# Title\n\nAudit reserve text.\n", "utf8");
      expect(await runCli(["build", doc, "--out", bundlePath], makeIo().io)).toBe(0);
      expect(await runCli(["export", bundlePath, "--out", snapPath], makeIo().io)).toBe(0);

      const trunc = join(dir, "trunc-bundle.json");
      writeFileSync(trunc, '{"schema":1', "utf8");
      const truncIo = makeIo();
      expect(await runCli(["check", trunc], truncIo.io)).toBe(1);

      const shape = join(dir, "shape.json");
      writeFileSync(shape, JSON.stringify({ schema: 1 }), "utf8");
      const shapeIo = makeIo();
      expect(await runCli(["search", shape, "audit"], shapeIo.io)).toBe(1);
      writeFileSync(shape, JSON.stringify([]), "utf8");
      expect(await runCli(["check", shape], makeIo().io)).toBe(1);
      writeFileSync(shape, JSON.stringify({ schema: 2, scope: ["a", "b"], revision: "r", graphExportBase64: "", graphSha256: "", allowed: [], documents: [], chunks: [] }), "utf8");
      expect(await runCli(["check", shape], makeIo().io)).toBe(1);

      const good = readBundleFile(bundlePath);
      const tamperedDigest = { ...good, graphSha256: "0".repeat(64) };
      writeFileSync(bundlePath, JSON.stringify(tamperedDigest), "utf8");
      const digestIo = makeIo();
      expect(await runCli(["search", bundlePath, "audit"], digestIo.io)).toBe(1);
      const lookupIo = makeIo();
      expect(await runCli(["lookup", bundlePath, "doc:note"], lookupIo.io)).toBe(1);

      writeFileSync(bundlePath, JSON.stringify(good), "utf8");
      const chunk = good.chunks[0]!;
      const tamperedChunk = { ...good, chunks: [{ ...chunk, text: "tampered" }] };
      expect(verifyBundle(tamperedChunk).ok).toBe(false);
      writeFileSync(bundlePath, JSON.stringify(tamperedChunk), "utf8");
      const chunkIo = makeIo();
      expect(await runCli(["check", bundlePath], chunkIo.io)).toBe(1);
      const searchChunk = makeIo();
      expect(await runCli(["search", bundlePath, "audit"], searchChunk.io)).toBe(1);

      writeFileSync(bundlePath, JSON.stringify(good), "utf8");
      const truncSnap = join(dir, "snap-trunc.json");
      writeFileSync(truncSnap, "xxxx", "utf8");
      const replayIo = makeIo();
      expect(await runCli(["replay", bundlePath, truncSnap, "--sha256", good.graphSha256], replayIo.io)).toBe(1);

      const md = ingestMarkdown({
        docKey: "doc:note",
        issuer: "local",
        tenant: "default",
        title: "note.md",
        content: "# Title\n\nAudit reserve text.\n",
      });
      const rebuilt = buildBundle([md], { issuer: "local", tenant: "default", revision: "r1" });
      expect(verifyBundle(rebuilt).ok).toBe(true);
    });
  });
});
