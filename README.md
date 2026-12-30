# sovereign-rag

Cited knowledge graph, deterministic chunking, Okapi BM25 keyword retrieval and a read-only loopback web viewer for Grok Build, with byte-for-byte TypeScript and Python parity. **BYOK-only**: this package ships no model, makes no hosted-model calls, and runs no local inference.

Zero runtime dependencies. Zero embeddings, vector databases, or background network calls.

![sovereign-rag terminal demo](docs/demo.gif)

**Status: 0.2.0. Earlier versions were published on npm under MIT; current and future versions are source-available and are not published to npm.**

## What It Does

- **Cited Graph Core (`src/graphPort.ts` + `python/graph_port.py`)**: Scoped `(issuer, tenant)` projections where every node and edge carries a SHA-256 + `record#Lline` citation verified against an explicit grant. Missing endpoints stay explicitly marked as `unresolved` across canonical export and replay. TypeScript and Python produce identical byte-for-byte canonical ASCII JSON exports and SHA-256 digests.
- **Deterministic Chunking (`src/chunker.ts`)**: Line-aligned, section- and page-aware chunking with canonical SHA-256 chunk IDs and bounded line overlap.
- **Deterministic BM25 Retrieval (`src/retriever.ts`)**: Offline keyword retrieval with strict `(issuer, tenant)` isolation, per-term `queryTrace` (TF, DF, IDF, contribution), deterministic `chunkId` tie-breaking, and inherited extraction review flags.
- **Ingestion Adapters (`src/extractors/`)**:
  - Markdown / plain text (heading sections and `[[relation:type:id]]` / `[label](type:id)` links)
  - OOXML JSON from `sovereign-ooxml-text-extract` v0.3.0 (sheet/slide/section boundaries + `review.tier` / `review.flags`); `truncated`, `entryLimitReached` or non-empty `skippedEntries` mark the document and its chunks `review_required`
  - PDF JSON from `sovereign-pdf-extract` (`\f` page boundaries, page numbers + `review.tier` / `review.flags`); `truncated`, `pageLimitReached` or non-empty `skippedPages` mark the document and its chunks `review_required`
- **Read-Only Local Web Viewer (`src/viewer.ts`)**: Binds strictly to `127.0.0.1`, validates incoming `Host` headers against DNS rebinding, enforces `GET`/`HEAD` only (HTTP 405 on mutations), serves zero external assets, and applies `Content-Security-Policy: default-src 'none'; script-src 'self'` with strict HTML escaping.

> **Source-Available for public code audit, math verification, and non-commercial evaluation.** This repository is part of Sovereign Suite, which is commercial software, not a free MIT npm package. For production or commercial use, get the official Sovereign Suite desktop installer and a license at https://infinitesystems.org.

## Install

sovereign-rag is an **ES module package** and needs **Node.js 22.12 or newer**.

Build it from a checkout of the source:

```sh
cd sovereign-rag   # a checkout of this repository
npm ci
npm run build
node dist/bin.js --help
```

To use the `sovereign-rag` command and the library from another project, pack the build and install the tarball there:

```sh
npm pack
cd ../my-project
npm install ../sovereign-rag/sovereign-rag-0.2.0.tgz
npx sovereign-rag --version
```

The Python reference port (`python/graph_port.py`) needs Python 3.10 or newer and only the standard library.

## Quickstart

```sh
node dist/bin.js build examples/data/policy.md examples/data/budget.ooxml.json examples/data/lease.pdf.json \
  --issuer example-co --tenant fy2026 --revision r1 --out bundle.json

node dist/bin.js check bundle.json
node dist/bin.js lookup bundle.json doc:policy
node dist/bin.js search bundle.json "audit reserve"
node dist/bin.js export bundle.json --out snapshot.json
node dist/bin.js replay bundle.json snapshot.json --sha256 <hex printed by export>
node dist/bin.js serve bundle.json --port 4173
```

`node examples/run.mjs` runs this walkthrough end to end on the synthetic files in [examples/](examples/README.md), and `node examples/library.mjs` does the same from code.

## CLI Reference

