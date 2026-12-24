# Security Policy

## Supported Versions

| Version | Supported |
| ------- | --------- |
| 0.1.x   | Yes       |

## Reporting a Vulnerability

Please report security vulnerabilities privately via GitHub Security Advisories (https://github.com/ShatteredSovereign/sovereign-rag/security/advisories/new) rather than opening a public issue.

We focus especially on:
- Cross-tenant or cross-issuer scope isolation bypasses in `Graph` or retrieval queries
- Replay tamper detection or canonical serialization mismatches between TypeScript and Python
- Cross-site scripting (XSS), host-binding bypasses, or unintended mutations in the local read-only web viewer
- Unintended outbound network calls during offline operations (only the explicit `check-update` command makes a network request)

Expect an acknowledgement within 72 hours.
