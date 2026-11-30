import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAgyChatBridge } from '../src/agy/agy-chat-bridge.js';
import { createReaderHostApi } from '../src/agy/reader-host-api.js';

test('agy chat bridge sends messages in aux_pane, attaches context, and falls back to clipboard in global mode', async () => {
  const sent = [];
  const attached = [];
  let caps = { message: true, updateModelContext: true };
  const app = {
    getHostCapabilities: () => caps,
    sendMessage: async (msg, opts) => { sent.push({ msg, opts }); },
    updateModelContext: async (ctx) => { attached.push(ctx); },
  };
  const bridge = createAgyChatBridge(app, {
    setReadingContext: async (req) => ({ ok: true, sessionId: req.sessionId }),
  });

  assert.equal(bridge.canSend(), true);
  assert.equal(bridge.canAttach(), true);

  const r1 = await bridge.sendToChat('请解释这段');
  assert.deepEqual(r1, { ok: true, mode: 'send' });
  assert.equal(sent[0].msg.content[0].text, '请解释这段');
  assert.equal(sent[0].opts, undefined);

  const r2 = await bridge.sendToChat('新会话问题', { newChat: true });
  assert.deepEqual(r2, { ok: true, mode: 'new-chat' });
  assert.deepEqual(sent[1].opts, { _meta: { 'com.google.antigravity/message': { target: 'new' } } });

  const r3 = await bridge.attachContext('章节上下文');
  assert.deepEqual(r3, { ok: true, mode: 'context' });
  assert.equal(attached[0].content[0].text, '章节上下文');

  // Global mode: no message or updateModelContext capability -> clipboard fallback
  caps = {};
  const copied = [];
  const origNav = globalThis.navigator;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { clipboard: { writeText: async (text) => { copied.push(text); } } },
  });
  try {
    assert.equal(bridge.canSend(), false);
    assert.equal(bridge.canAttach(), false);
    const r4 = await bridge.sendToChat('复制我');
    assert.deepEqual(r4, { ok: true, mode: 'clipboard' });
    assert.equal(copied[0], '复制我');
  } finally {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: origNav });
  }
});

test('reader-host-api fetches book bytes from authenticated preview server and falls back to host_rpc', async () => {
  const rpcCalls = [];
  const mcpApp = {
    callServerTool: async (req) => {
      rpcCalls.push(req);
      return {
        structuredContent: {
          ok: true,
          value: { base64: Buffer.from('fallback-bytes').toString('base64'), bytes: 14 },
        },
      };
    },
  };
  const api = createReaderHostApi(mcpApp, { origin: 'http://127.0.0.1:43210', token: 'secret-token' });

  const oldFetch = globalThis.fetch;
  const fetchedUrls = [];
  globalThis.fetch = async (url) => {
    fetchedUrls.push(url);
    return new Response(Uint8Array.from([1, 2, 3, 4]), { status: 200 });
  };
  try {
    const res = await api.readBookBytes('book-123');
    assert.equal(fetchedUrls[0], 'http://127.0.0.1:43210/book/book-123?token=secret-token');
    assert.deepEqual(res.bytes, Uint8Array.from([1, 2, 3, 4]));
    assert.equal(rpcCalls.length, 0);

    // Fallback when preview fetch fails
    globalThis.fetch = async () => { throw new Error('connection refused'); };
    const fallback = await api.readBookBytes('book-123');
    assert.equal(rpcCalls.length, 1);
    assert.equal(rpcCalls[0].arguments.method, 'readBookBytes');
    assert.ok(fallback.base64);
  } finally {
    globalThis.fetch = oldFetch;
  }
});
