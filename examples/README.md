# Examples

All data here is synthetic.

Build first:

```sh
npm ci
npm run build
```

- `node examples/run.mjs`: drives the built command line end to end. It builds a bundle from two Markdown files, one `sovereign-ooxml-text-extract` JSON file and one `sovereign-pdf-extract` JSON file, then runs `check`, `lookup`, `search`, `export` and `replay`. It also shows a replay with a wrong SHA-256 (exit 1) and an unknown command (exit 2). Output goes to a temporary folder that is removed afterwards.
- `node examples/library.mjs`: uses the library entry point from code: ingest Markdown, chunk it, build a bundle, replay its graph and search.

`data/` holds the input files.