```
sovereign-rag <command> [options]
sovereign-rag --help | -h | help | --version | -v

build <file-or-dir...> [--issuer X] [--tenant Y] [--revision R] [--out bundle.json]
check <bundle.json>
lookup <bundle.json> <nodeKey> [--limit N] [--offset N]
search <bundle.json> <query> [--limit N]
export <bundle.json> [--out snapshot.json]
replay <bundle.json> <snapshot.json> --sha256 <hex>
serve <bundle.json> [--port 4173] [--host 127.0.0.1]
feedback [--kind bug|feature] [--title T] [--summary S] [--repro R]
check-update [--changelog PATH] [--manifest PATH] [--from V] [--to V] [--json]
whats-new --state PATH [--dismiss] [--peek] [--changelog PATH] [--json]
update [--dry-run] [--json]
```

- `--help`, `-h`, `help`, and `<command> --help` or `<command> -h` print the full usage and exit 0.
- `--version` and `-v` print the version and exit 0.
- Unknown flags, including `-Z`, `--unknown=1`, and trailing flags after `--help` or `--version`, print an error on stderr and exit 2.
- On an interactive terminal outside CI, `--help` ends with a `Star on GitHub` link and a `Send feedback` line, and `feedback` prints the Star link after the issue URL. Piped output, CI and `--json` never show them.
- Exit codes: **0** success, **1** the command ran but failed (a file could not be read, `check` found a problem, `replay` rejected a snapshot, `serve` refused a host), **2** usage error (unknown command, unknown flag, missing arguments, no command, or a search query over 2,000 characters).

`check-update` is strictly user-initiated. It reads local `CHANGELOG.md` (or `--changelog` / `--manifest`) and prints a multi-version delta grouped by Features, Bug fixes, and Tax-law updates. It never phones home, never auto-fetches on startup, and never writes What's New state.

```sh
npx sovereign-rag check-update --json
npx sovereign-rag whats-new --state ./whats-new.json
npx sovereign-rag whats-new --state ./whats-new.json --dismiss
```

`whats-new` stores last-seen state only at the `--state` path you choose. Symlinks, paths under `.vault`, `vault`, or secret directories, and file-as-parent paths fail closed with a non-zero exit.

`update` is the explicit opt-in command that queries npm and upgrades a global install.

## Public API

Import from the package entry point. It exports only the library surface, with explicit named exports:

```js
import { ingestMarkdown, chunkDocument, buildBundle, searchChunks, replayBundleGraph } from "sovereign-rag";
```

| Area | Exports |
| --- | --- |
| Graph core | `Graph`, `Scope`, `Context`, `Citation`, `NodeRecord`, `EdgeRecord`, `canonicalJsonBytes`, `sha256Hex`, `MAX_BYTES`, `MAX_ROWS`, `MAX_PAGE`, and types `CitationPair`, `LookupOptions`, `LookupItem`, `LookupResult` |
| Documents and results | types `IngestedDocument`, `DocumentSection`, `DocumentLink`, `DocumentFormat`, `DocumentReview`, `ReviewTier`, `ReviewSeverity`, `ReviewFlagSummary`, `Chunk`, `ChunkOptions`, `SearchHit`, `SearchOptions`, `SearchResult`, `QueryTermTrace`, `RagBundle` |
| Chunking and retrieval | `chunkDocument`, `tokenize`, `searchChunks` |
| Ingestion adapters | `ingestMarkdown`, `ingestOoxml`, `ingestPdf`, `normalizeExtractorReview`, and their input and output types |
| Bundles | `buildBundle`, `replayBundleGraph`, `verifyBundle`, and types `BuildBundleOptions`, `BundleCheckReport` |

That is 50 exports in total (21 values and 29 types). The command line, the loopback web viewer, the changelog check and the feedback URL builder are internal: they are not exported and may change without notice.

### Module format

The package is an ES module (`"type": "module"`) and is meant to be loaded with `import`. It has no CommonJS build.

## Feedback

`feedback` prints a prefilled GitHub issue URL. It removes local paths and common token shapes from the text you give it, and it does not send anything; you open the URL and submit the issue yourself.

