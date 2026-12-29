/** Friendly presentation of the built-in welcome document, without changing saved files. */
import type { RagBundle } from "./types.js";

const OLD_WELCOME = [
  /^# Sovereign RAG\s+Local cited knowledge workspace(?: for this Data Folder)?\.?$/,
];
export const WELCOME_TEXT = "# Getting started\n\nWelcome to your document library. Use Search to find information, or choose View document to read a document. Your documents stay on this computer.";
const FILE_EXTENSION = /\.(?:md|markdown|txt|pdf|csv|xlsx|xls|docx|doc|json|xml|ofx|qfx|qbo|txf)$/i;

/** Remove a document file extension from its displayed name. */
export function displayDocumentTitle(title: string): string {
  const cleaned = title.replace(FILE_EXTENSION, "").trim();
  if (cleaned === title) return title;
  return cleaned || "Untitled document";
}

/** Return a viewer-only copy with a friendly welcome document and readable document names. */
export function viewerDisplayBundle(bundle: RagBundle): RagBundle {
  const welcome = new Set<string>();
  for (const doc of bundle.documents) {
    if (doc.docKey !== "doc:starter" || doc.title !== "starter.md") continue;
    const text = bundle.chunks.filter((c) => c.docKey === doc.docKey).map((c) => c.text).join("\n\n").trim();
    if (text === WELCOME_TEXT || OLD_WELCOME.some((pattern) => pattern.test(text))) welcome.add(doc.docKey);
  }
  return {
    ...bundle,
    documents: bundle.documents.map((doc) => ({
      ...doc,
      title: welcome.has(doc.docKey) ? "Getting started" : displayDocumentTitle(doc.title),
    })),
    chunks: bundle.chunks.map((chunk) => welcome.has(chunk.docKey)
      ? { ...chunk, text: WELCOME_TEXT, section: "Getting started" }
      : chunk),
  };
}
