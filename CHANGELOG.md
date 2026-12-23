# Changelog

All notable changes to this project are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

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
