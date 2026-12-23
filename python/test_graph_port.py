"""Synthetic accounting fixture only. Run with -I -B -S and add --demo for JSON."""
from dataclasses import FrozenInstanceError, replace
from hashlib import sha256
import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
from graph_port import Citation, Context, Edge, Graph, Node, Scope


def encoded(record):
    return json.dumps(record, sort_keys=True, separators=(",", ":")).encode("ascii")


def digest(raw):
    return sha256(raw).hexdigest()


# Immutable synthetic source records. The reversal is a separate entry.
DOCUMENT = ("src:S-0003", "sample-item", 12500)
ENTRY = ("je:12", "clearing", "payable", 12500, "supported_by", "src:S-0003")
REVERSAL = ("je:13", "payable", "clearing", 12500, "reverses", "je:12")
LEDGER = ENTRY, REVERSAL


def balances(ledger):
    result = {}
    for _, debit, credit, cents, _, _ in ledger:
        result[debit] = result.get(debit, 0) + cents
        result[credit] = result.get(credit, 0) - cents
    return result


def cite(record):
    return Citation(digest(encoded(record)), record[0] + "#L1")


def fixture(ledger=LEDGER, document=DOCUMENT, issuer="demo", tenant="sample-a", revision="r2"):
    scope = Scope(issuer, tenant)
    docs = () if document is None else (document,)
    nodes = [Node(scope, row[0], cite(row)) for row in (*ledger, *docs)]
    edges = [Edge(scope, row[0], row[4], row[5], cite(row)) for row in ledger]
    context = Context(scope, revision, frozenset(n.evidence for n in nodes))
    return context, nodes, edges


def demo():
    before, original = digest(encoded(LEDGER)), balances(LEDGER)
    context, nodes, edges = fixture()
    graph = Graph.build(context, nodes, edges)
    raw = graph.export(context)
    pin = digest(raw)
    replay = Graph.replay(context, raw, pin)
    result = replay.lookup(context, "je:12")
    support, reversal = result["items"]
    missing, no_docs, links = fixture(document=None, revision="r3")
    gap = Graph.build(missing, no_docs, links).lookup(missing, "je:12")
    blocked = 0
    for rejected in (replace(context, revision="r3"), fixture(tenant="sample-b")[0],
                     fixture(issuer="other")[0], replace(context, allowed=frozenset())):
        try:
            replay.lookup(rejected, "je:12")
        except ValueError:
            blocked += 1
    checks = dict(
        citations=(result["evidence"] == cite(ENTRY).pair() and
                   support["relation"] == "supported_by" and support["peer_evidence"] == cite(DOCUMENT).pair()),
        reversal=(reversal["relation"] == "reverses" and reversal["target"] == ENTRY[0]
                  and reversal["evidence"] == cite(REVERSAL).pair()),
        missing_document=(gap["items"][0]["status"] == "unresolved" and
                          gap["items"][0]["missing"] == [DOCUMENT[0]]),
        roundtrip=(result == graph.lookup(context, "je:12") and replay.export(context) == raw),
        stale_and_scope_refused=(blocked == 4),
        ledger_unchanged=(digest(encoded(LEDGER)) == before and balances(LEDGER) == original
                          and all(x == 0 for x in original.values())),
    )
    return dict(status="SYNTHETIC_ONLY" if all(checks.values()) else "FAIL", checks=checks,
                nodes=len(nodes), edges=len(edges), journal_entries=len(LEDGER), snapshot_sha256=pin,
                live_accounting=False, posting_authority=False)


