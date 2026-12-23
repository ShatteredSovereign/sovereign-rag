# Conformance Suite

Versioned, cross-language JSON conformance vectors for `sovereign-rag`.

Any implementation can run these vectors to check parity on canonical graph export and SHA-256 digests, replay tamper detection, paged lookup, adapter ingestion, deterministic chunking, and BM25 retrieval with query traces and tenant isolation.

## Layout

- `manifest.json`: suite metadata (`conformanceVersion: "1.0"`, `suite: "sovereign-rag"`) and the ordered list of cases (`happy`, `edge`, `hostile`).
- `cases/<id>/input.json`: deterministic, 100% synthetic input. The `operation` field selects what runs.
- `cases/<id>/expected.json`: canonical expected JSON output, or `{ "ok": false, "error": "..." }` when the input must be rejected.

## Operations

- `graph_export`: builds a scoped graph from `allowed`, `nodes` and `edges` and compares the canonical ASCII export string and its SHA-256.
- `graph_lookup`: runs a paged one-hop `lookup` and compares the full result, including unresolved items.
- `graph_replay`: exports the graph, optionally tampers with the snapshot (`flip_byte`, `pretty`, `wrong_pin`, `drop_missing_list`, `other_tenant`), then replays it against the pin.
- `ingest`: runs the Markdown, OOXML or PDF adapter and compares digest, normalized text, sections, links and review metadata.
- `chunk`: ingests a document, chunks it and compares chunk IDs, line ranges, citations, sections and pages.
- `search`: ingests and chunks the documents, runs BM25 and compares tokens, scoped chunk count, ranking, scores and `queryTrace`.
- `bundle`: builds a bundle and compares its canonical graph export and SHA-256.

## Running

- TypeScript: `npm test` runs `test/conformance.test.ts`, which checks every case and then runs the Python checker.
- Python reference port: `python python/check_conformance.py` runs every `graph_*` case against `python/graph_port.py`.
- Regenerate expected outputs after an intentional behaviour change: `npm run build && node scripts/gen-conformance.mjs`, then review the diff.

## Rules

- UTF-8 encoded, 2-space indentation, trailing newline.
- BM25 scores and trace values are rounded to 6 decimals.
- Zero PII, zero real documents, zero wall-clock timestamps, zero machine-specific paths.
