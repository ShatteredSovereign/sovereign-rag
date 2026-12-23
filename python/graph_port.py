"""Detached read-only projection, Python 3.10+. No database, application or IO.

A trusted adapter supplies the current scope, revision and allowed source
citations on every call. A citation is the SHA-256 of the original bytes and
an exact record anchor, e.g. item:7#L3. Edges cite their source record.
Each build holds one scope only. No cross-scope links or implicit joins.
Callers independently protect the expected export digest. The graph cannot
authenticate a caller, discover a newer revision or validate a factual claim.
"""

from dataclasses import dataclass, field
from hashlib import sha256
import json
import re
from types import MappingProxyType


_KEY = re.compile(r"[a-z][a-z0-9_-]{0,30}:[A-Za-z0-9][A-Za-z0-9_.-]{0,79}")
_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,79}")
_SHA = re.compile(r"[0-9a-f]{64}")
_LINE = re.compile(r"[1-9][0-9]{0,8}")
_MAX_BYTES = 20 * 1024 * 1024
_MAX_ROWS = 16384
_MAX_PAGE = 32


def _require(ok, message="invalid graph data"):
    if not ok:
        raise ValueError(message)


def _valid(pattern, value):
    return type(value) is str and pattern.fullmatch(value) is not None


def _encode(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("ascii")


@dataclass(frozen=True, slots=True)
class Scope:
    issuer: str
    tenant: str

    def __post_init__(self):
        _require(_valid(_NAME, self.issuer) and _valid(_NAME, self.tenant))


@dataclass(frozen=True, slots=True, order=True)
class Citation:
    digest: str
    anchor: str

    def __post_init__(self):
        _require(_valid(_SHA, self.digest) and type(self.anchor) is str and len(self.anchor) <= 123)
        record, _, line = self.anchor.partition("#L")
        _require(_valid(_KEY, record) and _valid(_LINE, line))

    def pair(self):
        return [self.digest, self.anchor]


@dataclass(frozen=True, slots=True)
class Context:
    scope: Scope
    revision: str
    allowed: frozenset[Citation] = field(repr=False, compare=False)
    _grant: str = field(init=False, repr=False)

    def __post_init__(self):
        _require(type(self.scope) is Scope and _valid(_NAME, self.revision))
        _require(type(self.allowed) is frozenset and len(self.allowed) <= 2 * _MAX_ROWS)
        _require(all(type(c) is Citation for c in self.allowed))
        pairs = [c.pair() for c in sorted(self.allowed)]
        _require(len({anchor for _, anchor in pairs}) == len(pairs), "ambiguous anchor")
        object.__setattr__(self, "_grant", sha256(_encode(pairs)).hexdigest())

    def binding(self):
        return [self.scope.issuer, self.scope.tenant, self.revision, self._grant]


@dataclass(frozen=True, slots=True)
class Node:
    scope: Scope
    key: str
    evidence: Citation


@dataclass(frozen=True, slots=True)
class Edge:
    scope: Scope
    source: str
    relation: str
    target: str
    evidence: Citation


def _check(context, row, key):
    _require(type(row.scope) is Scope and row.scope == context.scope, "scope mismatch")
    _require(_valid(_KEY, key))
    c = row.evidence
    _require(type(c) is Citation and c in context.allowed, "citation not allowed")
    _require(c.anchor.partition("#L")[0] == key, "citation points elsewhere")


def _index(context, nodes, edges):
    _require(type(context) is Context)
    for rows in (nodes, edges):
        _require(type(rows) in (tuple, list) and len(rows) <= _MAX_ROWS, "invalid inventory")
    records, links, adjacency = {}, {}, {}
    for row in nodes:
        _require(type(row) is Node)
        _check(context, row, row.key)
        _require(row.key not in records, "duplicate node")
        records[row.key] = row.evidence
    for row in edges:
        _require(type(row) is Edge)
        _check(context, row, row.source)
        _require(_valid(_KEY, row.target) and _valid(_NAME, row.relation))
        key = row.source, row.relation, row.target
        _require(key not in links, "duplicate edge")
        links[key] = row
    for key in sorted(links):
        row = links[key]
        for endpoint in {row.source, row.target}:
            adjacency.setdefault(endpoint, []).append(row)
    return (MappingProxyType(records), tuple(links[k] for k in sorted(links)),
            MappingProxyType({k: tuple(v) for k, v in adjacency.items()}))


@dataclass(frozen=True, slots=True, init=False, repr=False, eq=False)
class Graph:
    _context: Context
    _nodes: MappingProxyType
    _edges: tuple[Edge, ...]
    _adjacency: MappingProxyType

    def __init__(self, context, nodes, edges):
        records, links, adjacency = _index(context, nodes, edges)
        object.__setattr__(self, "_context", context)
        object.__setattr__(self, "_nodes", records)
        object.__setattr__(self, "_edges", links)
        object.__setattr__(self, "_adjacency", adjacency)

    @classmethod
    def build(cls, context, nodes, edges):
        return cls(context, nodes, edges)

    def _guard(self, context):
        _require(type(context) is Context and context == self._context, "scope or snapshot changed")

    def _missing(self, row):
        return sorted(k for k in {row.source, row.target} if k not in self._nodes)

    def lookup(self, context, key, *, limit=8, offset=0):
        """One hop in either direction. Missing endpoints never become nodes."""
        self._guard(context)
        _require(_valid(_KEY, key) and type(limit) is int and 1 <= limit <= _MAX_PAGE)
        _require(type(offset) is int and 0 <= offset <= _MAX_ROWS)
        rows = self._adjacency.get(key, ())
        items = []
        for row in rows[offset:offset + limit]:
            missing = self._missing(row)
            peer = row.target if key == row.source else row.source
            items.append(dict(source=row.source, relation=row.relation, target=row.target,
                              evidence=row.evidence.pair(), missing=missing,
                              status="unresolved" if missing else "resolved",
                              peer_evidence=self._nodes[peer].pair() if not missing else None))
        end = offset + len(items)
        return dict(scope=[context.scope.issuer, context.scope.tenant], revision=context.revision,
                    key=key, status="found" if key in self._nodes else "missing",
                    evidence=self._nodes[key].pair() if key in self._nodes else None,
                    items=items, total=len(rows), next_offset=end if end < len(rows) else None)

    def export(self, context):
        self._guard(context)
        nodes = [[k, *v.pair()] for k, v in sorted(self._nodes.items())]
        edges = [[e.source, e.relation, e.target, *e.evidence.pair(), self._missing(e)]
                 for e in self._edges]
        return _encode(dict(schema=1, binding=context.binding(), nodes=nodes, edges=edges))

    @classmethod
    def replay(cls, context, data, expected_sha256):
        """Require an external digest and reproduce every byte, including unresolved links."""
        _require(type(context) is Context and type(data) is bytes and len(data) <= _MAX_BYTES)
        _require(_valid(_SHA, expected_sha256) and sha256(data).hexdigest() == expected_sha256,
                 "snapshot digest mismatch")
        try:
            doc = json.loads(data.decode("ascii"))
            _require(type(doc) is dict and doc["binding"] == context.binding(), "scope or snapshot changed")
            for name, width in (("nodes", 3), ("edges", 6)):
                rows = doc[name]
                _require(type(rows) is list and len(rows) <= _MAX_ROWS)
                _require(all(type(r) is list and len(r) == width for r in rows))
            nodes = [Node(context.scope, k, Citation(d, a)) for k, d, a in doc["nodes"]]
            edges = [Edge(context.scope, s, r, t, Citation(d, a)) for s, r, t, d, a, _ in doc["edges"]]
        except (KeyError, TypeError, UnicodeError, json.JSONDecodeError, RecursionError):
            raise ValueError("invalid snapshot") from None
        projection = cls.build(context, nodes, edges)
        _require(projection.export(context) == data, "noncanonical or inconsistent snapshot")
        return projection
