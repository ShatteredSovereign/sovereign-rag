# sovereign-rag benchmark and stress report

Reproduce with one command (builds dist/, runs every check below, rewrites this file):

```bash
npm ci
npm run bench
```

All inputs are synthetic and generated from a fixed seed (20261222) by scripts/lib/corpus.mjs: about half Markdown, a quarter sovereign-ooxml-text-extract JSON, and a quarter sovereign-pdf-extract JSON (with form-feed page breaks and review flags). Timings are medians of 3 CLI runs and include Node start-up. Peak RSS is the child process peak resident set (VmHWM) sampled from /proc on Linux. On Windows, a build with thousands of input files would exceed the 32,767-character command-line limit, so argument lists longer than about 24,000 characters run the same built CLI in-process inside a fresh Node child.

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
| 100 | 126 KiB | 375 | 26 | 133.9 | 74.6 | 747 | 89.6 | 84.7 | 92.2 | 93.0 |
| 1000 | 1263 KiB | 3750 | 266 | 229.2 | 109.8 | 4362 | 170.4 | 148.4 | 140.8 | 136.7 |
| 5000 | 6320 KiB | 18750 | 1332 | 803.4 | 243.2 | 6224 | 561.0 | 371.6 | 376.4 | 383.7 |

In-process library timings on the 5000-doc bundle (18750 chunks): BM25 searchChunks median 276.82 ms, replayBundleGraph (digest check + canonical replay) median 103.48 ms.

## Determinism

- Rebuilding the 5000-doc corpus from the same seed produced an identical canonical graph SHA-256 (2c31ca0a7c40c7464f8b3c750194a01203c622ee318eb7e44cc4c1a6e720feff) and identical chunk IDs.

## Multi-tenant isolation

- Mixed 7500 chunks from tenant-a and tenant-b (same content, different tenant) and ran 8 queries per scope in 863.8 ms.
- Cross-tenant or cross-issuer hits: **0**. Hits returned inside the correct scope: 1600.
- Exporting the tenant-a graph with the tenant-b context was rejected (scope or snapshot changed).

## Hostile and adversarial inputs

| Case | Result |
| --- | --- |
| Oversized search query (2,001 chars) via CLI | rejected, exit 1 |
| Long query at the limit (repeated terms, under 2,000 chars) | exit 0, 550.1 ms |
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
| Python build + export + replay | 25.75 ms in-process (453.0 ms including interpreter start) |

## Limits

- Timings depend on the machine; compare runs on the same hardware.
- BM25 is lexical. Isolation checks prove scope filtering, not authentication: the caller supplies the scope.
- Peak RSS includes the Node runtime itself.

**Overall: all checks passed.**
