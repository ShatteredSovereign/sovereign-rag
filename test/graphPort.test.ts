import { describe, expect, it } from "vitest";
import {
  Citation,
  Context,
  EdgeRecord,
  Graph,
  NodeRecord,
  Scope,
  canonicalJsonBytes,
  sha256Hex,
} from "../src/graphPort.js";

function fakeSha(char: string): string {
  return char.repeat(64);
}

describe("GraphPort core contract", () => {
  it("enforces scope, tenant, revision, and withdrawal isolation", () => {
    const scopeA = new Scope("org-a", "tenant-1");
    const scopeB = new Scope("org-a", "tenant-2");
    const c1 = new Citation(fakeSha("a"), "doc:one#L1");
    const c2 = new Citation(fakeSha("b"), "doc:one#L2");
    const ctxA = new Context(scopeA, "r1", [c1, c2]);
    const ctxB = new Context(scopeB, "r1", [c1, c2]);
    const ctxRev2 = new Context(scopeA, "r2", [c1, c2]);
    const ctxWithdrawn = new Context(scopeA, "r1", [c1]);

    const g = Graph.build(
      ctxA,
      [new NodeRecord(scopeA, "doc:one", c1)],
      [new EdgeRecord(scopeA, "doc:one", "cites", "doc:two", c2)],
    );

    expect(g.lookup(ctxA, "doc:one").status).toBe("found");
    expect(() => g.lookup(ctxB, "doc:one")).toThrow(/scope or snapshot changed/);
    expect(() => g.lookup(ctxRev2, "doc:one")).toThrow(/scope or snapshot changed/);
    expect(() => g.lookup(ctxWithdrawn, "doc:one")).toThrow(/scope or snapshot changed/);
    expect(() => Graph.build(ctxA, [new NodeRecord(scopeB, "doc:one", c1)], [])).toThrow(
      /scope mismatch/,
    );
  });

  it("rejects unauthorized citations, mismatched anchors, duplicates, and ambiguous anchors", () => {
    const scope = new Scope("org", "t1");
    const c1 = new Citation(fakeSha("1"), "doc:a#L1");
    const c1Alt = new Citation(fakeSha("2"), "doc:a#L1");
    const cOther = new Citation(fakeSha("3"), "doc:b#L1");

    expect(() => new Context(scope, "r1", [c1, c1Alt])).toThrow(/ambiguous anchor/);
    const ctx = new Context(scope, "r1", [c1]);
    expect(() => Graph.build(ctx, [new NodeRecord(scope, "doc:a", cOther)], [])).toThrow(
      /citation not allowed/,
    );
    const ctxBoth = new Context(scope, "r1", [c1, cOther]);
    expect(() => Graph.build(ctxBoth, [new NodeRecord(scope, "doc:a", cOther)], [])).toThrow(
      /citation points elsewhere/,
    );
    expect(() =>
      Graph.build(ctx, [new NodeRecord(scope, "doc:a", c1), new NodeRecord(scope, "doc:a", c1)], []),
    ).toThrow(/duplicate node/);
    expect(() =>
      Graph.build(
        ctx,
        [new NodeRecord(scope, "doc:a", c1)],
        [
          new EdgeRecord(scope, "doc:a", "rel", "doc:b", c1),
          new EdgeRecord(scope, "doc:a", "rel", "doc:b", c1),
        ],
      ),
    ).toThrow(/duplicate edge/);
  });

  it("preserves unresolved links across export and replay and rejects tampered snapshots", () => {
    const scope = new Scope("issuer", "tenant");
    const c1 = new Citation(fakeSha("a"), "doc:a#L1");
    const c2 = new Citation(fakeSha("b"), "doc:a#L4");
    const ctx = new Context(scope, "r1", [c1, c2]);
    const g = Graph.build(
      ctx,
      [new NodeRecord(scope, "doc:a", c1)],
      [new EdgeRecord(scope, "doc:a", "references", "doc:missing", c2)],
    );

    const bytes = g.export(ctx);
    const digest = sha256Hex(bytes);
    const replayed = Graph.replay(ctx, bytes, digest);

    const missingLookup = replayed.lookup(ctx, "doc:missing");
    expect(missingLookup.status).toBe("missing");
    expect(missingLookup.items).toHaveLength(1);
    expect(missingLookup.items[0]?.status).toBe("unresolved");
    expect(missingLookup.items[0]?.missing).toEqual(["doc:missing"]);
    expect(replayed.unresolvedEdges(ctx)).toHaveLength(1);

    // Tamper 1 byte -> digest mismatch
    const tampered = new Uint8Array(bytes);
    tampered[0] = (tampered[0] ?? 0) ^ 1;
    expect(() => Graph.replay(ctx, tampered, digest)).toThrow(/snapshot digest mismatch/);

    // Noncanonical whitespace with matching digest -> rejected
    const pretty = new TextEncoder().encode(
      JSON.stringify(JSON.parse(new TextDecoder("ascii").decode(bytes)), null, 2),
    );
    expect(() => Graph.replay(ctx, pretty, sha256Hex(pretty))).toThrow(
      /noncanonical or inconsistent snapshot/,
    );
  });

  it("supports paging without expanding missing nodes and ASCII-escapes canonical JSON", () => {
    const scope = new Scope("issuer", "tenant");
    const c1 = new Citation(fakeSha("c"), "doc:hub#L1");
    const ctx = new Context(scope, "r1", [c1]);
    const edges = Array.from({ length: 5 }, (_, i) =>
      new EdgeRecord(scope, "doc:hub", "links", `doc:t${String(i)}`, c1),
    );
    const g = Graph.build(ctx, [new NodeRecord(scope, "doc:hub", c1)], edges);

    const page1 = g.lookup(ctx, "doc:hub", { limit: 2, offset: 0 });
    expect(page1.items).toHaveLength(2);
    expect(page1.total).toBe(5);
    expect(page1.next_offset).toBe(2);

    const page3 = g.lookup(ctx, "doc:hub", { limit: 2, offset: 4 });
    expect(page3.items).toHaveLength(1);
    expect(page3.next_offset).toBeNull();

    const ascii = new TextDecoder("ascii").decode(canonicalJsonBytes({ b: "café", a: 1 }));
    expect(ascii).toBe('{"a":1,"b":"caf\\u00e9"}');
    expect(() => canonicalJsonBytes(Number.NaN)).toThrow(/NaN/);
  });
});
