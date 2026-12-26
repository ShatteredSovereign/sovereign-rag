# Changelog

All notable changes to this project are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- `help` is accepted as an alias for `--help`.

### Fixed
- CLI unknown flags now fail closed on every subcommand and on top-level `--help`, `-h`, `help`, `--version`, and `-v`. `--bogus`, `-Z`, `--unknown=1`, missing flag values, and trailing flags after help or version print a stderr error and exit 2.
- Hostile, corrupt, truncated, and oversized documents fail closed: NUL bytes and malformed UTF-8 are refused (CLI `build` still skips binary files), JSON inputs must be a top-level object, and files over 20 MiB are rejected before indexing. Markdown ingestion uses fatal UTF-8 decoding.
- Search queries that are empty, whitespace-only, over 2,000 characters, or contain a NUL byte exit 2. Regex, FTS, and injection-shaped queries are tokenized as plain text and never executed.
- Path handling refuses NUL bytes and symlinks, including directory walks that would escape through a symlink. The read-only viewer returns 404 for `..`, encoded traversal, and Windows backslash paths. Explicit relative (`../`) and absolute CLI paths remain allowed because the user named them.
- Corrupt, truncated, tampered, or shape-invalid bundles and snapshots fail closed. `search` now verifies the bundle before scoring, and `verifyBundle` rejects chunk text that no longer matches `chunkId`. File handles are closed after bounded reads so temp-dir cleanup does not keep files open.
- CLI `build` no longer reads raw PDF, Office, image, or other binary bytes as Markdown and indexes garbled content. Magic-byte checks (`%PDF-`, ZIP/OOXML `PK\x03\x04`, OLE2 `\xD0\xCF\x11\xE0`, PNG/JPEG/GIF/WebP) plus a NUL / UTF-8 / control-byte scan run before chunking. Binary files are skipped, never indexed, and reported in `skippedBinaryFiles` (`path`, `detectedFormat`, `suggestedTool`) on the build summary, stderr JSON, and CLI JSON output. Cross-hints point at `sovereign-pdf-extract` (or `sovereign-pdf-to-xlsx` for tables), `sovereign-ooxml-text-extract`, `sovereign-legacy-office-extract`, and `sovereign-file-intake` for mixed folders. A mixed text+binary folder still builds from the text files and exits 0. If every input is binary (0 indexable text documents), `build` exits 1 and does not write a junk or empty index. `build` also accepts a directory and walks regular files in deterministic order.

### Changed
- Public package keywords use `grok-build` in place of the stale `cursor` keyword. `llms.txt` now states that the package is published on npm.
- The read-only local viewer (`sovereign-rag serve`) now uses the public Sovereign brand: the geometric Crown emblem and wordmark, the restrained obsidian / deep-purple / muted-gold / emerald tokens in both a light ledger theme and a dark obsidian theme, system fonts, and tabular numerals for counts and digests. A Light/Dark theme toggle runs from the existing same-origin `/app.js`; until it is used the page follows the OS `prefers-color-scheme`. The viewer stays loopback-only and read-only, keeps its Content-Security-Policy (`script-src 'self'`, no inline scripts), loads no external fonts, CDNs or images, and escapes every rendered value as before.

## [0.2.0] - 2026-12-24

### Added
- Zero-telemetry offline build-age hint on interactive stderr once a build is >90 days old (baked `TOOL_RELEASE_DATE`; silent in CI, pipes, `--json`, `--quiet`, and `NO_UPDATE_NOTIFIER`; zero network calls or state files).
- Explicit opt-in `update [--dry-run] [--json]` and `check-update --apply [--dry-run] [--json]` commands that upgrade global installs without a shell and never modify local `node_modules` or source checkouts.

## [0.1.2] - 2026-12-24

### Added
- Star on GitHub link, matching the rest of the Sovereign suite: on an interactive terminal outside CI, `--help`, `-h` and `<command> --help` end with `Star on GitHub: https://github.com/ShatteredSovereign/sovereign-rag` and a `Send feedback` line, and `feedback` prints the Star link after the issue URL. Piped or redirected output, CI (`CI` set), `--json`, usage errors and every other command print exactly what they printed in 0.1.1. There is no prompt, no stored state and no network call.

## [0.1.1] - 2026-12-24

### Changed
- Patch release published to npm (`npm install sovereign-rag`). No code or behavior changes beyond the version number; this release lets the GitHub Actions release workflow publish through OIDC Trusted Publishing, with provenance.
- README and `llms.txt` now say the package is on npm and show `npm install sovereign-rag`. Before, they said it was not on npm yet.

## [0.1.0] - 2026-12-24

### Fixed

