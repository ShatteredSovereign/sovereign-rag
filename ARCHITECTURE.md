# Architecture

`sovereign-rag` is a zero-dependency library and CLI for deterministic knowledge-graph projections, line-anchored chunking, BM25 keyword retrieval, and read-only loopback inspection. It is built for Grok Build and is BYOK-only: it ships no model and runs no local inference.

## Module Layout and Layering

```
src/
  types.ts           Core immutable domain types (documents, chunks, search results, bundles)
  graphRecords.ts    Canonical ASCII JSON serializer, SHA-256 hashing, Scope, Citation, Context, NodeRecord, EdgeRecord
  graphPort.ts       Immutable Graph projection with one-hop lookup, canonical export, and tamper-checking replay
  chunker.ts         Deterministic line-anchored chunking with configurable overlap
  retriever.ts       Scoped BM25 lexical search with per-term trace output
  extractors/        Document ingestion extractors (Markdown/plain text, OOXML JSON, PDF JSON, partial-review normalization)
  bundle.ts          High-level RagBundle builder, canonical replay, and citation verification
  viewer.ts          Loopback-only (127.0.0.1) read-only HTTP viewer with strict CSP and host-header validation
  feedback.ts        Prefilled, redacted GitHub issue URL builder
  checkUpdate.ts     Manual-only npm registry helper used by the explicit `update` command
  changelogParse.ts  Keep-a-Changelog parser for Features, Bug fixes, and Tax-law updates
  changelogDelta.ts  Offline multi-version changelog / manifest delta
  localCheckUpdate.ts User-initiated local `check-update` (zero network calls)
  whatsNewCli.ts     Dismissible first-launch What's New command and notes dispatch
  whatsNewPath.ts    Fail-closed vault/secret/symlink/file-as-parent path guard
  whatsNewState.ts   Local last-seen What's New state
  binaryDetect.ts    Magic-byte and NUL/UTF-8 binary detection before indexing
  cliBuild.ts        CLI `build` directory walk, binary skip, and summary / JSON emission
  cli.ts             CLI subcommand dispatcher with bounded file reads
  cliFlags.ts        Fail-closed CLI flag allowlists and usage errors
  bin.ts             Executable CLI entrypoint
  index.ts           Curated public library API surface
python/
  graph_port.py      Python reference port with byte-for-byte canonical export parity
```

## Invariants

1. **Scope isolation**: Every node, edge, chunk, and search query is bound to an `(issuer, tenant)` `Scope`. Cross-scope records are rejected on build and replay.
2. **Canonical determinism**: `canonicalJsonBytes` in TypeScript and `python/graph_port.py` emit byte-for-byte identical ASCII JSON and identical SHA-256 digests across platforms.
3. **Fail-closed review propagation**: Partial-extraction diagnostics from OOXML or PDF inputs always raise `review_required` on the document, every derived chunk, search hits, and exported bundle.
4. **No background phone-home**: No module performs network I/O except the explicit `update` command. `check-update` and `whats-new` read local files only. The loopback viewer binds strictly to `127.0.0.1` and permits only `GET` and `HEAD`.
5. **Bounded resources**: Snapshot replay enforces `MAX_BYTES` (20 MiB), `MAX_ROWS` (16,384), and `MAX_PAGE` (32); CLI file reads enforce the same 20 MiB ceiling before loading into memory.
6. **No raw binary indexing**: `build` classifies PDF, OOXML/ZIP, OLE2, image, and generic binary files before chunking, skips them, and records `skippedBinaryFiles` instead of indexing garbled bytes.
