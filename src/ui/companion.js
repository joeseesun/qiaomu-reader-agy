import * as React from 'react';
import { createPortal } from 'react-dom';
import { IconClose, IconPlus } from './icons.js';
import { readQuickPrompts } from './quick-prompts.js';
import { pdfContextText } from './pdf-context-locale.js';

const h = React.createElement;

function formatReadingMessage({ title, author, chapter, selectionText, pageText, question }) {
  const header = [`《${title || '未命名'}》`, author ? `作者：${author}` : '', chapter && chapter !== title ? `章节：${chapter}` : '']
    .filter(Boolean)
    .join(' · ');
  const parts = [`[乔木阅读 · ${header}]`];
  if (selectionText) {
    parts.push(`引用选段：\n> ${selectionText.replace(/\s+/g, ' ').trim()}`);
  } else if (pageText) {
    const excerpt = pageText.replace(/\s+/g, ' ').trim();
    const clipped = excerpt.length > 600 ? `${excerpt.slice(0, 600).trimEnd()}…` : excerpt;
    if (clipped) parts.push(`当前页摘录：\n${clipped}`);
  }
  if (question) parts.push(question.trim());
  return parts.join('\n\n');
}

function AntigravityCompanion({ ui, bookId, chapterIndex, engine, chatApi }) {
  const book = ui.bookOf(bookId);
  const selection = ui.useSel((state) => state.companionSelection);
  const [pageText, setPageText] = React.useState('');
  const [pageReady, setPageReady] = React.useState(false);
  const [pageSource, setPageSource] = React.useState(null);
  const [rawPdfContext, setPdfContext] = React.useState(null);
  const pdfContext = rawPdfContext?.owner === engine ? rawPdfContext : null;
  const isPdf = engine?.book?.format === 'pdf';
  const promptLanguage = ui.t('prompts.language', 'zh');
  const [prompts, setPrompts] = React.useState(() => readQuickPrompts(promptLanguage));
  const [question, setQuestion] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState('');
  const [error, setError] = React.useState('');
  const chapter = engine?.book?.chapters?.[chapterIndex]?.label || `第 ${chapterIndex + 1} 章`;
  const sourceLabel = `${[book?.title || '未命名', chapter !== book?.title ? chapter : ''].filter(Boolean).join(' · ')}${selection?.text ? ' · 选段已关联' : ''}`;
  const canSend = Boolean(chatApi?.canSend?.());
  const canAttach = Boolean(chatApi?.canAttach?.());

  React.useEffect(() => {
    let cancelled = false;
    setPageText('');
    setPageReady(false);
    Promise.resolve(engine?.plainTextOf?.(chapterIndex))
      .then((text) => {
        if (!cancelled) {
          setPageText(String(text || ''));
          setPageSource({ engine, index: chapterIndex });
          setPageReady(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPageSource({ engine, index: chapterIndex });
          setPageReady(true);
        }
      });
    return () => { cancelled = true; };
  }, [engine, chapterIndex]);

  React.useEffect(() => {
    setPdfContext(null);
    if (!isPdf) return undefined;
    const controller = new AbortController();
    Promise.resolve()
      .then(() => engine.documentContext({ signal: controller.signal }))
      .then((data) => { if (!controller.signal.aborted) setPdfContext({ owner: engine, data }); })
      .catch((cause) => { if (!controller.signal.aborted) setPdfContext({ owner: engine, error: cause }); });
    return () => controller.abort();
  }, [engine, isPdf]);

  React.useEffect(() => {
    const reload = () => setPrompts(readQuickPrompts(promptLanguage));
    reload();
    window.addEventListener('qmr-prompts-changed', reload);
    return () => window.removeEventListener('qmr-prompts-changed', reload);
  }, [promptLanguage]);

  const pdfData = pdfContext?.data;
  const contextReady = pageReady && pageSource?.engine === engine && pageSource.index === chapterIndex && (!isPdf || !!pdfContext);

  React.useEffect(() => {
    if (!contextReady || typeof chatApi?.setReadingContext !== 'function') return undefined;
    let cancelled = false;
    const request = {
      sessionId: 'agy-active',
      bookId,
      title: book?.title || '',
      author: book?.author || '',
      chapter,
      page: pageText,
      selection: selection?.text || '',
      ...(pdfData
        ? {
            document: pdfData.text,
            documentInfo: {
              format: 'pdf',
              totalPages: pdfData.totalPages,
              textPages: pdfData.textPages,
              includedPages: pdfData.includedPages,
              sourceChars: pdfData.sourceChars,
              truncated: pdfData.truncated,
              ocr: false,
            },
          }
        : {}),
    };
    void Promise.resolve(chatApi.setReadingContext(request)).catch((cause) => {
      if (!cancelled) setError(`阅读上下文同步失败：${cause?.message || String(cause)}`);
    });
    return () => { cancelled = true; };
  }, [bookId, book?.title, book?.author, chapter, pageText, selection?.text, pdfData, contextReady, chatApi]);

  const dispatchMessage = async (promptText, { newChat = false, attachOnly = false } = {}) => {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const payload = formatReadingMessage({
        title: book?.title,
        author: book?.author,
        chapter,
        selectionText: selection?.text || '',
        pageText,
        question: promptText,
      });
      const res = attachOnly
        ? await chatApi.attachContext(payload)
        : await chatApi.sendToChat(payload, { newChat });
      if (!res?.ok) {
        setError('当前环境不支持发送或复制，请手动复制选段。');
      } else if (res.mode === 'clipboard') {
        setNotice(canSend ? '已复制到剪贴板。' : '全页模式不支持直接发送，已将引用与提问复制到剪贴板。');
      } else if (res.mode === 'context') {
        setNotice('已将阅读上下文附加到下一条消息。');
      } else if (res.mode === 'new-chat') {
        setNotice('已开启新对话并发送阅读提问。');
      } else {
        setNotice('已发送给当前 Antigravity 对话。');
      }
      if (!attachOnly && promptText === question && res?.ok && res.mode !== 'clipboard') {
        setQuestion('');
      }
    } catch (cause) {
      setError(cause?.message || String(cause));
    } finally {
      setBusy(false);
    }
  };

  return h(
    'div',
    { className: 'qmr-companion' },
    h(
      'div',
      { className: 'qmr-panel-head' },
      h('strong', { className: 'qmr-panel-title' }, 'AI 伴读'),
      h('span', { className: 'qmr-companion-source', title: sourceLabel }, sourceLabel),
      h(
        'button',
        {
          type: 'button',
          className: 'qmr-icon-btn',
          title: '关闭伴读',
          'aria-label': '关闭伴读',
          onClick: () => ui.setPanel(null),
        },
        h(IconClose, { width: 16, height: 16 }),
      ),
    ),
    isPdf
      ? h(
          'div',
          { className: 'qmr-companion-context-status', role: pdfContext?.error ? 'alert' : 'status' },
          pdfContext?.error
            ? pdfContextText(ui, 'failed')
            : !pdfContext
              ? pdfContextText(ui, 'extracting')
              : !pdfData?.text
                ? pdfContextText(ui, 'empty')
                : pdfData.truncated
                  ? pdfContextText(ui, 'sampled', { included: pdfData.includedPages.length, total: pdfData.textPages })
                  : pdfContextText(ui, 'full', { pages: pdfData.totalPages }),
        )
      : null,
    h(
      'div',
      { className: 'qmr-agy-companion' },
      selection?.text
        ? h(
            'div',
            { className: 'qmr-agy-quote' },
            h(
              'div',
              { className: 'qmr-agy-quote-head' },
              h('span', null, '已关联选段'),
              h(
                'button',
                {
                  type: 'button',
                  className: 'qmr-btn qmr-btn-sm',
                  onClick: () => ui.store.set({ companionSelection: null }),
                },
                '清除',
              ),
            ),
            h('p', { className: 'qmr-agy-quote-body' }, selection.text),
          )
        : null,
      h(
        'div',
        { className: 'qmr-companion-prompts', role: 'group', 'aria-label': ui.t('prompts.title', '快捷提示词') },
        h(
          'div',
          { className: 'qmr-companion-prompt-scroll' },
          prompts.map((item) =>
            h(
              'button',
              {
                key: item.id,
                type: 'button',
                title: item.body,
                disabled: busy || !contextReady,
                onClick: () => void dispatchMessage(item.body),
              },
              item.title,
            ),
          ),
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'qmr-companion-add-prompt',
            'aria-label': ui.t('prompts.manage', '管理快捷提示词'),
            onClick: () => ui.store.set({ promptManagerOpen: true }),
          },
          h(IconPlus, { width: 14, height: 14 }),
        ),
      ),
      h('textarea', {
        className: 'qmr-agy-input',
        value: question,
        placeholder: canSend
          ? '输入想问 Agent 的问题，或点击上方快捷提示词直接发送…'
          : '输入提问内容，点击下方按钮复制引用与问题…',
        onChange: (event) => setQuestion(event.target.value),
        onKeyDown: (event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && question.trim()) {
            event.preventDefault();
            void dispatchMessage(question);
          }
        },
      }),
      h(
        'div',
        { className: 'qmr-agy-actions' },
        h(
          'button',
          {
            type: 'button',
            className: 'qmr-btn qmr-btn-primary',
            disabled: busy || !contextReady || (!question.trim() && !selection?.text),
            onClick: () => void dispatchMessage(question.trim() || '请结合上下文帮我解读这段内容。'),
          },
          canSend ? '发给当前对话' : '复制提问与引用',
        ),
        canSend
          ? h(
              'button',
              {
                type: 'button',
                className: 'qmr-btn',
                disabled: busy || !contextReady || (!question.trim() && !selection?.text),
                onClick: () => void dispatchMessage(question.trim() || '请结合上下文帮我解读这段内容。', { newChat: true }),
              },
              '新对话提问',
            )
          : null,
        canAttach
          ? h(
              'button',
              {
                type: 'button',
                className: 'qmr-btn',
                disabled: busy || !contextReady,
                onClick: () => void dispatchMessage(question.trim(), { attachOnly: true }),
              },
              '附加为上下文',
            )
          : null,
      ),
      !canSend && !canAttach
        ? h('p', { className: 'qmr-agy-notice' }, '提示：在左侧全页模式下无法直接发送到对话，按钮会自动复制上下文与提问；在右侧辅助面板打开可直接一键发送。')
        : null,
      notice ? h('p', { className: 'qmr-agy-notice', role: 'status' }, notice) : null,
      error ? h('div', { className: 'qmr-companion-error', role: 'alert' }, error) : null,
    ),
  );
}

