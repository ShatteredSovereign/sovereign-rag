/**
 * Markdown and plain-text ingestion adapter.
 *
 * Extracts heading sections, line-range spans, and explicit node links
 * (\`[[rel:type:id]]\` or \`[label](type:id)\`) while computing the SHA-256 digest
 * of the raw source bytes.
 *
 * @packageDocumentation
 */

import { sha256Hex } from "../graphPort.js";
import type { DocumentLink, DocumentSection, IngestedDocument } from "../types.js";

const HEADING_RE = /^(#{1,6})\s+(.+?)\s*$/;
const WIKI_LINK_RE = /\[\[(?:([A-Za-z0-9][A-Za-z0-9_-]{0,79}):)?([a-z][a-z0-9_-]{0,30}:[A-Za-z0-9][A-Za-z0-9_.-]{0,79})\]\]/g;
const MD_KEY_LINK_RE = /\[[^\]]+\]\(([a-z][a-z0-9_-]{0,30}:[A-Za-z0-9][A-Za-z0-9_.-]{0,79})\)/g;

/** Input options for ingesting a Markdown or plain-text document. */
export interface MarkdownIngestInput {
  /** Valid graph record key (e.g. \`doc:handbook\`). */
  docKey: string;
  /** Scope issuer. */
  issuer: string;
  /** Scope tenant. */
  tenant: string;
  /** Human-readable document title or filename. */
  title: string;
  /** Raw UTF-8 text or raw bytes. */
  content: string | Uint8Array;
  /** Treat input as plain text (disables heading parsing) when true. Default: false. */
  plainText?: boolean;
}

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

interface LinkAccumulator {
  seen: Set<string>;
  links: DocumentLink[];
}

function addUniqueLink(acc: LinkAccumulator, link: DocumentLink): void {
  const dedup = link.relation + "\0" + link.target;
  if (!acc.seen.has(dedup)) {
    acc.seen.add(dedup);
    acc.links.push(link);
  }
}

function collectLineLinks(lineText: string, lineNum: number, acc: LinkAccumulator): void {
  for (const match of lineText.matchAll(WIKI_LINK_RE)) {
    if (match[2]) addUniqueLink(acc, { relation: match[1] ?? "references", target: match[2], line: lineNum });
  }
  for (const match of lineText.matchAll(MD_KEY_LINK_RE)) {
    if (match[1]) addUniqueLink(acc, { relation: "references", target: match[1], line: lineNum });
  }
}

function extractLinks(lines: readonly string[]): DocumentLink[] {
  const acc: LinkAccumulator = { seen: new Set<string>(), links: [] };
  for (let i = 0; i < lines.length; i += 1) {
    collectLineLinks(lines[i] ?? "", i + 1, acc);
  }
  return acc.links;
}

function collectHeadings(lines: readonly string[]): { label: string; startLine: number }[] {
  const headings: { label: string; startLine: number }[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = HEADING_RE.exec(lines[i] ?? "");
    if (m?.[2]) headings.push({ label: m[2].trim(), startLine: i + 1 });
  }
  return headings;
}

function extractMarkdownSections(lines: readonly string[], defaultTitle: string): DocumentSection[] {
  const headings = collectHeadings(lines);
  if (headings.length === 0) {
    return [{ label: defaultTitle, startLine: 1, endLine: Math.max(1, lines.length) }];
  }
  const sections: DocumentSection[] = [];
  const first = headings[0];
  if (first && first.startLine > 1) {
    sections.push({ label: defaultTitle, startLine: 1, endLine: first.startLine - 1 });
  }
  for (let i = 0; i < headings.length; i += 1) {
    const curr = headings[i];
    if (!curr) continue;
    const nextStart = headings[i + 1]?.startLine;
    const endLine = nextStart !== undefined ? nextStart - 1 : Math.max(curr.startLine, lines.length);
    sections.push({ label: curr.label, startLine: curr.startLine, endLine });
  }
  return sections;
}

function decodeMarkdownBytes(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("markdown input is not valid UTF-8");
  }
}

function rejectHostileText(text: string): void {
  if (text.includes("\0")) {
    throw new Error("markdown input contains a NUL byte");
  }
}

/** Ingest a Markdown or plain-text document into a normalized \`IngestedDocument\`. */
export function ingestMarkdown(input: MarkdownIngestInput): IngestedDocument {
  const rawBytes =
    typeof input.content === "string" ? new TextEncoder().encode(input.content) : input.content;
  const rawText = typeof input.content === "string" ? input.content : decodeMarkdownBytes(input.content);
  rejectHostileText(rawText);
  const text = normalizeNewlines(rawText);
  const lines = text.split("\n");
  const sections = input.plainText
    ? [{ label: input.title, startLine: 1, endLine: Math.max(1, lines.length) }]
    : extractMarkdownSections(lines, input.title);

  return {
    docKey: input.docKey,
    issuer: input.issuer,
    tenant: input.tenant,
    format: input.plainText ? "text" : "markdown",
    title: input.title,
    digest: sha256Hex(rawBytes),
    text,
    sections,
    links: extractLinks(lines),
  };
}
