---
name: qiaomu-reader
description: >-
  Open and manage Qiaomu Reader (乔木阅读) in Antigravity: read EPUB, PDF, TXT,
  Markdown, and HTML books, import local files, inspect active reading context
  and highlights, export Markdown notes, and co-read passages with the Agent.
---

# Qiaomu Reader (`qiaomu-reader`)

Use this skill when the user wants to read books, import local EPUB/PDF/TXT/Markdown/HTML files, review highlights and annotations, export reading notes, or discuss passages with AI co-reading.

## Available MCP Tools

- `open_reader({ bookId? })`: Opens the interactive **乔木阅读** MCP App in the Antigravity side pane (`aux_pane`) or sidebar (`global`), optionally opening a specific `bookId`.
- `reader_library({ action, path?, query? })`: Lists books on the shelf (`list`), imports a local EPUB/PDF/TXT/Markdown/HTML file into the library (`import`), or searches shelf metadata (`search`).
- `reader_read_context({ bookId?, includeChapterText?, chapter? })`: Reads the active AI co-reading context, locator, highlights, notes, bookmarks, and optional chapter plain text for `bookId`.
- `reader_export_notes({ bookId })`: Exports highlights, notes, and vocabulary for `bookId` as Markdown.

## Recommended Workflow

1. When the user wants to read a workspace document (EPUB, PDF, Markdown, TXT, or HTML), import it with `reader_library({ action: "import", path })` and then call `open_reader({ bookId })` so it opens directly in the side pane.
2. When the user asks about what they are currently reading or asks you to summarize/explain their highlights, call `reader_read_context` first to get the exact passage, chapter context, and annotations.
3. When the user wants a shareable summary of their annotations and vocabulary, call `reader_export_notes({ bookId })` and build on the exported Markdown.
