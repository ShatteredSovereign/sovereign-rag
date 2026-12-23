# Contributing to sovereign-rag

Thank you for your interest in contributing to `sovereign-rag`.

## Development Setup

Requirements:
- Node.js >= 22.12.0
- Python >= 3.10 (for cross-language parity tests)

```bash
npm ci
npm run verify
```

## Standards

- Strict TypeScript (`exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, zero `any`).
- ESLint must pass with `--max-warnings 0`.
- Zero unnecessary runtime dependencies.
- All public exports require JSDoc descriptions.
- Changes to `src/graphPort.ts` must preserve exact byte-for-byte canonical export and SHA-256 parity with `python/graph_port.py`.
- All test fixtures must be 100% synthetic.
