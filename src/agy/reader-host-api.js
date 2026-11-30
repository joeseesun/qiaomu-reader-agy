import { mcpRemoteApi } from './mcp-bridge.js';

const HOST_METHODS = [
  'info',
  'library',
  'importBook',
  'removeBook',
  'restoreBook',
  'fontAction',
  'speechVoices',
  'speechAudio',
  'speechAction',
  'sendToAnki',
  'searchBooks',
  'downloadBook',
  'ebookAction',
  'translateSelection',
  'shelfData',
  'shelfMarks',
  'markShelf',
  'loadState',
  'saveState',
  'readBookBytes',
  'bookCover',
  'highlights',
  'exportNotes',
  'setReadingContext',
];

/**
 * Browser-to-host data API over Antigravity MCP Apps `host_rpc`,
 * routing binary book/cover fetches through the authenticated localhost preview server
 * to avoid the 1 MiB CallToolResult cap on multi-MB EPUB/PDF files.
 */
export function createReaderHostApi(mcpApp, initialPreview = null) {
  const remote = mcpRemoteApi(mcpApp, HOST_METHODS);
  const preview = {
    origin: initialPreview?.origin || globalThis.__QMR_PREVIEW__?.origin || '',
    token: initialPreview?.token || globalThis.__QMR_PREVIEW__?.token || '',
  };

  function setPreviewConfig(next) {
    if (typeof next?.origin === 'string' && next.origin) preview.origin = next.origin;
    if (typeof next?.token === 'string' && next.token) preview.token = next.token;
  }

  async function ensurePreview() {
    if (preview.origin && preview.token) return preview;
    try {
      const info = await remote.info();
      if (info?.previewOrigin && info?.previewToken) {
        setPreviewConfig({ origin: info.previewOrigin, token: info.previewToken });
      }
    } catch {
      // Fallback to host_rpc if info() fails
    }
    return preview;
  }

  return {
    setPreviewConfig,
    getPreviewConfig: () => ({ ...preview }),
    info: () => remote.info(),
    library: () => remote.library(),
    import: (request) => remote.importBook(request),
    remove: (bookId) => remote.removeBook({ bookId }),
    restore: (bookId) => remote.restoreBook({ bookId }),
    fontAction: (request) => remote.fontAction(request),
    speechVoices: () => remote.speechVoices(),
    speechAudio: (request) => remote.speechAudio(request),
    speechAction: (request) => remote.speechAction(request),
    sendToAnki: (request) => remote.sendToAnki(request),
    translateSelection: (request) => remote.translateSelection(request),
    ebookAction: (request) => remote.ebookAction(request),
    shelfData: (request) => remote.shelfData(request),
    shelfMarks: () => remote.shelfMarks(),
    markShelf: (request) => remote.markShelf(request),
    searchBooks: (request) => remote.searchBooks(request),
    downloadBook: (request) => remote.downloadBook(request),
    loadState: (bookId) => remote.loadState({ bookId }),
    saveState: (bookId, state) => remote.saveState({ bookId, state }),
    setReadingContext: (request) => remote.setReadingContext(request),
    highlights: (bookId) => remote.highlights({ bookId }),
    exportNotes: (bookId) => remote.exportNotes({ bookId }),
    async bookCover(bookId) {
      const res = await remote.bookCover({ bookId });
      if (res?.cover) return res;
      const cfg = await ensurePreview();
      if (cfg.origin && cfg.token) {
        const url = `${cfg.origin}/cover/${encodeURIComponent(bookId)}?token=${encodeURIComponent(cfg.token)}`;
        try {
          const head = await fetch(url, { method: 'HEAD' });
          if (head.ok) return { cover: url };
        } catch {
          // Ignore preview cover miss
        }
      }
      return res;
    },
    async readBookBytes(bookId) {
      const cfg = await ensurePreview();
      if (cfg.origin && cfg.token && typeof fetch === 'function') {
        const url = `${cfg.origin}/book/${encodeURIComponent(bookId)}?token=${encodeURIComponent(cfg.token)}`;
        try {
          const response = await fetch(url);
          if (response.ok) {
            const buffer = await response.arrayBuffer();
            const bytes = new Uint8Array(buffer);
            return { bytes, byteLength: bytes.byteLength };
          }
        } catch {
          // Fall back to host_rpc below
        }
      }
      return remote.readBookBytes({ bookId });
    },
  };
}
