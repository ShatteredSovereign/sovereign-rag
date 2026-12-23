import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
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

const PYTHON_CMD = process.platform === "win32" ? "python" : "python3";
const PYTHON_DIR = resolve(process.cwd(), "python");

interface ParityScenario {
  name: string;
  issuer: string;
  tenant: string;
  revision: string;
  allowed: [string, string][];
  nodes: [string, string, string][];
  edges: [string, string, string, string, string][];
}

function runPythonExport(scenario: ParityScenario): { hex: string; sha256: string } {
  const script = [
    "import hashlib, json, sys",
    `sys.path.insert(0, ${JSON.stringify(PYTHON_DIR)})`,
    "from graph_port import Citation, Context, Edge, Graph, Node, Scope",
    "spec = json.loads(sys.stdin.buffer.read().decode('utf-8'))",
    "scope = Scope(spec['issuer'], spec['tenant'])",
    "allowed = frozenset(Citation(d, a) for d, a in spec['allowed'])",
    "ctx = Context(scope, spec['revision'], allowed)",
    "nodes = [Node(scope, k, Citation(d, a)) for k, d, a in spec['nodes']]",
    "edges = [Edge(scope, s, r, t, Citation(d, a)) for s, r, t, d, a in spec['edges']]",
    "g = Graph.build(ctx, nodes, edges)",
    "raw = g.export(ctx)",
    "digest = hashlib.sha256(raw).hexdigest()",
    "replayed = Graph.replay(ctx, raw, digest)",
    "assert replayed.export(ctx) == raw",
    "print(json.dumps({'hex': raw.hex(), 'sha256': digest}))",
  ].join("\n");

  const out = execFileSync(PYTHON_CMD, ["-c", script], {
    input: JSON.stringify(scenario),
    encoding: "utf8",
  });
  return JSON.parse(out.trim()) as { hex: string; sha256: string };
}

describe("Cross-language parity: TypeScript src/graphPort.ts <-> python/graph_port.py", () => {
  const scenarios: ParityScenario[] = [
    {
      name: "resolved graph with multiple nodes and edges",
      issuer: "acme-corp",
      tenant: "ledger-2026",
      revision: "rev_001",
      allowed: [
        ["a".repeat(64), "doc:policy#L1"],
        ["b".repeat(64), "doc:control#L1"],
        ["a".repeat(64), "doc:policy#L14"],
      ],
      nodes: [
        ["doc:policy", "a".repeat(64), "doc:policy#L1"],
        ["doc:control", "b".repeat(64), "doc:control#L1"],
      ],
      edges: [["doc:policy", "governs", "doc:control", "a".repeat(64), "doc:policy#L14"]],
    },
    {
      name: "unresolved links and unsorted input order",
      issuer: "pilot_issuer",
      tenant: "tenant_beta",
      revision: "r99",
      allowed: [
        ["9".repeat(64), "pdf:invoice-2#L1"],
        ["1".repeat(64), "ooxml:budget#L1"],
        ["1".repeat(64), "ooxml:budget#L7"],
        ["9".repeat(64), "pdf:invoice-2#L3"],
      ],
      nodes: [
        ["pdf:invoice-2", "9".repeat(64), "pdf:invoice-2#L1"],
        ["ooxml:budget", "1".repeat(64), "ooxml:budget#L1"],
      ],
      edges: [
        ["pdf:invoice-2", "references", "doc:unindexed-vendor", "9".repeat(64), "pdf:invoice-2#L3"],
        ["ooxml:budget", "reconciles", "pdf:invoice-2", "1".repeat(64), "ooxml:budget#L7"],
      ],
    },
  ];

  for (const scenario of scenarios) {
    it(`matches Python export byte-for-byte: ${scenario.name}`, () => {
      const py = runPythonExport(scenario);

      const scope = new Scope(scenario.issuer, scenario.tenant);
      const allowed = scenario.allowed.map(([d, a]) => new Citation(d, a));
      const ctx = new Context(scope, scenario.revision, allowed);
      const nodes = scenario.nodes.map(([k, d, a]) => new NodeRecord(scope, k, new Citation(d, a)));
      const edges = scenario.edges.map(
        ([s, r, t, d, a]) => new EdgeRecord(scope, s, r, t, new Citation(d, a)),
      );
      const g = Graph.build(ctx, nodes, edges);
      const tsBytes = g.export(ctx);
      const tsSha = sha256Hex(tsBytes);
      const tsHex = Buffer.from(tsBytes).toString("hex");

      expect(tsSha).toBe(py.sha256);
      expect(tsHex).toBe(py.hex);

      // Replay Python's exact bytes in TypeScript
      const pyBytes = new Uint8Array(Buffer.from(py.hex, "hex"));
      const replayedInTs = Graph.replay(ctx, pyBytes, py.sha256);
      expect(sha256Hex(replayedInTs.export(ctx))).toBe(py.sha256);
    });
  }

  it("matches Python json.dumps byte-for-byte on control characters and non-ASCII unicode (GEM-1)", () => {
    const payload = { text: "line1\nline2\t\"quoted\"\rcafé — 日本語", nested: [true, false, null, 42] };
    const tsBytes = canonicalJsonBytes(payload);
    const pyScript = [
      "import json, sys",
      "obj = json.loads(sys.stdin.buffer.read().decode('utf-8'))",
      "raw = json.dumps(obj, sort_keys=True, separators=(',', ':'), allow_nan=False).encode('ascii')",
      "print(raw.hex())",
    ].join("\n");
    const pyHex = execFileSync(PYTHON_CMD, ["-c", pyScript], {
      input: JSON.stringify(payload),
      encoding: "utf8",
    }).trim();
    expect(Buffer.from(tsBytes).toString("hex")).toBe(pyHex);
  });
});
