# Qiaomu Reader Plugin Rules

When the user asks to read a book, import an EPUB/PDF/Markdown/TXT/HTML document into their reading shelf, inspect highlights/notes/bookmarks, or discuss a passage they are reading:

1. Use `reader_library` (`list`, `import`, or `search`) to inspect the library or import local book files from the workspace before answering from guesswork.
2. Call `open_reader` (optionally passing `bookId`) to open or focus the **乔木阅读** panel in the Antigravity side pane.
3. Use `reader_read_context` to inspect the active reading passage, chapter text, highlights, notes, and bookmarks, and use `reader_export_notes` when the user wants Markdown reading notes exported.
