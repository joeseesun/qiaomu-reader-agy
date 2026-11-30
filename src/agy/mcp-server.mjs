#!/usr/bin/env node
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HOST_RPC_METHODS, ReaderHostService, clipText } from '../host/index.js';

const APP_URI = 'ui://qiaomu-reader/app.html';
const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const ALLOWED_RPC_METHODS = new Set(HOST_RPC_METHODS);

function resolveDataDir(argv = process.argv.slice(2)) {
  for (const arg of argv) {
    if (arg.startsWith('--data-dir=')) {
      const val = arg.slice('--data-dir='.length).trim();
      if (val) return path.resolve(val);
    }
  }
  if (process.env.PLUGIN_DATA?.trim()) {
    return path.resolve(process.env.PLUGIN_DATA.trim());
  }
  return undefined;
}

function readPackageMeta() {
  const candidates = [
    path.join(HERE, '..', 'package.json'),
    path.join(ROOT, 'package.json'),
  ];
  for (const file of candidates) {
    if (existsSync(file)) {
      try {
        return JSON.parse(readFileSync(file, 'utf8'));
      } catch {
        // continue
      }
    }
  }
  return { name: 'qiaomu-reader-agy', version: '0.1.0' };
}

function resolveStaticDir() {
  const candidates = [
    path.join(HERE, 'static'),
    path.join(ROOT, 'dist', 'static'),
  ];
  for (const dir of candidates) {
    if (existsSync(dir)) return dir;
  }
  return path.join(HERE, 'static');
}

function readAppHtml(preview) {
  let html;
  if (process.env.QIAOMU_READER_APP_HTML && existsSync(process.env.QIAOMU_READER_APP_HTML)) {
    html = readFileSync(process.env.QIAOMU_READER_APP_HTML, 'utf8');
  } else {
    const candidates = [
      path.join(HERE, 'app.html'),
      path.join(ROOT, 'dist', 'app.html'),
    ];
    for (const file of candidates) {
      if (existsSync(file)) {
        html = readFileSync(file, 'utf8');
        break;
      }
    }
  }
  if (!html) {
    throw new Error('MCP App bundle missing (expected dist/app.html). Run: npm run build');
  }
  if (!preview?.origin || !preview?.token) return html;
  const payload = JSON.stringify({ origin: preview.origin, token: preview.token }).replace(/</g, '\\u003c');
  const scriptTag = `<script>window.__QMR_PREVIEW__=${payload};</script>`;
  if (html.includes('</head>')) {
    return html.replace('</head>', `${scriptTag}</head>`);
  }
  return `${scriptTag}${html}`;
}

function staticMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.js' || ext === '.mjs') return 'application/javascript; charset=utf-8';
  if (ext === '.css') return 'text/css; charset=utf-8';
  if (ext === '.json') return 'application/json; charset=utf-8';
  if (ext === '.wasm') return 'application/wasm';
  if (ext === '.woff2') return 'font/woff2';
  if (ext === '.svg') return 'image/svg+xml';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  return 'application/octet-stream';
}

