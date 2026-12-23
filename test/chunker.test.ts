import { describe, expect, it } from 'vitest';

import { chunkDocument } from '../src/chunker.js';
import type { Chunk, IngestedDocument } from '../src/types.js';

const UNIT_LINE = 'aaaaaa';

function makeDoc(overrides: Partial<IngestedDocument>): IngestedDocument {
  const base: IngestedDocument = {
    docKey: 'doc:a',
    issuer: 'org',
    tenant: 't1',
    format: 'markdown',
    title: 'Doc A',
    digest: 'a'.repeat(64),
    text: '',
    sections: [],
    links: [],
  };
  return { ...base, ...overrides };
}

function numberedLines(count: number, prefix: string): string[] {
  const lines: string[] = [];
  for (let index = 1; index <= count; index += 1) {
    lines.push(`${prefix}${String(index)}`);
  }
  return lines;
}

function uniformLines(count: number, length: number): string[] {
  const lines: string[] = [];
  for (let index = 0; index < count; index += 1) {
    lines.push('a'.repeat(length));
  }
  return lines;
}

function ranges(chunks: Chunk[]): string[] {
  return chunks.map((chunk): string => `${String(chunk.startLine)}-${String(chunk.endLine)}`);
}

function chunkIds(chunks: Chunk[]): string[] {
  return chunks.map((chunk): string => chunk.chunkId);
}

function citations(chunks: Chunk[]): string[][] {
  return chunks.map((chunk): string[] => [...chunk.citation]);
}

function texts(chunks: Chunk[]): string[] {
  return chunks.map((chunk): string => chunk.text);
}

function labels(chunks: Chunk[]): string[] {
  return chunks.map((chunk): string => chunk.section ?? '');
}

function hasPage(chunks: Chunk[]): boolean[] {
  return chunks.map((chunk): boolean => 'page' in chunk);
}

function hasReview(chunks: Chunk[]): boolean[] {
  return chunks.map((chunk): boolean => 'review' in chunk);
}

