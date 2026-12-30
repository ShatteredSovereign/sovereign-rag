# Changelog

All notable changes to this project are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

Sections are `Features`, `Bug fixes`, and `Tax-law updates`.

## [Unreleased]

### Features
- Structured Keep-a-Changelog notes with `Features`, `Bug fixes`, and `Tax-law updates` sections.
- Strictly user-initiated `check-update` that compares the installed version against local `CHANGELOG.md` or a `--changelog` / `--manifest` file and prints an aggregated multi-version delta. The command makes zero network calls, writes no state, and never runs on startup.
- Dismissible first-launch `whats-new --state <path> [--dismiss]` that stores last-seen state only at a user-chosen path. Symlinks, vault/secret directories, and file-as-parent paths fail closed on POSIX and Windows.
- User-facing copy now names Grok Build and BYOK-only operation. This package ships no model and runs no local inference.

### Bug fixes
- README no longer describes this source-available repository as an open-source package.
- CLI unknown flags fail closed on every subcommand and on top-level `--help`, `-h`, `help`, `--version`, and `-v`. `--bogus`, `-Z`, `--unknown=1`, missing flag values, and trailing flags after help or version print a stderr error and exit 2.
- Hostile, corrupt, truncated, and oversized documents fail closed: NUL bytes and malformed UTF-8 are refused (CLI `build` still skips binary files), JSON inputs must be a top-level object, and files over 20 MiB are rejected before indexing. Markdown ingestion uses fatal UTF-8 decoding.
- Search queries that are empty, whitespace-only, over 2,000 characters, or contain a NUL byte exit 2. Regex, FTS, and injection-shaped queries are tokenized as plain text and never executed.
- Path handling refuses NUL bytes and symlinks, including directory walks that would escape through a symlink. The read-only viewer returns 404 for `..`, encoded traversal, and Windows backslash paths. Explicit relative (`../`) and absolute CLI paths remain allowed because the user named them.
- Corrupt, truncated, tampered, or shape-invalid bundles and snapshots fail closed. `search` now verifies the bundle before scoring, and `verifyBundle` rejects chunk text that no longer matches `chunkId`. File handles are closed after bounded reads so temp-dir cleanup does not keep files open.
- CLI `build` no longer reads raw PDF, Office, image, or other binary bytes as Markdown and indexes garbled content. Magic-byte checks plus a NUL / UTF-8 / control-byte scan run before chunking. Binary files are skipped, never indexed, and reported in `skippedBinaryFiles`. A mixed text+binary folder still builds from the text files and exits 0. If every input is binary, `build` exits 1 and does not write a junk or empty index.

### Tax-law updates
- None. This package does not ship tax-law packs.

## [0.2.0] - 2026-12-24

### Features
- Zero-telemetry offline build-age hint on interactive stderr once a build is >90 days old (baked `TOOL_RELEASE_DATE`; silent in CI, pipes, `--json`, `--quiet`, and `NO_UPDATE_NOTIFIER`; zero network calls or state files).
- Explicit opt-in `update [--dry-run] [--json]` command that upgrades global installs without a shell and never modifies local `node_modules` or source checkouts. npm is queried only when the user runs `update`.

### Bug fixes
- None in this release.

### Tax-law updates
- None. This package does not ship tax-law packs.

## [0.1.2] - 2026-12-24

### Features
- Star on GitHub link, matching the rest of the Sovereign suite: on an interactive terminal outside CI, `--help`, `-h` and `<command> --help` end with `Star on GitHub: https://github.com/ShatteredSovereign/sovereign-rag` and a `Send feedback` line, and `feedback` prints the Star link after the issue URL. Piped or redirected output, CI (`CI` set), `--json`, usage errors and every other command print exactly what they printed in 0.1.1. There is no prompt, no stored state and no network call.

### Bug fixes
- None in this release.

### Tax-law updates
- None. This package does not ship tax-law packs.

## [0.1.1] - 2026-12-24

### Features
- Patch release published to npm (`npm install sovereign-rag`). No code or behavior changes beyond the version number; this release lets the GitHub Actions release workflow publish through OIDC Trusted Publishing, with provenance.
- README and `llms.txt` now say the package is on npm and show `npm install sovereign-rag`.

### Bug fixes
- None in this release.

### Tax-law updates
- None. This package does not ship tax-law packs.

## [0.1.0] - 2026-12-24

### Features
- `CHANGELOG.md`, now also shipped in the npm tarball.
- Full CLI usage text: `--help`, `-h`, and `<command> --help` or `<command> -h` for any command print every command with its options and the exit codes, and exit 0.
- `examples/`: a runnable, fully synthetic walkthrough (`node examples/run.mjs` after `npm run build`) that builds a bundle from Markdown, OOXML JSON and PDF JSON, checks it, looks up a node, searches, exports and replays a snapshot.
- Repository files: `.github/ISSUE_TEMPLATE/config.yml`, `.github/PULL_REQUEST_TEMPLATE.md`, `.github/dependabot.yml`, `.editorconfig`, `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1), `llms.txt` and `.github/workflows/release.yml`.
- `npm run pack:smoke`: packs the tarball, checks its file list, installs it into an empty project, imports the library and runs the CLI through its exit codes.
- Package description names the cited knowledge graph, deterministic chunking, and BM25 keyword search. Keywords include `retrieval`, `keyword-search`, `typescript`, `nodejs`, `python` and `zero-dependency`.
- CLI exit codes match the other sovereign command-line tools: 0 success, 1 the command ran but failed, 2 usage error.

### Bug fixes
- PDF ingestion: a partial extraction reported by `truncated`, `pageLimitReached` or a non-empty `skippedPages` now marks the document and every chunk `review_required`.
- CLI `build`: a single-page `sovereign-pdf-extract` JSON written without `--layout` is ingested as PDF when it carries `pageCount`, `pageLimitReached` or `skippedPages`.
- OOXML ingestion: a partial extraction reported by `truncated`, `entryLimitReached` or a non-empty `skippedEntries` now marks the document and every chunk `review_required`.

### Tax-law updates
- None. This package does not ship tax-law packs.
