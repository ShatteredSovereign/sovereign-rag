# sovereign-rag benchmark and stress report

Reproduce with one command (builds dist/, runs every check below, rewrites this file):

```bash
npm ci
npm run bench
```

All inputs are synthetic and generated from a fixed seed (20261222) by scripts/lib/corpus.mjs: about half Markdown, a quarter sovereign-ooxml-text-extract JSON, and a quarter sovereign-pdf-extract JSON (with form-feed page breaks and review flags). Timings are medians of 3 CLI runs and include Node start-up. Peak RSS is the child process peak resident set (VmHWM) sampled from /proc on Linux.

## Environment

| Item | Value |
| --- | --- |
| OS | linux 6.12.115+ |
| CPU | Intel(R) Xeon(R) Processor (8 logical cores) |
| RAM | 15.6 GiB |
| Node | v24.24.0 |
| Python | Python 3.13.5 |

## Scale: build, search, check, export, replay (CLI)

| Docs | Input | Chunks | Unresolved edges | build (ms) | build peak RSS (MiB) | build docs/s | search (ms) | check (ms) | export (ms) | replay (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 126 KiB | 375 | 26 | 98.2 | 74.8 | 1019 | 87.3 | 84.3 | 97.4 | 123.7 |
| 1000 | 1263 KiB | 3750 | 266 | 258.1 | 108.0 | 3875 | 167.6 | 138.7 | 140.0 | 146.4 |
| 5000 | 6320 KiB | 18750 | 1332 | 889.7 | 242.7 | 5620 | 542.0 | 371.5 | 354.7 | 403.9 |

In-process library timings on the 5000-doc bundle (18750 chunks): BM25 searchChunks median 291.93 ms, replayBundleGraph (digest check + canonical replay) median 103.76 ms.

## Determinism

- Rebuilding the 5000-doc corpus from the same seed produced an identical canonical graph SHA-256 (2c31ca0a7c40c7464f8b3c750194a01203c622ee318eb7e44cc4c1a6e720feff) and identical chunk IDs.

## Multi-tenant isolation

- Mixed 7500 chunks from tenant-a and tenant-b (same content, different tenant) and ran 8 queries per scope in 859.2 ms.
- Cross-tenant or cross-issuer hits: **0**. Hits returned inside the correct scope: 1600.
- Exporting the tenant-a graph with the tenant-b context was rejected (scope or snapshot changed).

## Hostile and adversarial inputs

| Case | Result |
| --- | --- |
| Oversized search query (2,001 chars) via CLI | rejected, exit 1 |
| Long query at the limit (repeated terms, under 2,000 chars) | exit 0, 546.4 ms |
| Path traversal, control chars, HTML, bidi/zero-width in query | exit 0, treated as plain tokens |
| Lookup with invalid key (../../etc/passwd) | rejected, exit 1 |
| Replay snapshot with 1 byte changed (tenant-a to tenant-b) | rejected: snapshot digest mismatch |
| Replay re-formatted (pretty-printed) snapshot with its own matching digest | rejected: noncanonical or inconsistent snapshot |
| Replay with wrong external SHA-256 pin | rejected: snapshot digest mismatch |
| check on bundle with one chunk moved to another tenant | rejected, exit 1: chunk f51ba249f778f74e082ca7fc7e2b9ca8c15ae55ded5d9274c1e6c1b4542b4b9b scope mismatch |
| serve --host 0.0.0.0 | refused, exit 1 |
| Unresolved links preserved through export/replay | 1332 unresolved edges kept in the canonical export and replayed |

## Cross-language parity (TypeScript vs python/graph_port.py)

| Check | Result |
| --- | --- |
| Canonical export bytes identical | yes (741870 bytes, 5000 nodes, 1332 edges) |
| SHA-256 digest identical | yes (2c31ca0a7c40c7464f8b3c750194a01203c622ee318eb7e44cc4c1a6e720feff) |
| Python build + export + replay | 15.46 ms in-process (397.7 ms including interpreter start) |

## Limits

- Timings depend on the machine; compare runs on the same hardware.
- BM25 is lexical. Isolation checks prove scope filtering, not authentication: the caller supplies the scope.
- Peak RSS includes the Node runtime itself.

**Overall: all checks passed.**
