/**
 * Deterministic binary-format detection used before `sovereign-rag build` indexes a file.
 */
import { describe, expect, it } from "vitest";
import {
  detectBinaryFormat,
  formatBinarySkipHint,
  mixedFolderHint,
  skippedBinaryRecord,
} from "../src/binaryDetect.js";

const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n", "utf8");
const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
const OLE2 = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const GIF = Buffer.from("GIF89a........", "ascii");
const WEBP = Buffer.concat([Buffer.from("RIFF", "ascii"), Buffer.from([0x10, 0x00, 0x00, 0x00]), Buffer.from("WEBP", "ascii")]);

describe("detectBinaryFormat", () => {
  it("detects PDF magic bytes and suggests sovereign-pdf-extract", () => {
    expect(detectBinaryFormat(PDF, "invoice.pdf")).toEqual({
      detectedFormat: "pdf",
      suggestedTool: "sovereign-pdf-extract",
    });
  });

  it("classifies OOXML ZIP containers by extension", () => {
    expect(detectBinaryFormat(ZIP, "report.docx")?.detectedFormat).toBe("docx");
    expect(detectBinaryFormat(ZIP, "ledger.xlsx")?.suggestedTool).toBe("sovereign-ooxml-text-extract");
    expect(detectBinaryFormat(ZIP, "deck.pptx")?.detectedFormat).toBe("pptx");
    expect(detectBinaryFormat(ZIP, "archive.zip")?.detectedFormat).toBe("zip");
    expect(detectBinaryFormat(ZIP, "archive.zip")?.suggestedTool).toBe("sovereign-file-intake");
  });

  it("classifies OLE2 legacy Office containers by extension", () => {
    expect(detectBinaryFormat(OLE2, "memo.doc")?.detectedFormat).toBe("doc");
    expect(detectBinaryFormat(OLE2, "ledger.xls")).toEqual({
      detectedFormat: "xls",
      suggestedTool: "sovereign-legacy-office-extract",
    });
    expect(detectBinaryFormat(OLE2, "slides.ppt")?.detectedFormat).toBe("ppt");
    expect(detectBinaryFormat(OLE2, "unknown.bin")?.detectedFormat).toBe("ole2");
  });

  it("detects PNG, JPEG, GIF, and WebP images", () => {
    expect(detectBinaryFormat(PNG, "scan.png")?.detectedFormat).toBe("png");
    expect(detectBinaryFormat(JPEG, "photo.jpg")?.detectedFormat).toBe("jpeg");
    expect(detectBinaryFormat(GIF, "anim.gif")?.detectedFormat).toBe("gif");
    expect(detectBinaryFormat(Buffer.from("GIF87a........", "ascii"), "old.gif")?.detectedFormat).toBe("gif");
    expect(detectBinaryFormat(WEBP, "pic.webp")?.detectedFormat).toBe("webp");
  });

  it("treats NUL bytes in the first 8 KiB as generic binary", () => {
    const nul = Buffer.from("hello\u0000world", "utf8");
    expect(detectBinaryFormat(nul, "notes.txt")).toEqual({
      detectedFormat: "binary",
      suggestedTool: "sovereign-file-intake",
    });
  });

  it("treats invalid UTF-8 and a high control-byte ratio as generic binary", () => {
    expect(detectBinaryFormat(Buffer.from([0xff, 0xfe, 0xfd, 0x41]), "blob.dat")?.detectedFormat).toBe("binary");
    const controls = Buffer.alloc(100, 0x01);
    expect(detectBinaryFormat(controls, "controls.dat")?.detectedFormat).toBe("binary");
  });

  it("accepts Markdown, plain text, and extractor JSON as indexable", () => {
    expect(detectBinaryFormat(Buffer.from("# Policy\nAudit reserve.\n", "utf8"), "policy.md")).toBeNull();
    expect(detectBinaryFormat(Buffer.from("plain note\twith tab\n", "utf8"), "note.txt")).toBeNull();
    expect(detectBinaryFormat(Buffer.from('{"text":"Page one\\fPage two"}', "utf8"), "lease.json")).toBeNull();
    expect(detectBinaryFormat(Buffer.alloc(0), "empty.md")).toBeNull();
  });

  it("does not treat a PDF renamed to .md as Markdown", () => {
    expect(detectBinaryFormat(PDF, "invoice.md")?.detectedFormat).toBe("pdf");
  });
});

describe("binary skip diagnostics", () => {
  it("names the extractor for PDF, including the table-export sibling", () => {
    const detection = detectBinaryFormat(PDF, "invoice.pdf")!;
    const hint = formatBinarySkipHint("invoice.pdf", detection);
    expect(hint).toContain("invoice.pdf");
    expect(hint).toContain("pdf");
    expect(hint).toContain("sovereign-pdf-extract");
    expect(hint).toContain("sovereign-pdf-to-xlsx");
  });

  it("points OOXML and legacy Office files at the matching extractors", () => {
    expect(formatBinarySkipHint("a.docx", detectBinaryFormat(ZIP, "a.docx")!)).toContain("sovereign-ooxml-text-extract");
    expect(formatBinarySkipHint("a.xls", detectBinaryFormat(OLE2, "a.xls")!)).toContain("sovereign-legacy-office-extract");
  });

  it("emits a mixed-folder intake hint only when more than one binary was skipped", () => {
    const pdf = skippedBinaryRecord("invoice.pdf", detectBinaryFormat(PDF, "invoice.pdf")!);
    const xls = skippedBinaryRecord("ledger.xls", detectBinaryFormat(OLE2, "ledger.xls")!);
    expect(mixedFolderHint([pdf])).toBeNull();
    expect(mixedFolderHint([pdf, xls])).toContain("sovereign-file-intake");
    expect(mixedFolderHint([])).toBeNull();
  });
});
