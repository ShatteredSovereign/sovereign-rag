/**
 * CLI `build` skips binary files, records `skippedBinaryFiles`, and refuses all-binary input.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runCli, type CliIo } from "../src/cli.js";
import { loadInputDocument } from "../src/cliHelpers.js";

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

const PDF = Buffer.from("%PDF-1.4\nsynthetic invoice bytes\n%%EOF\n", "utf8");
const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x08, 0x00, 0x00, 0x00]);
const OLE2 = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);
const NUL = Buffer.from("visible\u0000hidden", "utf8");

const root = fileURLToPath(new URL("..", import.meta.url));
const bin = join(root, "dist", "bin.js");

function withTempDir(fn: (dir: string) => Promise<void> | void): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "sovereign-rag-binary-"));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      rmSync(dir, { recursive: true, force: true });
    });
}

describe("CLI build binary-file guard", () => {
  it("refuses a raw invoice.pdf instead of indexing garbled PDF bytes", async () => {
    await withTempDir(async (dir) => {
      const pdfPath = join(dir, "invoice.pdf");
      const outPath = join(dir, "bundle.json");
      writeFileSync(pdfPath, PDF);
      const h = makeIo();
      expect(await runCli(["build", pdfPath, "--out", outPath], h.io)).toBe(1);
      expect(existsSync(outPath)).toBe(false);
      expect(h.err.join("")).toContain("invoice.pdf");
      expect(h.err.join("")).toContain("sovereign-pdf-extract");
      expect(h.err.join("")).toContain("sovereign-pdf-to-xlsx");
      expect(h.err.join("")).toContain("skippedBinaryFiles");
      const report = JSON.parse(h.out.join("")) as { skippedBinaryFiles: { path: string; detectedFormat: string }[] };
      expect(report.skippedBinaryFiles[0]?.detectedFormat).toBe("pdf");
      expect(h.out.join("")).not.toContain("%PDF-");
    });
  });

  it("skips .docx, .xls, and NUL-byte files with the matching suggested tools", async () => {
    await withTempDir(async (dir) => {
      const docx = join(dir, "report.docx");
      const xls = join(dir, "ledger.xls");
      const nul = join(dir, "blob.dat");
      writeFileSync(docx, ZIP);
      writeFileSync(xls, OLE2);
      writeFileSync(nul, NUL);
      const h = makeIo();
      expect(await runCli(["build", docx, xls, nul], h.io)).toBe(1);
      const err = h.err.join("");
      expect(err).toContain("sovereign-ooxml-text-extract");
      expect(err).toContain("sovereign-legacy-office-extract");
      expect(err).toContain("sovereign-file-intake");
      const report = JSON.parse(h.out.join("")) as {
        skippedBinaryFiles: { detectedFormat: string; suggestedTool: string }[];
      };
      expect(report.skippedBinaryFiles.map((s) => s.detectedFormat).sort()).toEqual(["binary", "docx", "xls"]);
    });
  });

  it("indexes Markdown in a mixed text+PDF folder and records the skipped PDF", async () => {
    await withTempDir(async (dir) => {
      writeFileSync(join(dir, "policy.md"), "# Policy\nThe audit reserve is reviewed quarterly.\n", "utf8");
      writeFileSync(join(dir, "invoice.pdf"), PDF);
      const outPath = join(dir, "bundle.json");
      const h = makeIo();
      expect(await runCli(["build", dir, "--issuer", "acme", "--tenant", "t1", "--out", outPath], h.io)).toBe(0);
      expect(h.out.join("")).toContain("Built bundle (1 docs");
      expect(h.out.join("")).toContain("skippedBinaryFiles");
      expect(h.err.join("")).toContain("sovereign-pdf-extract");
      const bundle = JSON.parse(readFileSync(outPath, "utf8")) as {
        documents: { title: string }[];
        chunks: { text: string }[];
        skippedBinaryFiles: { path: string; detectedFormat: string; suggestedTool: string }[];
      };
      expect(bundle.documents).toHaveLength(1);
      expect(bundle.documents[0]?.title).toBe("policy.md");
      expect(bundle.chunks.some((c) => c.text.includes("%PDF-"))).toBe(false);
      expect(bundle.chunks.some((c) => c.text.includes("audit reserve"))).toBe(true);
      expect(bundle.skippedBinaryFiles).toEqual([
        {
          path: join(dir, "invoice.pdf"),
          detectedFormat: "pdf",
          suggestedTool: "sovereign-pdf-extract",
        },
      ]);
    });
  });

  it("returns a non-zero exit for an all-binary folder and does not write a junk index", async () => {
    await withTempDir(async (dir) => {
      const folder = join(dir, "inbox");
      mkdirSync(folder);
      writeFileSync(join(folder, "invoice.pdf"), PDF);
      writeFileSync(join(folder, "ledger.xls"), OLE2);
      const outPath = join(dir, "bundle.json");
      const h = makeIo();
      expect(await runCli(["build", folder, "--out", outPath], h.io)).toBe(1);
      expect(existsSync(outPath)).toBe(false);
      expect(h.err.join("")).toContain("no indexable text documents");
      expect(h.err.join("")).toContain("sovereign-file-intake");
      const report = JSON.parse(h.out.join("")) as { skippedBinaryFiles: unknown[] };
      expect(report.skippedBinaryFiles).toHaveLength(2);
    });
  });

  it("still builds from Markdown and extractor JSON, including PDF JSON", async () => {
    await withTempDir(async (dir) => {
      const md = join(dir, "policy.md");
      const pdfJson = join(dir, "lease.json");
      writeFileSync(md, "# Policy\nSee lease terms.\n", "utf8");
      writeFileSync(pdfJson, JSON.stringify({ text: "Page one lease terms\fPage two signature block" }), "utf8");
      const h = makeIo();
      expect(await runCli(["build", md, pdfJson], h.io)).toBe(0);
      const bundle = JSON.parse(h.out.join("")) as { documents: { format: string }[]; skippedBinaryFiles?: unknown };
      expect(bundle.documents.map((d) => d.format).sort()).toEqual(["markdown", "pdf"]);
      expect(bundle.skippedBinaryFiles).toBeUndefined();
    });
  });

  it("loadInputDocument refuses a PDF so library-adjacent CLI ingestion cannot index it", async () => {
    await withTempDir((dir) => {
      const pdfPath = join(dir, "invoice.pdf");
      writeFileSync(pdfPath, PDF);
      expect(() => loadInputDocument(pdfPath, "org", "t1")).toThrow(/sovereign-pdf-extract/);
    });
  });

  it("walks nested folders and still indexes UTF-8 text", async () => {
    await withTempDir(async (dir) => {
      mkdirSync(join(dir, "notes"));
      writeFileSync(join(dir, "notes", "memo.txt"), "Quarterly audit reserve memo.\n", "utf8");
      const h = makeIo();
      expect(await runCli(["build", dir], h.io)).toBe(0);
      const bundle = JSON.parse(h.out.join("")) as { documents: { title: string }[] };
      expect(bundle.documents[0]?.title).toBe("memo.txt");
    });
  });

  it("exits 1 for an empty directory with no indexable documents", async () => {
    await withTempDir(async (dir) => {
      const empty = join(dir, "empty");
      mkdirSync(empty);
      const h = makeIo();
      expect(await runCli(["build", empty], h.io)).toBe(1);
      expect(h.err.join("")).toContain("no indexable text documents");
    });
  });

  it("the built CLI binary skips a PDF the same way", () => {
    if (!existsSync(bin)) return;
    const dir = mkdtempSync(join(tmpdir(), "sovereign-rag-binary-bin-"));
    try {
      const pdfPath = join(dir, "invoice.pdf");
      writeFileSync(pdfPath, PDF);
      const r = spawnSync(process.execPath, [bin, "build", pdfPath], { encoding: "utf8" });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("sovereign-pdf-extract");
      expect(r.stdout).toContain("skippedBinaryFiles");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
