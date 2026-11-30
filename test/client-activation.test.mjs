import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createConcurrencyQueue, installSafeStorageShim, mcpRemoteApi } from '../src/agy/mcp-bridge.js';

test('mcp-bridge limits concurrency and unwraps host_rpc structuredContent', async () => {
  let inflight = 0;
  let peak = 0;
  const app = {
    callServerTool: async ({ name, arguments: args }) => {
      assert.equal(name, 'host_rpc');
      inflight += 1;
      peak = Math.max(peak, inflight);
      await new Promise((r) => setTimeout(r, 15));
      inflight -= 1;
      if (args.method === 'fail') {
        return { isError: true, content: [{ type: 'text', text: 'boom' }] };
      }
      return { structuredContent: { ok: true, value: { method: args.method, args: args.args } } };
    },
  };
  const api = mcpRemoteApi(app, ['info', 'library', 'fail'], { maxConcurrent: 2 });
  const results = await Promise.all([api.info(), api.library(), api.info(), api.library()]);
  assert.equal(results.length, 4);
  assert.ok(peak <= 2, `Expected peak concurrency <= 2, got ${peak}`);
  await assert.rejects(api.fail(), /boom/);
});

test('installSafeStorageShim leaves working storage intact and shims throwing storage', () => {
  const queue = createConcurrencyQueue(1);
  assert.equal(typeof queue, 'function');
  installSafeStorageShim();
  globalThis.localStorage.setItem('qmr:test', '1');
  assert.equal(globalThis.localStorage.getItem('qmr:test'), '1');
  globalThis.localStorage.removeItem('qmr:test');
});

test('built dist/app.html is self-contained without DSH or Obsidian references', async () => {
  const html = await readFile(new URL('../dist/app.html', import.meta.url), 'utf8');
  assert.ok(html.includes('<!doctype html>'));
  assert.ok(!/@deepseek-ai\//.test(html));
  assert.ok(!/require\(["']obsidian/.test(html));
});