```sh
npx sovereign-rag feedback --kind bug --title "Issue title" --summary "Details"
```

## Development and Testing

```sh
npm ci
npm run verify        # type check, lint, tests with coverage, Python tests and conformance, build, tarball smoke test
npm test              # Vitest only
npm run test:python   # Python unit tests and python/check_conformance.py
npm run pack:smoke    # npm pack, install the tarball in an empty project, import and run the CLI
npm run bench         # benchmark and stress run; rewrites docs/benchmarks.md
```

- TypeScript: strict type check, ESLint with `--max-warnings 0`, and Vitest with V8 coverage (at least 90% lines and statements, 85% branches and functions).
- Python: `python -m unittest discover -s python -p "test_*.py"` and `python python/check_conformance.py`, which runs the graph conformance vectors against `python/graph_port.py`.
- Conformance: versioned JSON vectors live in [conformance/](conformance/README.md). `test/conformance.test.ts` checks every case in TypeScript and then runs the Python checker.
- CI runs all of the above on Linux, macOS and Windows with Node 22 and 24.

Measured benchmark and stress results, with the one command to reproduce them, are in [docs/benchmarks.md](docs/benchmarks.md).

## Known Limits

- Keyword/BM25 retrieval is lexical, not semantic; synonyms require explicit query terms or graph links.
- `Graph` enforces single-scope projections and citation integrity, but cannot authenticate callers, discover newer revisions, or verify factual truth outside the cited bytes.
- The local web viewer is strictly read-only and single-host (`127.0.0.1`); do not expose it behind a public reverse proxy.
- `build` indexes Markdown, plain text, and OOXML/PDF extractor JSON. Raw PDF, Office, image, and other binary files are skipped and listed in `skippedBinaryFiles`. Extract PDF with `sovereign-pdf-extract` (or `sovereign-pdf-to-xlsx` for tables), `.docx`/`.xlsx`/`.pptx` with `sovereign-ooxml-text-extract`, `.doc`/`.xls`/`.ppt` with `sovereign-legacy-office-extract`, and route mixed folders with `sovereign-file-intake`. If every input is binary, `build` exits 1.

## License

**Source-Available (Infinite Systems Commercial License)** — public and auditable for inspection and math verification; production/commercial use requires a Sovereign Suite license from https://infinitesystems.org.

Copyright (c) 2026 Infinite Systems, LLC. See [LICENSE](LICENSE).

## Part of Infinite Systems

This package is one of the public, source-available repositories from Infinite Systems.

- [Infinite Systems](https://infinitesystems.org): company site
- [Companion open-source packages](https://infinitesystems.org/open-source): free developer utilities from Infinite Systems
- [Live demos](https://infinitesystems.org/demo): interactive browser sandboxes on sample data, no signup required

## More from Tyler

Other Sovereign Suite tools by [Tyler Tolbert](https://github.com/ShatteredSovereign):

- [sovereign-mcp-auditor](https://github.com/ShatteredSovereign/sovereign-mcp-auditor): logs MCP traffic, shows latency and errors per server, and scans local MCP server source
- [sovereign-repo-guardrails](https://github.com/ShatteredSovereign/sovereign-repo-guardrails): small command-line checks that keep a repository honest: secret scan, dead exports, dependency audit and code-smell ratchets
- [sovereign-llm-stream-parsers](https://github.com/ShatteredSovereign/sovereign-llm-stream-parsers): dependency-free SSE stream parsers and tool-call accumulation for OpenAI-compatible and Anthropic streaming APIs
- [sovereign-ooxml-text-extract](https://github.com/ShatteredSovereign/sovereign-ooxml-text-extract): dependency-free text extraction from .docx, .xlsx and .pptx files, with limits against zip bombs
- [sovereign-pdf-extract](https://github.com/ShatteredSovereign/sovereign-pdf-extract): PDF and OCR text extraction with review flags and citations
- [sovereign-accounting](https://github.com/ShatteredSovereign/sovereign-accounting): bookkeeping core where agents propose entries, code checks them, and only people sign off
