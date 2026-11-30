import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { get as httpGet } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { createSubtleDigestShim, mcpRemoteApi } from '../src/agy/mcp-bridge.js';
import { STARTER_BOOKS } from '../media/starter-books.js';
import { navigationPdf } from './fixtures/pdf-fixtures.mjs';

function startMcpClient(dataDir, serverPath = 'dist/mcp-server.mjs') {
  const child = spawn(
    process.execPath,
    [serverPath, `--data-dir=${dataDir}`],
    { stdio: ['pipe', 'pipe', 'pipe'] },
  );
  const pending = new Map();
  let nextId = 1;
  const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const msg = JSON.parse(line);
    if (msg.id != null && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    }
  });
  const request = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  const close = async () => {
    rl.close();
    child.stdin.end();
    await new Promise((resolve) => child.once('exit', resolve));
  };
  return { request, close };
}

test('bundled MCP stdio server handles tools, preview HTTP streaming, reading context, and note export', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'qiaomu-reader-agy-'));
  const client = startMcpClient(dir);
  try {
    const init = await client.request('initialize', { protocolVersion: '2025-06-18' });
    assert.equal(init.protocolVersion, '2025-06-18');
    assert.equal(init.serverInfo.name, 'qiaomu-reader-agy');

    const { tools } = await client.request('tools/list');
    assert.deepEqual(
      tools.map((t) => t.name),
      ['open_reader', 'reader_library', 'reader_read_context', 'reader_export_notes', 'host_rpc'],
    );

    const launcher = tools.find((t) => t.name === 'open_reader');
    assert.equal(launcher._meta.ui.resourceUri, 'ui://qiaomu-reader/app.html');
    assert.equal(launcher._meta['com.google.antigravity/ui'].entrypoints.length, 2);

    const hostRpcTool = tools.find((t) => t.name === 'host_rpc');
    assert.deepEqual(hostRpcTool._meta.ui.visibility, ['app']);
    assert.equal(hostRpcTool.inputSchema.properties.method.enum.length, 24);

    const { resources } = await client.request('resources/list');
    assert.equal(resources[0].uri, 'ui://qiaomu-reader/app.html');
    assert.equal(resources[0].mimeType, 'text/html;profile=mcp-app');

    const readRes = await client.request('resources/read', { uri: 'ui://qiaomu-reader/app.html' });
    const html = readRes.contents[0].text;
    assert.ok(html.includes('<!doctype html>'));
    assert.ok(html.includes('window.__QMR_PREVIEW__='));
    const csp = readRes.contents[0]._meta.ui.csp;
    assert.equal(csp.connectDomains.length, 1);
    assert.ok(csp.connectDomains[0].startsWith('http://127.0.0.1:'));
    assert.ok(csp.resourceDomains.includes(csp.connectDomains[0]));

    const opened = await client.request('tools/call', { name: 'open_reader', arguments: {} });
    const { previewOrigin, previewToken } = opened.structuredContent;
    assert.ok(previewOrigin.startsWith('http://127.0.0.1:'));
    assert.ok(previewToken.length >= 32);

    // Import an EPUB and a Markdown file into the library
    const epubBytes = Buffer.from(STARTER_BOOKS[0].data, 'base64');
    const epubPath = path.join(dir, 'sample.epub');
    await writeFile(epubPath, epubBytes);
    const mdPath = path.join(dir, 'notes-sample.md');
    await writeFile(mdPath, '# 第一章\n\n这是测试阅读内容。\n\n## 第二章\n\n继续阅读。');

    const importEpub = await client.request('tools/call', {
      name: 'reader_library',
      arguments: { action: 'import', path: epubPath },
    });
    const epubId = importEpub.structuredContent.imported.id;
    assert.ok(epubId);

    const importMd = await client.request('tools/call', {
      name: 'reader_library',
      arguments: { action: 'import', path: mdPath },
    });
    const mdId = importMd.structuredContent.imported.id;

    const listed = await client.request('tools/call', {
      name: 'reader_library',
      arguments: { action: 'list' },
    });
    assert.equal(listed.structuredContent.count, 2);

    const searched = await client.request('tools/call', {
      name: 'reader_library',
      arguments: { action: 'search', query: 'notes-sample' },
    });
    assert.equal(searched.structuredContent.count, 1);
    assert.equal(searched.structuredContent.books[0].id, mdId);

    // Preview HTTP server rejects missing/invalid tokens and serves raw book + cover bytes
    const unauth = await fetch(`${previewOrigin}/book/${epubId}`);
    assert.equal(unauth.status, 401);

    const bookResp = await fetch(`${previewOrigin}/book/${epubId}?token=${previewToken}`);
    assert.equal(bookResp.status, 200);
    const fetchedBytes = Buffer.from(await bookResp.arrayBuffer());
    assert.deepEqual(fetchedBytes, epubBytes);

    const coverResp = await fetch(`${previewOrigin}/cover/${epubId}?token=${previewToken}`);
    assert.equal(coverResp.status, 200);
    assert.match(coverResp.headers.get('content-type'), /^image\//);
    assert.ok((await coverResp.arrayBuffer()).byteLength > 100);

    const previewUrl = new URL(previewOrigin);
    const traversalStatus = await new Promise((resolve, reject) => {
      httpGet(
        { host: previewUrl.hostname, port: Number(previewUrl.port), path: `/static/%2e%2e/package.json?token=${previewToken}` },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      ).on('error', reject);
    });
    assert.equal(traversalStatus, 403);

    // host_rpc state persistence + reading context
    const saved = await client.request('tools/call', {
      name: 'host_rpc',
      arguments: {
        method: 'saveState',
        args: [
          {
            bookId: mdId,
            state: {
              locator: { chapterIndex: 1, chapterHref: 'text/page-2.xhtml', scroll: 0.5 },
              highlights: [
                { id: 'hl-1', text: '继续阅读', note: '重要批注', color: 'yellow', chapterHref: 'text/page-2.xhtml', percent: 0.6 },
              ],
              bookmarks: [{ id: 'bm-1', label: '书签一', chapterIndex: 1, scroll: 0.5 }],
            },
          },
        ],
      },
    });
    assert.equal(saved.structuredContent.ok, true);

    const ctxSet = await client.request('tools/call', {
      name: 'host_rpc',
      arguments: {
        method: 'setReadingContext',
        args: [{ sessionId: 'agy-active', bookId: mdId, title: 'notes-sample', chapter: '第二章', page: '继续阅读。', selection: '继续阅读' }],
      },
    });
    assert.equal(ctxSet.structuredContent.ok, true);

    const readCtx = await client.request('tools/call', {
      name: 'reader_read_context',
      arguments: { bookId: mdId },
    });
    assert.equal(readCtx.structuredContent.highlights.length, 1);
    assert.equal(readCtx.structuredContent.notes[0].note, '重要批注');
    assert.equal(readCtx.structuredContent.bookmarks.length, 1);
    assert.equal(readCtx.structuredContent.readingContext.selection, '继续阅读');
    assert.match(readCtx.structuredContent.chapterText.text, /继续阅读/);

    const exported = await client.request('tools/call', {
      name: 'reader_export_notes',
      arguments: { bookId: mdId },
    });
    assert.match(exported.structuredContent.markdown, /重要批注/);

    // Import and read a PDF chapter via reader_read_context
    const pdfPath = path.join(dir, 'sample.pdf');
    await writeFile(pdfPath, navigationPdf({ texts: ['Hello PDF Chapter One', 'Page Two'] }));
    const impPdf = await client.request('tools/call', {
      name: 'reader_library',
      arguments: { action: 'import', path: pdfPath },
    });
    const pdfId = impPdf.structuredContent.imported.id;
    const pdfCtx = await client.request('tools/call', {
      name: 'reader_read_context',
      arguments: { bookId: pdfId, chapter: 1 },
    });
    assert.match(pdfCtx.structuredContent.chapterText.text, /Hello PDF Chapter One/);

    // Unknown RPC method is cleanly rejected
    const badRpc = await client.request('tools/call', {
      name: 'host_rpc',
      arguments: { method: 'evalArbitrary', args: [] },
    });
    assert.equal(badRpc.structuredContent.ok, false);

    // Oversized fontAction read (zhuque ~900 KB) uses previewUrl and hydrates cleanly
    const fontRead = await client.request('tools/call', {
      name: 'host_rpc',
      arguments: { method: 'fontAction', args: [{ kind: 'read', id: 'zhuque' }] },
    });
    assert.equal(fontRead.structuredContent.ok, true);
    if (fontRead.structuredContent.value.previewUrl) {
      assert.equal(fontRead.structuredContent.value.base64, undefined);
      const fontResp = await fetch(fontRead.structuredContent.value.previewUrl);
      assert.equal(fontResp.status, 200);
      const fontBuf = Buffer.from(await fontResp.arrayBuffer());
      assert.equal(createHash('sha256').update(fontBuf).digest('hex'), fontRead.structuredContent.value.sha256);
    }
  } finally {
    await client.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('Reader mcp-bridge crypto.subtle shim and fontAction preview hydration work', async () => {
  const shim = createSubtleDigestShim();
  const sample = Buffer.from('qiaomu-reader-crypto-test-'.repeat(20));
  assert.equal(
    Buffer.from(await shim.digest('SHA-256', sample)).toString('hex'),
    createHash('sha256').update(sample).digest('hex'),
  );
  assert.equal(
    Buffer.from(await shim.digest('SHA-1', sample)).toString('hex'),
    createHash('sha1').update(sample).digest('hex'),
  );

  const fontBytes = Buffer.from('wOF2test-font-bytes');
  const api = mcpRemoteApi(
    {
      callServerTool: async () => ({
        structuredContent: {
          ok: true,
          value: {
            id: 'zhuque',
            format: 'woff2',
            sha256: createHash('sha256').update(fontBytes).digest('hex'),
            previewUrl: 'http://127.0.0.1:41235/blob/f1?token=t',
          },
        },
      }),
    },
    ['fontAction'],
    {
      fetchImpl: async (url) => {
        assert.equal(url, 'http://127.0.0.1:41235/blob/f1?token=t');
        return { ok: true, status: 200, arrayBuffer: async () => fontBytes.buffer.slice(fontBytes.byteOffset, fontBytes.byteOffset + fontBytes.byteLength) };
      },
    },
  );
  const out = await api.fontAction({ kind: 'read', id: 'zhuque' });
  assert.equal(out.base64, fontBytes.toString('base64'));
});