class TestGraph(unittest.TestCase):
    def setUp(self):
        self.ctx, self.nodes, self.edges = fixture()
        self.graph = Graph.build(self.ctx, self.nodes, self.edges)
        self.raw = self.graph.export(self.ctx)
        self.pin = digest(self.raw)

    def test_synthetic_pilot(self):
        self.assertEqual(demo()["status"], "SYNTHETIC_ONLY")
        self.assertNotIn(b"clearing", self.raw)
        self.assertNotIn(b"sample-item", self.raw)
        self.assertNotIn(b'"12500"', self.raw)

    def test_reversal_preserves_original(self):
        before, nodes, edges = fixture((ENTRY,), revision="r1")
        prior = Graph.build(before, nodes, edges)
        self.assertNotEqual(balances((ENTRY,)), balances(LEDGER))
        self.assertEqual(prior.lookup(before, ENTRY[0])["evidence"], self.graph.lookup(self.ctx, ENTRY[0])["evidence"])
        self.assertEqual(prior.lookup(before, REVERSAL[0])["status"], "missing")
        self.assertRaises(ValueError, prior.lookup, self.ctx, ENTRY[0])
        self.assertEqual(self.graph.lookup(self.ctx, DOCUMENT[0])["items"][0]["source"], ENTRY[0])

    def test_no_ledger_or_snapshot_mutation(self):
        before = digest(encoded(LEDGER))
        self.nodes.clear()
        self.edges.clear()
        reply = self.graph.lookup(self.ctx, ENTRY[0])
        reply["items"][0]["evidence"][0] = "modified"
        reply["items"].clear()
        self.assertRaises(FrozenInstanceError, setattr, self.ctx, "revision", "r3")
        self.assertEqual(self.raw, self.graph.export(self.ctx))
        self.assertEqual(2, self.graph.lookup(self.ctx, ENTRY[0])["total"])
        self.assertEqual(digest(encoded(LEDGER)), before)

    def test_same_key_different_tenant(self):
        other, nodes, edges = fixture(((ENTRY[0], "cash", "fees", 5, *ENTRY[4:]),),
                                      (DOCUMENT[0], "other", 5), tenant="sample-b")
        second = Graph.build(other, nodes, edges)
        self.assertNotEqual(second.lookup(other, ENTRY[0])["evidence"], self.graph.lookup(self.ctx, ENTRY[0])["evidence"])
        self.assertRaises(ValueError, second.lookup, self.ctx, ENTRY[0])
        self.assertRaises(ValueError, Graph.build, self.ctx, nodes, self.edges)
        self.assertRaises(ValueError, Graph.build, self.ctx, self.nodes, edges)

    def test_wrong_scope_revision_or_withdrawal(self):
        for other in (fixture(issuer="other")[0], fixture(tenant="sample-b")[0],
                      replace(self.ctx, revision="r3"), replace(self.ctx, allowed=frozenset())):
            self.assertRaises(ValueError, self.graph.lookup, other, ENTRY[0])
            self.assertRaises(ValueError, self.graph.export, other)
            self.assertRaises(ValueError, Graph.replay, other, self.raw, self.pin)

    def test_unauthorized_citations(self):
        entry = self.nodes[0]
        for c in (cite(DOCUMENT), replace(entry.evidence, anchor="je:12#L2"),
                  replace(entry.evidence, digest=digest(b"changed"))):
            self.assertRaises(ValueError, Graph.build, self.ctx, [replace(entry, evidence=c)], [])
            self.assertRaises(ValueError, Graph.build, self.ctx, [], [replace(self.edges[0], evidence=c)])
        conflict = replace(entry.evidence, digest=digest(b"other"))
        self.assertRaises(ValueError, replace, self.ctx, allowed=self.ctx.allowed | {conflict})
        self.assertRaises(ValueError, Context, self.ctx.scope, "r2", set(self.ctx.allowed))

    def test_missing_endpoints_survive_export(self):
        graph = Graph.build(self.ctx, [], self.edges)
        raw = graph.export(self.ctx)
        again = Graph.replay(self.ctx, raw, digest(raw))
        found = again.lookup(self.ctx, DOCUMENT[0])
        self.assertEqual(found["status"], "missing")
        self.assertIsNone(found["evidence"])
        row, = found["items"]
        self.assertEqual(row["status"], "unresolved")
        self.assertEqual(row["missing"], [ENTRY[0], DOCUMENT[0]])
        self.assertIsNone(row["peer_evidence"])
        self.assertEqual(row["evidence"], cite(ENTRY).pair())
        self.assertEqual(again.lookup(self.ctx, "src:unknown")["total"], 0)

    def test_paging_without_expansion(self):
        rows = [replace(self.edges[0], target=f"src:synthetic-{i:03}") for i in range(90)]
        graph = Graph.build(self.ctx, self.nodes, rows[::-1])
        targets, offset = [], 0
        while offset is not None:
            page = graph.lookup(self.ctx, ENTRY[0], offset=offset)
            self.assertLessEqual(len(page["items"]), 8)
            targets.extend(row["target"] for row in page["items"])
            offset = page["next_offset"]
        self.assertEqual(targets, [row.target for row in rows])
        for size in (False, 0, -1, 33, "3"):
            self.assertRaises(ValueError, graph.lookup, self.ctx, ENTRY[0], limit=size)
        self.assertRaises(ValueError, graph.lookup, self.ctx, ENTRY[0], offset=-1)

    def test_key_and_inventory_guards(self):
        for key in ("12", "je:12/other", "je:12:tenant", "je:12\n", "JE:12", 12):
            self.assertRaises(ValueError, self.graph.lookup, self.ctx, key)
        self.assertRaises(ValueError, Graph.build, self.ctx, self.nodes * 2, [])
        self.assertRaises(ValueError, Graph.build, self.ctx, [], self.edges * 2)
        self.assertRaises(ValueError, Graph.build, self.ctx, [], [replace(self.edges[0], relation="../other")])
        self.assertRaises(ValueError, Scope, "", "test")
        self.assertRaises(ValueError, Citation, self.pin, "je:12#L0")

    def test_canonical_replay_and_pin(self):
        permuted = Graph.build(self.ctx, self.nodes[::-1], self.edges[::-1])
        self.assertEqual(permuted.export(self.ctx), self.raw)
        self.assertRaises(ValueError, Graph.replay, self.ctx, self.raw, digest(b"wrong"))
        self.assertRaises(ValueError, Graph.replay, self.ctx, self.raw.replace(b"reverses", b"replaces"), self.pin)
        for bad in (self.raw + b"\n", b"null", b"\xff", b"[]", b'{"schema":1,' + self.raw[1:]):
            self.assertRaises(ValueError, Graph.replay, self.ctx, bad, digest(bad))

    def test_replay_rechecks_content_even_with_matching_digest(self):
        bad = json.loads(self.raw)
        bad["edges"][0][-1] = [DOCUMENT[0]]
        other = json.loads(self.raw)
        other["nodes"][0][1] = digest(b"unauthorized")
        for doc in (bad, other, dict(json.loads(self.raw), schema=2), dict(json.loads(self.raw), extra=True)):
            raw = encoded(doc)
            self.assertRaises(ValueError, Graph.replay, self.ctx, raw, digest(raw))


if __name__ == "__main__":
    if sys.argv[1:] == ["--demo"]:
        result = demo()
        print(json.dumps(result, sort_keys=True))
        sys.exit(0 if result["status"] == "SYNTHETIC_ONLY" else 1)
    unittest.main()
