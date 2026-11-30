import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const result = await build({
  entryPoints: ['src/host/index.js'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  external: ['pdfjs-dist/*', 'node:*'],
  loader: { '.py': 'text', '.woff2': 'base64' },
  banner: {
    js: "import { createRequire as __qmrCreateRequire } from 'node:module'; const require = __qmrCreateRequire(process.cwd()+'/package.json');",
  },
});
const { ReaderHostService } = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`
);

export async function hostHarness() {
  const root = await mkdtemp(path.join(tmpdir(), 'qmr-host-'));
  let service = new ReaderHostService({ workspaceRoot: root });
  const restart = () => {
    service.dispose();
    service = new ReaderHostService({ workspaceRoot: root });
    return service.api;
  };
  return {
    root,
    get api() { return service.api; },
    get service() { return service; },
    restart,
    tool: {
      execute: (args) => {
        if (args?.action === 'read') return service.readChapter(args.id, args.chapter ?? 1);
        throw new Error(`Unsupported harness action: ${args?.action}`);
      },
    },
    cleanup: async () => {
      service.dispose();
      await rm(root, { recursive: true, force: true });
    },
  };
}
