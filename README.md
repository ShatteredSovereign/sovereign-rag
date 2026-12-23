# sovereign-rag

Local-first cited knowledge graph, deterministic chunking, Okapi BM25 keyword retrieval, and read-only local web viewer with byte-for-byte TypeScript and Python parity.

Zero runtime dependencies. Zero embeddings, vector databases, or background network calls.

![sovereign-rag terminal demo](docs/demo.gif)

## What It Does

- **Cited Graph Core (`src/graphPort.ts` + `python/graph_port.py`)**: Scoped `(issuer, tenant)` projections where every node and edge carries a SHA-256 + `record#Lline` citation verified against an explicit grant. Missing endpoints stay explicitly marked as `unresolved` across canonical export and replay. TypeScript and Python produce identical byte-for-byte canonical ASCII JSON exports and SHA-256 digests.
- **Deterministic Chunking (`src/chunker.ts`)**: Line-aligned, section- and page-aware chunking with canonical SHA-256 chunk IDs and bounded line overlap.
- **Deterministic BM25 Retrieval (`src/retriever.ts`)**: Offline keyword retrieval with strict `(issuer, tenant)` isolation, per-term `queryTrace` (TF, DF, IDF, contribution), deterministic `chunkId` tie-breaking, and inherited extraction review flags.
- **Ingestion Adapters (`src/adapters/`)**:
  - Markdown / plain text (heading sections and `[[relation:type:id]]` / `[label](type:id)` links)
  - OOXML JSON from `sovereign-ooxml-text-extract` v0.3.0 (sheet/slide/section boundaries + `review.tier` / `review.flags`)
  - PDF JSON from `sovereign-pdf-extract` (`\f` page boundaries, page numbers + `review.tier` / `review.flags`)
- **Read-Only Local Web Viewer (`src/viewer.ts`)**: Binds strictly to `127.0.0.1`, validates incoming `Host` headers against DNS rebinding, enforces `GET`/`HEAD` only (HTTP 405 on mutations), serves zero external assets, and applies `Content-Security-Policy: default-src 'none'; script-src 'self'` with strict HTML escaping.

## CLI Quick Start

```bash
npx sovereign-rag build docs/policy.md extracted/budget.json extracted/lease.json \
  --issuer acme --tenant ledger-2026 --revision r1 --out bundle.json

npx sovereign-rag check bundle.json
npx sovereign-rag lookup bundle.json doc:policy
npx sovereign-rag search bundle.json "audit reserve"
npx sovereign-rag export bundle.json --out snapshot.json
npx sovereign-rag replay bundle.json snapshot.json --sha256 <hex>
npx sovereign-rag serve bundle.json --port 4173
```

Manual-only update check (the only command that makes a network call):

```bash
npx sovereign-rag check-update --json
```

Privacy-preserving feedback URL generator (redacts local paths and token shapes):

```bash
npx sovereign-rag feedback --kind bug --title "Issue title" --summary "Details"
```

## Verification

```bash
npm ci
npm run verify
```

Runs strict TypeScript typecheck, ESLint (`--max-warnings 0`), Vitest with V8 coverage (`>=85%` branches, `>=90%` lines), cross-language TS/Python parity tests, Python `unittest`, and ESM build.

Versioned JSON conformance vectors live in [conformance/](conformance/README.md), and the Python reference port passes the graph vectors too. Measured benchmark and stress results, with the one command to reproduce them, are in [docs/benchmarks.md](docs/benchmarks.md).

## Known Limits

- Keyword/BM25 retrieval is lexical, not semantic; synonyms require explicit query terms or graph links.
- `Graph` enforces single-scope projections and citation integrity, but cannot authenticate callers, discover newer revisions, or verify factual truth outside the cited bytes.
- The local web viewer is strictly read-only and single-host (`127.0.0.1`); do not expose it behind a public reverse proxy.

## License

MIT — Copyright (c) 2026 Tyler Tolbert.