describe('chunkDocument', () => {
  it('is deterministic for identical inputs', () => {
    const doc = makeDoc({ text: 'alpha\nbeta\ngamma\ndelta' });
    const first = chunkDocument(doc);
    const second = chunkDocument(doc);
    expect(chunkIds(first)).toEqual(chunkIds(second));
    expect(citations(first)).toEqual(citations(second));
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(first[0]?.chunkId).toMatch(/^[0-9a-f]{64}$/);
  });

  it('emits the citation pair [digest, docKey#LstartLine]', () => {
    const doc = makeDoc({ text: 'one\ntwo\nthree' });
    const chunks = chunkDocument(doc, { maxChars: 32 });
    expect(citations(chunks)).toEqual([['a'.repeat(64), 'doc:a#L1']]);
  });

  it('uses default maxChars of 800 and default overlapLines of 2', () => {
    const doc = makeDoc({ text: uniformLines(100, 10).join('\n') });
    const defaulted = chunkDocument(doc);
    const explicit = chunkDocument(doc, { maxChars: 800, overlapLines: 2 });
    expect(defaulted).toEqual(explicit);
    expect(defaulted.length).toBeGreaterThan(1);
  });

  it('splits multi-section markdown by declared section ranges', () => {
    const text = [
      '# Title',
      'intro line',
      '## Section A',
      'a1',
      'a2',
      '## Section B',
      'b1',
      'b2',
    ].join('\n');
    const doc = makeDoc({
      text,
      sections: [
        { label: 'header', startLine: 1, endLine: 2 },
        { label: 'section-a', startLine: 3, endLine: 5 },
        { label: 'section-b', startLine: 6, endLine: 8 },
      ],
    });
    const chunks = chunkDocument(doc, { maxChars: 32 });
    expect(labels(chunks)).toEqual(['header', 'section-a', 'section-b']);
    expect(ranges(chunks)).toEqual(['1-2', '3-5', '6-8']);
  });

  it('propagates pdf page numbers onto chunks', () => {
    const doc = makeDoc({
      text: 'page one text\npage two text',
      sections: [
        { label: 'p1', startLine: 1, endLine: 1, page: 1 },
        { label: 'p2', startLine: 2, endLine: 2, page: 2 },
      ],
    });
    const chunks = chunkDocument(doc);
    expect(chunks).toHaveLength(2);
    expect(chunks.map((chunk): number | undefined => chunk.page)).toEqual([1, 2]);
    expect(hasPage(chunks)).toEqual([true, true]);
  });

  it('omits optional page and review properties when they are undefined', () => {
    const chunks = chunkDocument(makeDoc({ text: 'hello world' }));
    expect(chunks).toHaveLength(1);
    expect(hasPage(chunks)).toEqual([false]);
    expect(hasReview(chunks)).toEqual([false]);
  });

  it('applies overlapLines between consecutive chunks of the same section', () => {
    const doc = makeDoc({ text: numberedLines(8, UNIT_LINE).join('\n') });
    const overlapping = chunkDocument(doc, { maxChars: 32, overlapLines: 2 });
    expect(ranges(overlapping)).toEqual(['1-4', '3-6', '5-8']);
    expect(overlapping.map((chunk): string[] => chunk.text.split('\n'))).toEqual([
      ['aaaaaa1', 'aaaaaa2', 'aaaaaa3', 'aaaaaa4'],
      ['aaaaaa3', 'aaaaaa4', 'aaaaaa5', 'aaaaaa6'],
      ['aaaaaa5', 'aaaaaa6', 'aaaaaa7', 'aaaaaa8'],
    ]);
    const none = chunkDocument(doc, { maxChars: 32, overlapLines: 0 });
    expect(ranges(none)).toEqual(['1-4', '5-8']);
  });

  it('always advances at least one line even when overlapLines exceeds chunk size', () => {
    const doc = makeDoc({ text: numberedLines(8, UNIT_LINE).join('\n') });
    const chunks = chunkDocument(doc, { maxChars: 32, overlapLines: 10 });
    expect(ranges(chunks)).toEqual(['1-4', '2-5', '3-6', '4-7', '5-8']);
  });

  it('emits an oversized single line as its own chunk without truncation', () => {
    const long = 'x'.repeat(200);
    const doc = makeDoc({ text: `${long}\nshort` });
    const chunks = chunkDocument(doc, { maxChars: 32 });
    expect(texts(chunks)).toEqual([long, 'short']);
    expect(ranges(chunks)).toEqual(['1-1', '2-2']);
  });

  it('propagates review metadata to every chunk', () => {
    const doc = makeDoc({
      text: 'one\ntwo',
      review: { tier: 'review_required', flags: [{ code: 'hidden_sheet', severity: 'high', message: 'Hidden' }] },
    });
    const chunks = chunkDocument(doc, { maxChars: 32 });
    expect(chunks.map((chunk): string | undefined => chunk.review?.tier)).toEqual(['review_required']);
    expect(hasReview(chunks)).toEqual([true]);
  });

  it('returns no chunks for empty or whitespace-only documents', () => {
    expect(chunkDocument(makeDoc({ text: '' }))).toEqual([]);
    expect(chunkDocument(makeDoc({ text: '   \n\t\n  ' }))).toEqual([]);
    expect(chunkDocument(makeDoc({ text: '\n\n' }))).toEqual([]);
  });

  it('rejects invalid maxChars values', () => {
    const doc = makeDoc({ text: 'one' });
    expect(() => {
      chunkDocument(doc, { maxChars: 31 });
    }).toThrow(/maxChars/);
    expect(() => {
      chunkDocument(doc, { maxChars: 0 });
    }).toThrow(/maxChars/);
    expect(() => {
      chunkDocument(doc, { maxChars: -5 });
    }).toThrow(/maxChars/);
    expect(() => {
      chunkDocument(doc, { maxChars: 32.5 });
    }).toThrow(/maxChars/);
    expect(() => {
      chunkDocument(doc, { maxChars: Number.NaN });
    }).toThrow(/maxChars/);
    expect(() => {
      chunkDocument(doc, { maxChars: Number.POSITIVE_INFINITY });
    }).toThrow(/maxChars/);
  });

  it('rejects invalid overlapLines values', () => {
    const doc = makeDoc({ text: 'one' });
    expect(() => {
      chunkDocument(doc, { overlapLines: -1 });
    }).toThrow(/overlapLines/);
    expect(() => {
      chunkDocument(doc, { overlapLines: 1.5 });
    }).toThrow(/overlapLines/);
    expect(() => {
      chunkDocument(doc, { overlapLines: Number.NaN });
    }).toThrow(/overlapLines/);
    expect(() => {
      chunkDocument(doc, { overlapLines: Number.NEGATIVE_INFINITY });
    }).toThrow(/overlapLines/);
  });

  it('accepts the minimum valid maxChars and zero overlap', () => {
    const doc = makeDoc({ text: numberedLines(4, UNIT_LINE).join('\n') });
    const chunks = chunkDocument(doc, { maxChars: 32, overlapLines: 0 });
    expect(ranges(chunks)).toEqual(['1-4']);
    expect(texts(chunks)).toEqual([numberedLines(4, UNIT_LINE).join('\n')]);
  });
});
