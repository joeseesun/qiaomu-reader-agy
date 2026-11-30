/**
 * Antigravity companion bridge: replaces DSH native-chat.js so selecting passages
 * and asking AI sends or attaches quotes + chapter context via app.sendMessage /
 * app.updateModelContext (with clipboard fallback in global mode).
 */
export function createAgyChatBridge(app, hostApi = null) {
  const getCaps = () => app?.getHostCapabilities?.() || {};

  return {
    canSend() {
      return Boolean(getCaps().message);
    },
    canAttach() {
      return Boolean(getCaps().updateModelContext);
    },
    async setReadingContext(request) {
      if (typeof hostApi?.setReadingContext === 'function') {
        return hostApi.setReadingContext(request);
      }
      return { ok: false, reason: 'host-unavailable' };
    },
    async sendToChat(text, { newChat = false } = {}) {
      const value = String(text || '').trim();
      if (!value) return { ok: false, reason: 'empty' };
      const caps = getCaps();
      if (caps.message) {
        await app.sendMessage(
          { role: 'user', content: [{ type: 'text', text: value }] },
          newChat
            ? { _meta: { 'com.google.antigravity/message': { target: 'new' } } }
            : undefined,
        );
        return { ok: true, mode: newChat ? 'new-chat' : 'send' };
      }
      if (caps.updateModelContext) {
        await app.updateModelContext({ content: [{ type: 'text', text: value }] });
        return { ok: true, mode: 'context' };
      }
      if (globalThis.navigator?.clipboard?.writeText) {
        await globalThis.navigator.clipboard.writeText(value);
        return { ok: true, mode: 'clipboard' };
      }
      return { ok: false, reason: 'unsupported' };
    },
    async attachContext(text) {
      const value = String(text || '').trim();
      if (!value) return { ok: false, reason: 'empty' };
      const caps = getCaps();
      if (caps.updateModelContext) {
        await app.updateModelContext({ content: [{ type: 'text', text: value }] });
        return { ok: true, mode: 'context' };
      }
      if (globalThis.navigator?.clipboard?.writeText) {
        await globalThis.navigator.clipboard.writeText(value);
        return { ok: true, mode: 'clipboard' };
      }
      return { ok: false, reason: 'unsupported' };
    },
  };
}
