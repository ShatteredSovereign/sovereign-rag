#!/usr/bin/env python3
"""Run the graph conformance vectors in conformance/ against python/graph_port.py.

Usage: python python/check_conformance.py
Checks graph_export, graph_lookup and graph_replay cases (including hostile tampers)
against the same expected.json files used by the TypeScript suite.
"""
from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "python"))
from graph_port import Citation, Context, Edge, Graph, Node, Scope  # noqa: E402


def context(spec, tenant=None):
    scope = Scope(spec["issuer"], tenant or spec["tenant"])
    return scope, Context(scope, spec["revision"], frozenset(Citation(d, a) for d, a in spec["allowed"]))


def build(spec, ctx, scope):
    node_scope = Scope(spec["issuer"], spec["nodeScopeTenant"]) if "nodeScopeTenant" in spec else scope
    nodes = [Node(node_scope, k, Citation(d, a)) for k, d, a in spec["nodes"]]
    edges = [Edge(scope, s, r, t, Citation(d, a)) for s, r, t, d, a in spec["edges"]]
    return Graph.build(ctx, nodes, edges)


def graph_export(spec):
    try:
        scope, ctx = context(spec)
        raw = build(spec, ctx, scope).export(ctx)
        return {"ok": True, "canonical": raw.decode("ascii"), "sha256": hashlib.sha256(raw).hexdigest()}
    except ValueError as err:
        return {"ok": False, "error": str(err)}


def graph_lookup(spec):
    try:
        scope, ctx = context(spec)
        g = build(spec, ctx, scope)
        return {"ok": True, "result": g.lookup(ctx, spec["key"], limit=spec.get("limit", 8), offset=spec.get("offset", 0))}
    except ValueError as err:
        return {"ok": False, "error": str(err)}


def graph_replay(spec):
    try:
        scope, ctx = context(spec)
        original = build(spec, ctx, scope).export(ctx)
        data = original
        pin = hashlib.sha256(original).hexdigest()
        use_ctx = ctx
        t = spec["tamper"]
        kind = t["kind"]
        if kind == "flip_byte":
            i = data.index(t["find"].encode("ascii"))
            data = data[:i] + t["replace"].encode("ascii") + data[i + 1:]
        elif kind == "pretty":
            data = json.dumps(json.loads(data.decode("ascii")), indent=2).encode("ascii")
            pin = hashlib.sha256(data).hexdigest()
        elif kind == "wrong_pin":
            pin = "0" * 64
        elif kind == "drop_missing_list":
            doc = json.loads(data.decode("ascii"))
            for e in doc["edges"]:
                e[5] = []
            data = json.dumps(doc).encode("ascii")
            pin = hashlib.sha256(data).hexdigest()
        elif kind == "other_tenant":
            _, use_ctx = context(spec, t["tenant"])
        replayed = Graph.replay(use_ctx, data, pin)
        out = replayed.export(use_ctx)
        return {"ok": True, "sha256": hashlib.sha256(out).hexdigest(), "identicalToOriginal": out == original}
    except ValueError as err:
        return {"ok": False, "error": str(err)}


OPS = {"graph_export": graph_export, "graph_lookup": graph_lookup, "graph_replay": graph_replay}


def main() -> int:
    conf = ROOT / "conformance"
    manifest = json.loads((conf / "manifest.json").read_text(encoding="utf-8"))
    ran = 0
    failures = []
    for case in manifest["cases"]:
        spec = json.loads((conf / case["input"]).read_text(encoding="utf-8"))
        op = spec["operation"]
        if op not in OPS:
            continue
        expected = json.loads((conf / case["expected"]).read_text(encoding="utf-8"))
        actual = OPS[op](spec)
        ran += 1
        if actual != expected:
            failures.append(case["id"])
            print(f"FAIL {case['id']}\n  expected={json.dumps(expected, sort_keys=True)}\n  actual=  {json.dumps(actual, sort_keys=True)}")
    if failures:
        print(f"PYTHON_CONFORMANCE_FAIL {len(failures)} of {ran}")
        return 1
    print(f"PYTHON_CONFORMANCE_OK {ran}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