- PDF ingestion: a partial extraction reported by `truncated`, `pageLimitReached` or a non-empty `skippedPages` now marks the document and every chunk `review_required`, with one flag per diagnostic (`output_truncated`, `page_limit_reached`, `page_skipped`, the same codes and `high` severity the extractor's own review report uses). Before, these diagnostics were ignored unless the optional extractor `review` report was present, so partial text could be indexed, retrieved and exported with no review flag. The flags carry through chunking, BM25 search hits and the bundle export. Extractor review flags and an explicit `review_required` keep working as before, a flag the extractor review already reports is not duplicated, and a complete extraction (`truncated: false`, `pageLimitReached: false`, `skippedPages: []`) is unchanged. Malformed diagnostic values fail closed to `review_required`. Limit: `emptyReason` (`not-a-pdf`, `invalid-pdf`, `encrypted`, `no-text`) is not mapped, because it describes an unreadable or text-free input rather than a partial read and is already reflected by the extractor review's `input_unreadable` flag when `review: true` was used.
- CLI `build`: a single-page `sovereign-pdf-extract` JSON written without `--layout` (no `pages` array and no form feed in `text`) was sent to the OOXML adapter, so it was recorded as `ooxml:...` and its `pageLimitReached` and `skippedPages` diagnostics were dropped. JSON carrying the PDF-only fields `pageCount`, `pageLimitReached` or `skippedPages` is now ingested as PDF. OOXML JSON has none of these fields and is routed as before.
- OOXML ingestion: a partial extraction reported by `truncated`, `entryLimitReached` or a non-empty `skippedEntries` now marks the document and every chunk `review_required`, with one flag per diagnostic (`output_truncated`, `entry_limit_reached`, `part_skipped`, the same codes the extractor's own review report uses). Before, these diagnostics were ignored unless the optional extractor `review` report was present, so partial text could be indexed, retrieved and exported with no review flag. The flags carry through chunking, BM25 search hits and the bundle export. Extractor review flags and an explicit `review_required` keep working as before, a flag the extractor review already reports is not duplicated, and a complete extraction (`truncated: false`, `entryLimitReached: false`, `skippedEntries: []`) is unchanged. Malformed diagnostic values fail closed to `review_required`.

### Added

- `CHANGELOG.md`, now also shipped in the npm tarball.
- Full CLI usage text: `--help`, `-h`, and `<command> --help` or `<command> -h` for any command print every command with its options and the exit codes, and exit 0.
- `examples/`: a runnable, fully synthetic walkthrough (`node examples/run.mjs` after `npm run build`) that builds a bundle from Markdown, OOXML JSON and PDF JSON, checks it, looks up a node, searches, exports and replays a snapshot.
- Repository files: `.github/ISSUE_TEMPLATE/config.yml`, `.github/PULL_REQUEST_TEMPLATE.md`, `.github/dependabot.yml`, `.editorconfig`, `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1), `llms.txt` and `.github/workflows/release.yml` (runs on `v*` tags; publishes to npm with provenance through OIDC only when the repository variable `NPM_PUBLISH` is `true`).
- `npm run pack:smoke`: packs the tarball, checks its file list, installs it into an empty project, imports the library and runs the CLI through its exit codes.

### Changed
- Package description leads with `Local RAG without embeddings or a vector database`. Keywords drop the vague `audit` and add `retrieval`, `keyword-search`, `typescript`, `nodejs`, `python` and `zero-dependency`.
- README: the opening sentence uses the same wording as the description.
- `llms.txt`: adds When to use, When not to use (lexical BM25, not semantic), install from source with a minimal example, supported formats, and sibling packages.

- **Breaking (before first publish):** the package entry point `sovereign-rag` now uses explicit named exports. It no longer re-exports the command line (`runCli`, `CLI_VERSION`, `CliIo`), the local web viewer (`startViewerServer`, `escapeHtml`, `ViewerOptions`, `ViewerHandle`), the update check (`checkForUpdate`, `compareSemver`, `CheckUpdateResult`, `RegistryFetcher`) or the feedback URL builder (`buildFeedbackUrl`, `redactSensitiveText`, `FeedbackKind`, `FeedbackInput`). Those stay internal to the CLI.
- CLI exit codes now match the other sovereign command-line tools: 0 success, 1 the command ran but failed (unreadable file, failed check, refused host), 2 usage error. Unknown commands, missing arguments, a search query over 2,000 characters and running with no command now exit 2 instead of 1 or 0.
- CI: GitHub Actions are pinned to full commit SHAs, and every job runs the Python unit tests, `python/check_conformance.py` and the tarball smoke test.
- README expanded: install from source, quickstart, CLI reference and exit codes, public API overview, module format, feedback, development and testing including Python conformance, and a "More from Tyler" section.
