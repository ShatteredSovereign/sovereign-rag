import { describe, expect, it } from "vitest";
import type { RagBundle } from "../src/types.js";
import { buildBundle } from "../src/bundle.js";
import { ingestMarkdown } from "../src/extractors/index.js";
import { startViewerServer } from "../src/viewer.js";
import { displayDocumentTitle, viewerDisplayBundle, WELCOME_TEXT } from "../src/viewerWelcome.js";

function fixture(content: string, title = "starter.md", docKey = "doc:starter"): RagBundle {
  return buildBundle([ingestMarkdown({ docKey, issuer: "local", tenant: "default", title, content })],
    { issuer: "local", tenant: "default", revision: "r1" });
}

describe("Getting started document", () => {
  it.each([
    "# Sovereign RAG\n\nLocal cited knowledge workspace for this Data Folder.\n",
    "# Sovereign RAG\n\nLocal cited knowledge workspace.\n",
    WELCOME_TEXT,
  ])("displays the built-in welcome document in plain language %#", async (content) => {
    const bundle = fixture(content);
    const before = JSON.stringify(bundle);
    const viewer = await startViewerServer(bundle, { port: 0 });
    try {
      const html = await (await fetch(viewer.url)).text();
      expect(html).toContain("Getting started");
      expect(html).not.toContain("starter.md");
      const lookup = await (await fetch(new URL("/api/lookup?key=doc:starter&view=document", viewer.url))).json() as { document: { title: string; text: string } };
      expect(lookup.document.title).toBe("Getting started");
      expect(lookup.document.text).toContain("Welcome to your document library");
      expect(lookup.document.text).not.toContain("# Getting started");
      expect(JSON.stringify(bundle)).toBe(before);
    } finally {
      await viewer.close();
    }
  });

  it("preserves user-written documents while hiding their file extensions", () => {
    const custom = fixture("# My notes\n\nKeep this text.\n");
    expect(viewerDisplayBundle(custom).chunks[0]?.text).toBe(custom.chunks[0]?.text);
    expect(viewerDisplayBundle(custom).documents[0]?.title).toBe("starter");
    expect(displayDocumentTitle("Bank statement.PDF")).toBe("Bank statement");
    expect(displayDocumentTitle(".md")).toBe("Untitled document");
    expect(displayDocumentTitle("Quarterly notes")).toBe("Quarterly notes");
  });
});
