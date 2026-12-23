import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCase } from "./conformanceRunner.js";

interface ManifestCase {
  id: string;
  category: "happy" | "edge" | "hostile";
  description: string;
  input: string;
  expected: string;
}

interface Manifest {
  conformanceVersion: string;
  suite: string;
  cases: ManifestCase[];
}

const CONFORMANCE_DIR = join(process.cwd(), "conformance");
const manifest = JSON.parse(readFileSync(join(CONFORMANCE_DIR, "manifest.json"), "utf8")) as Manifest;

function readJson(rel: string): unknown {
  return JSON.parse(readFileSync(join(CONFORMANCE_DIR, rel), "utf8")) as unknown;
}

describe("JSON conformance suite (conformance/)", () => {
  it("loads a valid v1.0 manifest covering happy, edge and hostile cases", () => {
    expect(manifest.conformanceVersion).toBe("1.0");
    expect(manifest.suite).toBe("sovereign-rag");
    const categories = new Set(manifest.cases.map((c) => c.category));
    expect([...categories].sort()).toEqual(["edge", "happy", "hostile"]);
    expect(new Set(manifest.cases.map((c) => c.id)).size).toBe(manifest.cases.length);
  });

  for (const entry of manifest.cases) {
    it("[" + entry.category + "] " + entry.id + ": " + entry.description, () => {
      const input = readJson(entry.input) as { operation: string };
      expect(runCase(input)).toEqual(readJson(entry.expected));
    });
  }

  it("python/graph_port.py passes every graph conformance vector identically", () => {
    const py = process.platform === "win32" ? "python" : "python3";
    const r = spawnSync(py, [join("python", "check_conformance.py")], { cwd: process.cwd(), encoding: "utf8" });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    const graphCases = manifest.cases.filter((c) => (readJson(c.input) as { operation: string }).operation.startsWith("graph_"));
    expect(graphCases.length).toBeGreaterThanOrEqual(8);
    expect(r.stdout).toContain("PYTHON_CONFORMANCE_OK " + String(graphCases.length));
  });
});