export function CompanionPanel({ ui, bookId, chapterIndex, engine, chatApi, SessionProvider, renderSlot }) {
  if (!SessionProvider || !renderSlot || typeof chatApi?.openChat !== 'function') {
    return h(AntigravityCompanion, { ui, bookId, chapterIndex, engine, chatApi });
  }

  const book = ui.bookOf(bookId);
  const selection = ui.useSel((state) => state.companionSelection);
  const [workspaceId, setWorkspaceId] = React.useState(() => chatApi?.defaultWorkspace?.());
  const [chat, setChat] = React.useState(null);
  const [chatBookId, setChatBookId] = React.useState(null);
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [pageText, setPageText] = React.useState('');
  const [pageReady, setPageReady] = React.useState(false);
  const [pageSource, setPageSource] = React.useState(null);
  const [rawPdfContext, setPdfContext] = React.useState(null);
  const pdfContext = rawPdfContext?.owner === engine ? rawPdfContext : null;
  const isPdf = engine?.book?.format === 'pdf';
  const [attached, setAttached] = React.useState('');
  const promptLanguage = ui.t('prompts.language', 'zh');
  const [prompts, setPrompts] = React.useState(() => readQuickPrompts(promptLanguage));
  const [promptMount, setPromptMount] = React.useState(null);
  const [sendingPrompt, setSendingPrompt] = React.useState(false);
  const generation = React.useRef(0);
  const owned = React.useRef(null);
  const chatRoot = React.useRef(null);
  const sending = React.useRef(false);
  const insertedQuote = React.useRef('');
  const insertedQuoteText = React.useRef('');
  const contextQueue = React.useRef(Promise.resolve());
  const shownChat = React.useRef(false);
  const chapter = engine?.book?.chapters?.[chapterIndex]?.label || `第 ${chapterIndex + 1} 章`;
  const sourceLabel = `${[book?.title || '未命名', chapter !== book?.title ? chapter : ''].filter(Boolean).join(' · ')}${selection?.text ? ' · 选段已关联' : ''}`;

  React.useEffect(() => {
    if (workspaceId || !chatApi) return undefined;
    return chatApi.watchWorkspaces?.(() => setWorkspaceId(chatApi.defaultWorkspace?.()));
  }, [workspaceId, chatApi]);
  React.useEffect(() => {
    let cancelled = false;
    setPageText('');
    setPageReady(false);
    Promise.resolve(engine?.plainTextOf?.(chapterIndex)).then((text) => { if (!cancelled) { setPageText(String(text || '')); setPageSource({engine,index:chapterIndex}); setPageReady(true); } }).catch(() => { if (!cancelled) {setPageSource({engine,index:chapterIndex});setPageReady(true);} });
    return () => { cancelled = true; };
  }, [engine, chapterIndex]);
  React.useEffect(() => () => { generation.current += 1; owned.current?.release(); owned.current = null; }, []);
  React.useEffect(() => {
    setPdfContext(null);
    if (!isPdf) return undefined;
    const controller = new AbortController();
    Promise.resolve().then(() => engine.documentContext({signal:controller.signal}))
      .then(data => { if (!controller.signal.aborted) setPdfContext({owner:engine,data}); })
      .catch(error => { if (!controller.signal.aborted) setPdfContext({owner:engine,error}); });
    return () => controller.abort();
  }, [engine, isPdf]);
  React.useEffect(() => {
    const reload = () => setPrompts(readQuickPrompts(promptLanguage));
    reload();
    window.addEventListener('qmr-prompts-changed', reload);
    return () => window.removeEventListener('qmr-prompts-changed', reload);
  }, [promptLanguage]);

  const start = React.useCallback(async (fresh = false) => {
    if (!workspaceId || !chatApi) return;
    const token = ++generation.current;
    setBusy(true);
    setError('');
    let acquired;
    try {
      const key = `qmr.chat.${workspaceId}.${bookId}`;
      const saved = fresh ? null : localStorage.getItem(key);
      try { acquired = await chatApi.openChat({ workspaceId, sessionId: saved || undefined }); }
      catch (cause) {
        if (!saved) throw cause;
        localStorage.removeItem(key);
        acquired = await chatApi.openChat({ workspaceId });
      }
      if (token !== generation.current) { acquired.release(); return; }
      owned.current?.release();
      owned.current = acquired;
      insertedQuote.current = '';
      insertedQuoteText.current = '';
      setAttached('');
      shownChat.current = false;
      setChatBookId(bookId);
      setChat(acquired);
      localStorage.setItem(key, acquired.sessionId);
      acquired = null;
    } catch (cause) {
      acquired?.release();
      if (token === generation.current) setError(cause?.message || String(cause));
    } finally { if (token === generation.current) setBusy(false); }
  }, [bookId, chatApi, workspaceId]);

  React.useEffect(() => { if (workspaceId) void start(); }, [workspaceId, bookId, start]);

  const pdfData = pdfContext?.data;
  const contextReady = pageReady && pageSource?.engine === engine && pageSource.index === chapterIndex && (!isPdf || !!pdfContext);
  const contextKey = `${bookId}|${chapterIndex}|${selection?.text || ''}|${pageText}|${pdfData?.text || ''}|${pdfContext?.error ? 'page-fallback' : ''}`;
  const chatVisible = !!chat && chatBookId === bookId && (shownChat.current || attached === contextKey);
  React.useEffect(() => {
    if (!chat || chatBookId !== bookId || !contextReady) return undefined;
    let cancelled = false;
    setAttached('');
    const request = {
      sessionId: chat.sessionId, title: book?.title || '', author: book?.author || '',
      chapter, page: pageText, selection: selection?.text || '',
      ...(pdfData ? {document:pdfData.text, documentInfo:{format:'pdf',totalPages:pdfData.totalPages,textPages:pdfData.textPages,includedPages:pdfData.includedPages,sourceChars:pdfData.sourceChars,truncated:pdfData.truncated,ocr:false}} : {}),
    };
    contextQueue.current = contextQueue.current.catch(() => {}).then(async () => {
      if (cancelled) return;
      await chatApi.setReadingContext(request);
      if (!cancelled) { setAttached(contextKey); setError(''); }
    }).catch((cause) => { if (!cancelled) setError(`阅读上下文未关联：${cause?.message || String(cause)}`); });
    return () => { cancelled = true; };
  }, [chat, chatApi, chatBookId, contextKey, contextReady]);

  React.useEffect(() => {
    if (!chatVisible || attached !== contextKey || !selection?.text || !selection.id) return;
    const id = `${chat.sessionId}:${selection.id}`;
    if (insertedQuote.current === id) return;
    try {
      const excerpt = selection.text.replace(/\s+/g, ' ').trim();
      const preview = excerpt.length > 110 ? `${excerpt.slice(0, 110).trimEnd()}…` : excerpt;
      const quoteDraft = `引用选段：「${preview}」`;
      chat.insertContext(quoteDraft);
      insertedQuote.current = id;
      insertedQuoteText.current = quoteDraft;
    } catch (cause) { setError(`选文未加入输入框：${cause?.message || String(cause)}`); }
  }, [chat, chatVisible, selection, attached, contextKey]);

  React.useEffect(() => {
    if (!chat || !SessionProvider) return undefined;
    const root = chatRoot.current;
    if (!root) return undefined;
    const mount = document.createElement('div');
    mount.className = 'qmr-companion-prompt-anchor';
    let placed = false;
    const place = () => {
      const seat = root.querySelector('[data-composer-seat]');
      if (!seat?.parentNode) return;
      if (mount.nextSibling !== seat) seat.parentNode.insertBefore(mount, seat);
      if (!placed) { placed = true; setPromptMount(mount); }
    };
    const observer = new MutationObserver(place);
    observer.observe(root, { childList: true, subtree: true });
    place();
    return () => { observer.disconnect(); mount.remove(); setPromptMount(null); };
  }, [chat, SessionProvider, chatVisible]);

  const quick = async (item) => {
    if (!chatVisible || busy || sending.current || attached !== contextKey) return;
    sending.current = true;
    setSendingPrompt(true);
    setError('');
    try { await chat.submitPrompt(item.body, insertedQuoteText.current); insertedQuoteText.current = ''; }
    catch (cause) { setError(`快捷发送失败：${cause?.message || String(cause)}`); }
    finally { sending.current = false; setSendingPrompt(false); }
  };
  if (chatVisible) shownChat.current = true;

  return h('div', { className: 'qmr-companion' },
    h('div', { className: 'qmr-panel-head' },
      h('strong', { className: 'qmr-panel-title' }, 'AI 伴读'),
      h('span', { className: 'qmr-companion-source', title: sourceLabel }, sourceLabel),
      h('button', { type: 'button', className: 'qmr-icon-btn', title: '新伴读对话', 'aria-label': '新伴读对话', disabled: busy || !workspaceId, onClick: () => void start(true) }, h(IconPlus, { width: 16, height: 16 })),
      h('button', { type: 'button', className: 'qmr-icon-btn', title: '关闭伴读', 'aria-label': '关闭伴读', onClick: () => ui.setPanel(null) }, h(IconClose, { width: 16, height: 16 }))),
    error ? h('div', { className: 'qmr-companion-error', role: 'alert' }, error,
      h('button', { type: 'button', onClick: () => void start() }, '重试')) : null,
    isPdf ? h('div', {className:'qmr-companion-context-status',role:pdfContext?.error?'alert':'status'}, pdfContext?.error ? pdfContextText(ui,'failed') : !pdfContext ? pdfContextText(ui,'extracting') : !pdfData?.text ? pdfContextText(ui,'empty') : pdfData.truncated ? pdfContextText(ui,'sampled',{included:pdfData.includedPages.length,total:pdfData.textPages}) : pdfContextText(ui,'full',{pages:pdfData.totalPages})) : null,
    !chatVisible && !error ? h('div', { className: 'qmr-busy' }, !workspaceId ? '正在连接默认工作区…' : !chat || chatBookId !== bookId ? '正在打开对话…' : '正在关联阅读上下文…') : null,
    chatVisible && SessionProvider && renderSlot
      ? h('div', { className: 'qmr-native-chat', ref: chatRoot }, h(SessionProvider, { session: chat.reference }, renderSlot('qiaomu-reader.chat', {})))
      : null,
    promptMount ? createPortal(h('div', { className: 'qmr-companion-prompts', role: 'group', 'aria-label': ui.t('prompts.title', '快捷提示词') },
      h('div', { className: 'qmr-companion-prompt-scroll' }, prompts.map((item) => h('button', {
        key: item.id, type: 'button', title: item.body, 'aria-label': ui.t('prompts.send', '直接发送：{title}').replace('{title}', item.title),
        disabled: sendingPrompt || busy || attached !== contextKey, onClick: () => void quick(item),
      }, item.title))),
      h('button', { type: 'button', className: 'qmr-companion-add-prompt', 'aria-label': ui.t('prompts.manage', '管理快捷提示词'), onClick: () => ui.store.set({ promptManagerOpen: true }) }, h(IconPlus, { width: 14, height: 14 }))), promptMount) : null,
  );
}