function constantTimeTokenMatch(expected, candidate) {
  if (typeof candidate !== 'string' || !candidate) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(candidate, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function extractRequestToken(req, url) {
  const queryToken = url.searchParams.get('token');
  if (queryToken) return queryToken;
  const headerToken = req.headers['x-preview-token'];
  if (typeof headerToken === 'string' && headerToken) return headerToken.trim();
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

function isInside(parent, candidate) {
  const rel = path.relative(parent, candidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Starts a localhost (127.0.0.1) token-authenticated HTTP preview server for
 * streaming multi-MB EPUB/PDF bytes, book covers, and optional heavy static assets.
 */
export async function startPreviewServer({ host, staticDir = resolveStaticDir() } = {}) {
  const token = randomBytes(24).toString('hex');
  const blobs = new Map();
  let blobBytes = 0;
  const evictBlobs = () => {
    while (blobs.size > 32 || blobBytes > 128 * 1024 * 1024) {
      const oldest = blobs.keys().next().value;
      if (!oldest) break;
      const entry = blobs.get(oldest);
      blobs.delete(oldest);
      blobBytes -= entry?.bytes?.byteLength || 0;
    }
  };
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, X-Preview-Token, Content-Type',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'X-Content-Type-Options': 'nosniff',
  };

  const server = createServer(async (req, res) => {
    const method = (req.method || 'GET').toUpperCase();
    if (method === 'OPTIONS') {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Method Not Allowed' }));
      return;
    }

    let url;
    try {
      url = new URL(req.url || '/', 'http://127.0.0.1');
    } catch {
      res.writeHead(400, { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Invalid URL' }));
      return;
    }

    if (!constantTimeTokenMatch(token, extractRequestToken(req, url))) {
      res.writeHead(401, { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }

    const rawPath = String(req.url || '/').split('?')[0];
    if (/(?:^|\/)(?:\.\.|%2e%2e)(?:\/|$)/i.test(rawPath)) {
      res.writeHead(403, { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Forbidden' }));
      return;
    }

    const pathname = url.pathname;
    if (pathname === '/health') {
      res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(method === 'HEAD' ? undefined : JSON.stringify({ ok: true }));
      return;
    }

    if (pathname.startsWith('/book/')) {
      const bookId = decodeURIComponent(pathname.slice('/book/'.length));
      if (!/^[a-zA-Z0-9_-]{1,80}$/.test(bookId)) {
        res.writeHead(400, { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Invalid bookId' }));
        return;
      }
      try {
        const { buffer, mimeType } = await host.readRawBook(bookId);
        res.writeHead(200, {
          ...corsHeaders,
          'Content-Type': mimeType,
          'Content-Length': buffer.byteLength,
          'Cache-Control': 'no-store',
        });
        res.end(method === 'HEAD' ? undefined : buffer);
      } catch {
        res.writeHead(404, { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Book not found' }));
      }
      return;
    }

    if (pathname.startsWith('/cover/')) {
      const bookId = decodeURIComponent(pathname.slice('/cover/'.length));
      if (!/^[a-zA-Z0-9_-]{1,80}$/.test(bookId)) {
        res.writeHead(400, { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Invalid bookId' }));
        return;
      }
      try {
        const cover = await host.readCoverBytes(bookId);
        if (!cover) {
          res.writeHead(404, { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Cover not found' }));
          return;
        }
        res.writeHead(200, {
          ...corsHeaders,
          'Content-Type': cover.mimeType,
          'Content-Length': cover.buffer.byteLength,
          'Cache-Control': 'no-store',
        });
        res.end(method === 'HEAD' ? undefined : cover.buffer);
      } catch {
        res.writeHead(404, { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Cover not found' }));
      }
      return;
    }

    if (pathname.startsWith('/blob/')) {
      const blobId = decodeURIComponent(pathname.slice('/blob/'.length));
      const entry = blobs.get(blobId);
      if (!entry) {
        res.writeHead(404, { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Blob expired' }));
        return;
      }
      res.writeHead(200, {
        ...corsHeaders,
        'Content-Type': entry.mimeType,
        'Content-Length': entry.bytes.byteLength,
        'Cache-Control': 'no-store',
      });
      res.end(method === 'HEAD' ? undefined : entry.bytes);
      return;
    }

    if (pathname.startsWith('/static/')) {
      const rawRel = pathname.slice('/static/'.length);
      let rel;
      try {
        rel = decodeURIComponent(rawRel);
      } catch {
        res.writeHead(400, { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Invalid static path' }));
        return;
      }
      if (!rel || rel.includes('\0') || rel.startsWith('/')) {
        res.writeHead(400, { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Invalid static path' }));
        return;
      }
      const rootStatic = path.resolve(staticDir);
      const target = path.resolve(rootStatic, rel);
      if (!isInside(rootStatic, target) || target === rootStatic) {
        res.writeHead(403, { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Forbidden' }));
        return;
      }
      try {
        const info = lstatSync(target);
        if (info.isSymbolicLink() || !info.isFile()) {
          res.writeHead(404, { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Static asset not found' }));
          return;
        }
        const bytes = await readFile(target);
        res.writeHead(200, {
          ...corsHeaders,
          'Content-Type': staticMimeType(target),
          'Content-Length': bytes.byteLength,
          'Cache-Control': 'private, max-age=3600',
        });
        res.end(method === 'HEAD' ? undefined : bytes);
      } catch {
        res.writeHead(404, { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Static asset not found' }));
      }
      return;
    }

    res.writeHead(404, { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Not Found' }));
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  server.unref?.();

  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const origin = `http://127.0.0.1:${port}`;
  return {
    origin,
    baseUrl: origin,
    port,
    token,
    urlFor(pathname) {
      const clean = pathname.startsWith('/') ? pathname : `/${pathname}`;
      const sep = clean.includes('?') ? '&' : '?';
      return `${origin}${clean}${sep}token=${encodeURIComponent(token)}`;
    },
    registerBytes(bytes, mimeType = 'application/octet-stream') {
      const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
      const id = randomUUID();
      blobs.set(id, { bytes: buf, mimeType });
      blobBytes += buf.byteLength;
      evictBlobs();
      return `${origin}/blob/${id}?token=${encodeURIComponent(token)}`;
    },
    close: async () => {
      blobs.clear();
      blobBytes = 0;
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

export const TOOL_DEFINITIONS = [
  {
    name: 'open_reader',
    title: '乔木阅读',
    description:
      'Open the Qiaomu Reader studio in the Antigravity side pane or full page: read EPUB, PDF, TXT, Markdown, and HTML books with highlights, notes, vocabulary, TTS speech, and AI co-reading.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        bookId: {
          type: 'string',
          description: 'Optional book ID to open directly in the reader.',
        },
      },
    },
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: '乔木阅读' },
          { type: 'global', title: '乔木阅读' },
        ],
      },
    },
  },
  {
    name: 'reader_library',
    title: 'Qiaomu Reader Library',
    description:
      'Manage the Qiaomu Reader library: list books on the shelf, import a local EPUB/PDF/MD/TXT/HTML file path into the library, or search shelf metadata.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'import', 'search'],
          description: 'list: list books in the library; import: import a local EPUB/PDF/MD/TXT/HTML file path; search: search shelf metadata.',
        },
        path: {
          type: 'string',
          description: 'Local file path to import (required when action is "import").',
        },
        query: {
          type: 'string',
          description: 'Search query matching title, author, format, or language (for action "search").',
        },
      },
    },
  },
  {
    name: 'reader_read_context',
    title: 'Read Qiaomu Reader Context',
    description:
      'Read active reading context, highlights, notes, bookmarks, and optional chapter text for a book (bookId).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        bookId: {
          type: 'string',
          description: 'Book ID from reader_library. Optional if active co-reading context is already set.',
        },
        includeChapterText: {
          type: 'boolean',
          description: 'Whether to also extract plain text for the current or specified chapter (default: true).',
        },
        chapter: {
          type: 'integer',
          minimum: 1,
          description: 'Optional 1-based chapter or page number to read.',
        },
      },
    },
  },
  {
    name: 'reader_export_notes',
    title: 'Export Qiaomu Reader Notes',
    description: 'Export highlights, notes, and vocabulary for a book (bookId) as Markdown.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['bookId'],
      properties: {
        bookId: {
          type: 'string',
          description: 'Book ID from reader_library.',
        },
      },
    },
  },
  {
    name: 'host_rpc',
    title: 'Qiaomu Reader Host RPC',
    description: 'Internal bridge used by the Qiaomu Reader MCP App.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['method'],
      properties: {
        method: { type: 'string', enum: [...ALLOWED_RPC_METHODS] },
        args: { type: 'array' },
      },
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
];

function resourceMeta(preview) {
  const originDomains = preview?.origin ? [preview.origin] : [];
  return {
    ui: {
      prefersBorder: false,
      csp: {
        resourceDomains: [
          ...originDomains,
          'https://hackerbooks.qiaomu.ai',
          'https://www.gutenberg.org',
          'https://covers.openlibrary.org',
        ],
        connectDomains: [...originDomains],
      },
    },
  };
}

export function createMcpRuntime(options = {}) {
  const pkg = readPackageMeta();
  const host = new ReaderHostService({
    dataDir: options.dataDir ?? resolveDataDir(),
    libraryDir: options.libraryDir,
    workspaceRoot: options.workspaceRoot,
    folder: options.folder,
  });
  const staticDir = options.staticDir || resolveStaticDir();
  let previewPromise = null;
  let previewInstance = null;

  const ensurePreview = async () => {
    if (options.enablePreview === false) return null;
    if (!previewPromise) {
      previewPromise = startPreviewServer({ host, staticDir }).then((srv) => {
        previewInstance = srv;
        return srv;
      });
    }
    return previewPromise;
  };

  async function callTool(name, args = {}) {
    if (name === 'open_reader') {
      const preview = await ensurePreview();
      const bookId = typeof args.bookId === 'string' && args.bookId.trim() ? args.bookId.trim() : null;
      return {
        content: [
          {
            type: 'text',
            text: bookId ? `Opened 乔木阅读 (bookId: ${bookId}).` : 'Opened 乔木阅读.',
          },
        ],
        structuredContent: {
          bookId,
          ...(preview ? { previewOrigin: preview.origin, previewToken: preview.token } : {}),
        },
      };
    }

    if (name === 'reader_library') {
      const action = args?.action;
      if (action === 'list') {
        const library = await host.library();
        const result = {
          root: host.info().root,
          count: library.books.length,
          books: library.books.map((book) => ({
            id: book.id,
            title: book.title,
            author: book.author,
            format: book.format,
            bytes: book.bytes,
            chapterCount: book.chapterCount,
            openedAt: book.openedAt,
            readProgress: book.readProgress,
            highlightCount: book.highlightCount,
          })),
        };
        return {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
          structuredContent: result,
        };
      }

      if (action === 'import') {
        const imported = await host.importPath(args?.path);
        const result = { imported: imported.book, from: imported.from };
        return {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
          structuredContent: result,
        };
      }

      if (action === 'search') {
        const library = await host.library();
        const query = String(args?.query || '').trim().toLowerCase();
        const terms = query.split(/\s+/).filter(Boolean);
        const matches = library.books.filter((book) => {
          if (!terms.length) return true;
          const hay = `${book.title} ${book.author} ${book.format} ${book.language} ${book.identifier}`.toLowerCase();
          return terms.every((t) => hay.includes(t));
        });
        const result = {
          query: String(args?.query || ''),
          count: matches.length,
          books: matches.map((book) => ({
            id: book.id,
            title: book.title,
            author: book.author,
            format: book.format,
            bytes: book.bytes,
            chapterCount: book.chapterCount,
            readProgress: book.readProgress,
            highlightCount: book.highlightCount,
          })),
        };
        return {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
          structuredContent: result,
        };
      }

      throw new Error(`Unsupported reader_library action: ${String(action)}`);
    }

    if (name === 'reader_read_context') {
      const readingContext = host.getReadingContext();
      let bookId = typeof args.bookId === 'string' && args.bookId.trim() ? args.bookId.trim() : '';
      if (!bookId && readingContext?.bookId) bookId = readingContext.bookId;
      const library = await host.library();
      if (!bookId && library.books.length > 0) {
        const sorted = [...library.books].sort((a, b) => (b.openedAt || 0) - (a.openedAt || 0));
        bookId = sorted[0]?.id || '';
      }
      const book = bookId ? library.books.find((b) => b.id === bookId) || null : null;
      const state = bookId ? await host.loadState({ bookId }) : null;
      const notes = (state?.highlights || []).filter((item) => Boolean(item.note && String(item.note).trim()));

      let chapterData = null;
      if (bookId && book && book.file && args.includeChapterText !== false) {
        const chapterNum = Number.isInteger(args.chapter)
          ? args.chapter
          : Math.max(1, (Number(state?.locator?.chapterIndex) || 0) + 1);
        try {
          chapterData = await host.readChapter(bookId, chapterNum);
        } catch {
          chapterData = null;
        }
      }

      const result = {
        bookId: bookId || null,
        book: book
          ? {
              id: book.id,
              title: book.title,
              author: book.author,
              format: book.format,
              chapterCount: book.chapterCount,
            }
          : null,
        locator: state?.locator || null,
        highlights: (state?.highlights || []).map((item) => ({
          id: item.id,
          text: item.text,
          note: item.note || '',
          color: item.color || 'yellow',
          chapterHref: item.chapterHref || '',
          percent: item.percent ?? 0,
        })),
        notes: notes.map((item) => ({
          id: item.id,
          text: item.text,
          note: item.note,
          chapterHref: item.chapterHref || '',
        })),
        bookmarks: state?.bookmarks || [],
        vocabularyCount: Array.isArray(state?.vocabulary) ? state.vocabulary.length : 0,
        readingContext: readingContext ? readingContext.material : null,
        chapterText: chapterData,
      };
      return {
        content: [{ type: 'text', text: clipText(JSON.stringify(result, null, 2), 16000) }],
        structuredContent: result,
      };
    }

    if (name === 'reader_export_notes') {
      const bookId = typeof args?.bookId === 'string' ? args.bookId.trim() : '';
      if (!bookId) throw new Error('reader_export_notes requires bookId');
      const exported = await host.exportNotes({ bookId });
      const result = {
        bookId,
        path: exported.path,
        markdown: exported.markdown,
      };
      return {
        content: [{ type: 'text', text: clipText(exported.markdown, 16000) }],
        structuredContent: result,
      };
    }

    if (name === 'host_rpc') {
      const method = String(args.method || '');
      if (!ALLOWED_RPC_METHODS.has(method)) {
        return {
          content: [{ type: 'text', text: `Unknown host_rpc method: ${method}` }],
          structuredContent: { ok: false, error: `Unknown host_rpc method: ${method}` },
        };
      }
      const rpcArgs = Array.isArray(args.args) ? args.args : [];
      try {
        let value = await host[method](...rpcArgs);
        if (method === 'info') {
          const preview = await ensurePreview();
          if (preview) {
            value = { ...value, previewOrigin: preview.origin, previewToken: preview.token };
          }
        }
        if (method === 'fontAction' && typeof value?.base64 === 'string') {
          const bytes = Buffer.from(value.base64, 'base64');
          if (bytes.byteLength > 500 * 1024) {
            const preview = await ensurePreview();
            if (preview) {
              const mimeType =
                value.format === 'woff2'
                  ? 'font/woff2'
                  : value.format === 'woff'
                    ? 'font/woff'
                    : value.format === 'otf'
                      ? 'font/otf'
                      : 'font/ttf';
              const previewUrl = preview.registerBytes(bytes, mimeType);
              value = { ...value, base64: undefined, previewUrl };
            }
          }
        }
        return {
          content: [{ type: 'text', text: 'ok' }],
          structuredContent: { ok: true, value },
        };
      } catch (e) {
        const msg = e?.message || String(e);
        return {
          content: [{ type: 'text', text: msg }],
          structuredContent: { ok: false, error: msg },
        };
      }
    }

    throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32601 });
  }

  async function handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return null;
    const { id, method, params } = msg;
    const isNotification = id === undefined || id === null;
    const ok = (result) => (isNotification ? null : { jsonrpc: '2.0', id, result });
    const err = (code, message) => (isNotification ? null : { jsonrpc: '2.0', id, error: { code, message } });

    try {
      if (method === 'initialize') {
        await ensurePreview();
        const reqVer = params?.protocolVersion;
        const protocolVersion = SUPPORTED_VERSIONS.includes(reqVer) ? reqVer : SUPPORTED_VERSIONS[0];
        return ok({
          protocolVersion,
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: 'qiaomu-reader-agy', version: pkg.version || '0.1.0' },
        });
      }
      if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
        return null;
      }
      if (method === 'ping') return ok({});
      if (method === 'tools/list') return ok({ tools: TOOL_DEFINITIONS });
      if (method === 'tools/call') {
        try {
          return ok(await callTool(params?.name, params?.arguments || {}));
        } catch (e) {
          if (e.code) return err(e.code, e.message);
          return ok({ isError: true, content: [{ type: 'text', text: e?.message || String(e) }] });
        }
      }
      if (method === 'resources/list') {
        const preview = await ensurePreview();
        return ok({
          resources: [
            {
              uri: APP_URI,
              name: '乔木阅读',
              description: 'Interactive EPUB/PDF/TXT/Markdown/HTML reader with highlights, notes, vocabulary, and AI co-reading.',
              mimeType: 'text/html;profile=mcp-app',
              _meta: resourceMeta(preview),
            },
          ],
        });
      }
      if (method === 'resources/read') {
        if (params?.uri !== APP_URI) return err(-32002, `Resource not found: ${params?.uri}`);
        const preview = await ensurePreview();
        return ok({
          contents: [
            {
              uri: APP_URI,
              mimeType: 'text/html;profile=mcp-app',
              text: readAppHtml(preview),
              _meta: resourceMeta(preview),
            },
          ],
        });
      }
      return err(-32601, `Method not found: ${method}`);
    } catch (e) {
      return err(-32603, e?.message || String(e));
    }
  }

  return {
    host,
    ensurePreview,
    get preview() { return previewInstance; },
    handleMessage,
    close: async () => {
      host.dispose();
      if (previewInstance) {
        await previewInstance.close();
        previewInstance = null;
      } else if (previewPromise) {
        const srv = await previewPromise.catch(() => null);
        if (srv) await srv.close();
      }
      previewPromise = null;
    },
  };
}

async function main() {
  // Guard JSON-RPC stdout from any third-party console.log calls.
  console.log = (...args) => {
    process.stderr.write(`${args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}\n`);
  };
  const runtime = createMcpRuntime();
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const send = (obj) => {
    if (obj) process.stdout.write(JSON.stringify(obj) + '\n');
  };

  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    send(await runtime.handleMessage(msg));
  });

  const shutdown = async () => {
    await runtime.close().catch(() => {});
    process.exit(0);
  };
  rl.on('close', shutdown);
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch((e) => {
    process.stderr.write(`[qiaomu-reader-agy] fatal: ${e?.stack || e?.message || e}\n`);
    process.exit(1);
  });
}
