# Security Policy

## Reporting a Vulnerability

Do not post credentials, private conversations, activation codes, or workspace content in public issues. If you discover a security issue (such as path traversal, token bypass in the localhost preview server, or unsafe HTML/EPUB sanitization), please report it privately via GitHub Security Advisories (`https://github.com/joeseesun/qiaomu-reader-agy/security/advisories/new`) or contact [@joeseesun](https://github.com/joeseesun).

## Security Boundaries

- Library files, states, and exported notes are path-confined under `--data-dir` (`${PLUGIN_DATA}/library`).
- The localhost preview HTTP server binds only to `127.0.0.1` with a per-instance random token checked in constant time, and rejects path traversal on `/static/*`.
- The MCP App iframe runs under an isolated origin with explicit `_meta.ui.csp` allowlists.
