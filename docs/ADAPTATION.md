# 乔木阅读 · Antigravity 适配说明

- **上游源项目**：[joeseesun/qiaomu-reader](https://github.com/joeseesun/qiaomu-reader)（GPL-3.0-only）
- **DSH 迁移基线**：[joeseesun/qiaomu-reader-dsh](https://github.com/joeseesun/qiaomu-reader-dsh)

## 宿主能力映射

| 能力 | 原版 / DSH 实现 | Antigravity 适配方案 |
|---|---|---|
| 插件界面容器 | DSH `slots`（`main` + `sidebar.panellist`） | MCP App `ui://qiaomu-reader/app.html`（注册 `aux_pane` 与 `global` 双入口） |
| 数据持久化与 RPC | DSH `TypertRemoteService` + `Remote` | Plain `ReaderHostService` + `host_rpc`（allowlist 全部 24 个方法），数据落盘至 `${PLUGIN_DATA}/library` |
| 大体积书籍读取 | `readBookBytes` Base64 返回 | 本地 `127.0.0.1` 随机端口 + 令牌鉴权 HTTP 预览服务（`/book/:bookId`、`/cover/:bookId`、`/static/*`），规避 `CallToolResult` 1 MiB 限制 |
| 主题切换 | DSH CSS 变量 `--dsw-alias-*` | `src/agy/agy.css` 将 Antigravity `--color-*` 映射到全部 `--dsw-alias-*` 令牌，并支持 `.theme-dark` / `.theme-light` |
| AI 伴读 | DSH `native-chat.js`（`SessionProvider` + `renderSlot`） | `src/agy/agy-chat-bridge.js` + `CompanionPanel` 通过 `app.sendMessage` / `app.updateModelContext` 发送或附加阅读上下文，`global` 模式自动降级为复制 |
| Agent 书库工具 | DSH `tools.register` (`reader_library`) | MCP 工具：`open_reader`、`reader_library`（`list`/`import`/`search`）、`reader_read_context`、`reader_export_notes` |
| 运行时零依赖 | `index.js` + `client.js`（external `@deepseek-ai/*` / `pdfjs-dist`） | 全部运行时依赖打包进 `dist/mcp-server.mjs`（含 `createRequire` banner）与单文件 `dist/app.html`（4.69 MiB < 9.5 MiB 限额） |

## 已知边界

1. **Antigravity iframe TTS 生命周期**：由于 Antigravity 将 MCP App 渲染在隔离 iframe 中，关闭面板或切换面板会卸载/挂起 iframe，正在播放的 TTS 语音会停止；重新打开后可从已保存段落继续。
2. **`global` 模式伴读降级**：在左侧全页视图中，`app.getHostCapabilities()` 不含 `message` / `updateModelContext`，发送按钮自动退化为复制到剪贴板。
3. **PDF 补丁**：`scripts/patch-pdfjs.mjs` 幂等修复 `pdf.js` 句末标点截断问题，并在每次 `scripts/build.mjs` 执行打包前自动运行。
