import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  App as McpApp,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { installSafeStorageShim } from './mcp-bridge.js';
import { createReaderHostApi } from './reader-host-api.js';
import { createAgyChatBridge } from './agy-chat-bridge.js';
import { createDataLayer } from '../client/bridge.js';
import { disposeReaderFonts } from '../client/reader-fonts.js';
import { createUiStore } from '../ui/store.js';
import { ReaderOverlay } from '../ui/shell.js';
import { LIBRARY_MESSAGES, flatMessages } from '../ui/library-locale.js';
import { parseHighlightLink } from '../core/backlink.js';
import agyCss from './agy.css';

installSafeStorageShim();

const styleEl = document.createElement('style');
styleEl.textContent = agyCss;
document.head.append(styleEl);

function applyThemeContext(ctx) {
  const theme = ctx?.theme === 'dark' ? 'dark' : 'light';
  applyDocumentTheme(theme);
  const dark = theme === 'dark';
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.classList.toggle('theme-dark', dark);
  document.documentElement.classList.toggle('theme-light', !dark);
  document.body.classList.toggle('theme-dark', dark);
  document.body.classList.toggle('theme-light', !dark);
  if (ctx?.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

function detectHostLanguage(ctx) {
  const loc = String(ctx?.locale || globalThis.navigator?.language || 'zh').toLowerCase();
  return loc.startsWith('en') ? 'en' : 'zh';
}

function createTranslator(lang) {
  const dict = lang === 'en'
    ? { open: 'Qiaomu Reader', library: 'Library', reader: 'Reader', themeWhite: 'Pure white', ...flatMessages(LIBRARY_MESSAGES.en) }
    : { open: '乔木阅读', library: '书库', reader: '阅读', themeWhite: '纯白', ...flatMessages(LIBRARY_MESSAGES.zh) };
  return (key) => dict[key];
}

function createActions(data, store) {
  return {
    async refreshLibrary() {
      try {
        await data.refreshLibrary();
        const status = data.getStatus();
        store.set({ lastError: status.error ?? '' });
        return { ok: true };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        store.set({ lastError: message });
        return { ok: false, error: message };
      }
    },
    async openBook(bookId) {
      store.set({ lastError: '' });
      try {
        await data.openBook(bookId);
        store.set({ bookId, view: 'reader', panel: null, selection: null });
        return { ok: true };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        store.set({ lastError: message, view: 'library' });
        return { ok: false, error: message };
      }
    },
    async readBook(bookId) {
      try {
        const record = await data.openBook(bookId);
        return { ok: true, bytes: record.bytes };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
    async importBook(file) {
      try {
        const result = await data.importBook(file);
        if (result.ok === true) {
          store.set({ lastError: '', notice: `已导入《${result.book.title}》` });
          return { ok: true, book: result.book };
        }
        store.set({ lastError: result.error ?? '导入失败' });
        return { ok: false, error: result.error ?? '导入失败' };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        store.set({ lastError: message });
        return { ok: false, error: message };
      }
    },
    async removeBook(bookId) {
      try {
        const result = await data.removeBook(bookId);
        if (result.ok !== true) return { ok: false, error: result.error ?? '删除失败' };
        const current = store.get();
        if (current.bookId === bookId) store.set({ bookId: null, view: 'library' });
        return { ok: true };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
    restoreBook: (bookId) => data.restoreBook(bookId),
    async saveState(bookId, nextState) {
      try {
        data.persistState(bookId, nextState);
        await data.flushStateWrites(bookId);
        return { ok: true };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
    async exportNotes(bookId) {
      try {
        const result = await data.exportNotes(bookId);
        return { ok: true, markdown: result.markdown };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
    close() {
      store.set({ view: 'library', panel: null, selection: null });
      return { ok: true };
    },
    open(bookId = null) {
      const current = store.get();
      store.set({
        visible: true,
        openSignal: (current.openSignal ?? 0) + 1,
        bookId: bookId ?? current.bookId,
        view: bookId === null && current.bookId === null ? 'library' : 'reader',
      });
      return { ok: true };
    },
  };
}

function AgyRoot() {
  const [state, setState] = useState({
    ready: false,
    data: null,
    store: null,
    actions: null,
    chatApi: null,
    t: null,
    initialBookId: null,
    error: '',
  });

  useEffect(() => {
    let alive = true;
    let pendingBookId = null;

    const mcpApp = new McpApp(
      { name: 'qiaomu-reader', version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.1.0' },
      {},
    );
    const hostApi = createReaderHostApi(mcpApp);
    const chatApi = createAgyChatBridge(mcpApp, hostApi);
    const data = createDataLayer();
    const store = createUiStore({
      visible: true,
      view: 'library',
      bookId: null,
      panel: null,
      searchQuery: '',
      selection: null,
      notice: null,
      lastError: '',
      openSignal: 0,
    });
    const actions = createActions(data, store);

    const applyRequestedBook = (bookId) => {
      if (typeof bookId !== 'string' || !bookId.trim()) return;
      const clean = bookId.trim();
      pendingBookId = clean;
      if (store.get().readyFlag) {
        void actions.refreshLibrary().then(() => actions.openBook(clean));
      }
    };

    const unsubData = data.subscribe(() => {
      const current = store.get();
      store.set({ dataRevision: (current.dataRevision ?? 0) + 1 });
    });

    const onLinkClick = (event) => {
      const anchor = event.target?.closest?.('a[href]');
      const target = parseHighlightLink(anchor?.getAttribute('href'));
      if (!target) return;
      event.preventDefault();
      store.set({ visible: true, jumpTarget: target });
    };
    globalThis.addEventListener?.('click', onLinkClick, true);

    mcpApp.onhostcontextchanged = (ctx) => {
      applyThemeContext(ctx);
      if (!alive) return;
      const lang = detectHostLanguage(ctx);
      setState((prev) => (prev.ready ? { ...prev, t: createTranslator(lang) } : prev));
    };

    mcpApp.ontoolinput = ({ arguments: args }) => {
      applyRequestedBook(args?.bookId);
    };

    mcpApp.ontoolresult = (result) => {
      const sc = result?.structuredContent;
      if (!sc) return;
      if (sc.previewOrigin && sc.previewToken) {
        hostApi.setPreviewConfig({ origin: sc.previewOrigin, token: sc.previewToken });
      }
      applyRequestedBook(sc.bookId);
    };

    mcpApp
      .connect()
      .then(async () => {
        if (!alive) return;
        const ctx = mcpApp.getHostContext();
        applyThemeContext(ctx || { theme: 'light' });
        const lang = detectHostLanguage(ctx);
        try {
          await data.setHost(hostApi);
        } catch (err) {
          store.set({ lastError: `宿主书库连接失败：${err?.message || err}` });
        }
        await data.refreshLibrary().catch(() => {});
        if (!alive) return;
        store.set({ readyFlag: true });
        setState({
          ready: true,
          data,
          store,
          actions,
          chatApi,
          t: createTranslator(lang),
          initialBookId: pendingBookId,
          error: '',
        });
      })
      .catch((e) => {
        if (!alive) return;
        setState((prev) => ({
          ...prev,
          error: e?.message || String(e),
        }));
      });

    return () => {
      alive = false;
      unsubData();
      globalThis.removeEventListener?.('click', onLinkClick, true);
      disposeReaderFonts();
    };
  }, []);

  const readerProps = useMemo(() => {
    if (!state.ready) return null;
    return {
      embedded: true,
      store: state.store,
      t: state.t,
      getBooks: () => state.data.getLibrary().books,
      getStatus: () => state.data.getStatus(),
      engineOf: (bookId) => state.data.getEngine(bookId),
      progressOf: (bookId) => state.data.progressOf(bookId),
      stateOf: async (bookId) => {
        try {
          return await state.data.ensureState(bookId);
        } catch {
          return state.data.primeState(bookId);
        }
      },
      actions: state.actions,
      data: state.data,
      chatApi: state.chatApi,
      initialBookId: state.initialBookId,
    };
  }, [state]);

  if (state.error) {
    return <p role="alert" className="qmr-agy-error">{state.error}</p>;
  }
  if (!state.ready || !readerProps) {
    return <div className="qmr-agy-loading">正在加载乔木阅读…</div>;
  }
  return <ReaderOverlay {...readerProps} />;
}

const mount = document.getElementById('app') || document.body;
createRoot(mount).render(<AgyRoot />);
