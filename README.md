# 乔木阅读 · Antigravity 插件

**中文** | [English](#english)

![乔木阅读书库界面](docs/screenshots/library.png)

> 把 **EPUB / PDF / TXT / Markdown / HTML 多格式沉浸式阅读器、四色划线批注、TTS 朗读、生词本与 Agent 伴读** 直接装进 Antigravity 侧边栏，一边阅读划线、一边把选段与章节上下文喂给 Agent 共读。
> Bring **an immersive EPUB/PDF/TXT/Markdown/HTML reader, four-color highlights, notes, vocabulary, TTS speech, and AI co-reading** directly into Antigravity's side pane.

[![CI](https://github.com/joeseesun/qiaomu-reader-agy/actions/workflows/ci.yml/badge.svg)](https://github.com/joeseesun/qiaomu-reader-agy/actions/workflows/ci.yml)
[![License: GPL-3.0-only](https://img.shields.io/badge/License-GPL--3.0--only-blue.svg)](LICENSE)
[![Antigravity Plugin](https://img.shields.io/badge/Antigravity-MCP%20App%20Plugin-black)](plugin.json)

---

## 这是什么

这是 [乔木阅读（Qiaomu Reader）](https://github.com/joeseesun/qiaomu-reader) 的 **Antigravity 原生插件版**，基于 [qiaomu-reader-dsh](https://github.com/joeseesun/qiaomu-reader-dsh) 改造而来：

- **零外部依赖一键安装**：仓库内已提交自包含编译产物 `dist/mcp-server.mjs`（含全部 Node 运行时依赖）和单文件 `dist/app.html`（4.69 MiB，含 PDF.js、内嵌 CMap/WASM 与 6 本内置公版书），安装后无需 `npm install` 即可直接运行。
- **双入口容器**：同时注册 Antigravity 右侧辅助面板（`aux_pane`）和左侧全页入口（`global`）。
- **本机 Token 鉴权流式预览服务**：大体积 EPUB/PDF 通过 `127.0.0.1` 临时端口 + 随机令牌的 HTTP 预览服务直接传输原始二进制字节（`/book/:bookId`、`/cover/:bookId`），彻底绕开 MCP `CallToolResult` 1 MiB 限制。
- **Agent 共读与笔记联动**：提供 `reader_library`、`reader_read_context`、`reader_export_notes` 工具及 `SKILL.md` / `rules/AGENTS.md`，Agent 可直接导入工作区书籍、读取你当前阅读的章节/选段与批注，并导出 Markdown 笔记。

![乔木阅读正文与划线界面](docs/screenshots/reading.png)

## 核心能力

| 能力 | 说明 |
|---|---|
| **多格式阅读引擎** | 支持 EPUB、PDF（含扫描页内嵌 CMap/WASM 与命名目的地/内链）、TXT（UTF-8/UTF-16/GB18030）、Markdown、HTML |
| **排版与离线字体** | 内置离线朱雀仿宋（`QiaomuReadingFangsong.woff2`）、13 套主题（含跟随宿主与电子墨水模式）、单双栏、字号/行距/页边距精细调节 |
| **划线、批注与生词本** | 四色划线、手写批注、命名书签、Markdown 笔记导出（保留手写区域）与回跳链接、免费查词与 AnkiConnect 导入 |
| **公开书源发现** | 支持 Hacker Books 书单、Project Gutenberg 公版书搜索下载，以及可选乔木书库接入 |
| **TTS 连续朗读** | 支持浏览器系统语音、macOS 本地语音、Edge 语音、Kokoro/MeloTTS 本地模型及 OpenAI/通义/豆包/MiniMax 等云端配置 |
| **Antigravity Agent 伴读** | 选中文字点 **问 AI** 或打开 **AI 伴读** 面板，可将选段、章节摘要与快捷提问一键发送到当前对话（`app.sendMessage`）或附加为上下文（`app.updateModelContext`） |

## 快速开始

### 最快安装路径（推荐）

要求已安装 Node.js >= 22 与 Antigravity CLI（`agy`）：

**方式 A · 一句话让 Antigravity 自己装（最省事）：**

直接在 Antigravity 对话框里发送：

> 「请帮我用 `agy plugin install https://github.com/joeseesun/qiaomu-reader-agy` 安装乔木阅读插件，安装完成后打开它的侧边栏面板。」

**方式 B · 终端一行命令安装：**

```bash
agy plugin install https://github.com/joeseesun/qiaomu-reader-agy
```

安装完成后无需重启，可在对话中直接说：

> 「打开乔木阅读面板，浏览书库或继续阅读」

或点击侧边栏 / 右侧面板 `+` 菜单中的 **乔木阅读** 打开可视化界面。

<details>
<summary>手动克隆安装（本地开发 / 离线调试）</summary>

```bash
git clone https://github.com/joeseesun/qiaomu-reader-agy.git ~/.gemini/config/plugins/qiaomu-reader
```

如需修改源码并重新构建：

```bash
cd ~/.gemini/config/plugins/qiaomu-reader
npm install
npm run check
agy plugin validate . --strict
```

</details>

## MCP 工具与 Skill 目录

| 名称 | 类型 | 说明 |
|---|---|---|
| `open_reader` | MCP Tool（UI 入口） | 打开「乔木阅读」面板，可选传入 `bookId` 直接打开指定书籍 |
| `reader_library` | MCP Tool（Agent 可调用） | `list` 列出书库、`import` 导入工作区 EPUB/PDF/MD/TXT/HTML 文件、`search` 检索书架元数据 |
| `reader_read_context` | MCP Tool（Agent 可调用） | 读取指定或当前正在伴读的书籍上下文、定位、划线、批注、书签及章节纯文本 |
| `reader_export_notes` | MCP Tool（Agent 可调用） | 导出指定书籍的划线、批注与生词本为 Markdown |
| `host_rpc` | MCP Tool（仅 App 内部可见） | 为 MCP App 前端提供 24 个宿主持久化和在线服务方法 |
| `qiaomu-reader` | Agent Skill (`skills/qiaomu-reader/SKILL.md`) | 指导 Agent 导入文档、读取共读上下文与导出阅读笔记 |

## 已知限制与边界

- **Antigravity iframe TTS 朗读限制**：在 Antigravity 中，MCP App 运行于隔离的 iframe 面板内。当你**关闭阅读器面板或切换到其他标签/面板**时，宿主会销毁或挂起当前 iframe，浏览器侧播放中的 TTS 语音（`speechSynthesis` 或 `<audio>`）会随之立即停止；目前 Antigravity 尚不支持面板关闭后的后台持续朗读。重新打开面板后，可从上次记录的段落位置继续朗读。
- **全页模式（`global`）发送限制**：在左侧全页模式下，Antigravity 宿主不提供当前对话句柄，「发给当前对话」会自动降级为复制提示词与引用选段到剪贴板；在右侧 `aux_pane` 面板中使用即可一键直接发送。
- **数据存储与联网边界**：书库索引、书籍文件、阅读进度、划线与导出的 Markdown 笔记均保存在 `${PLUGIN_DATA}/library/` 下；本地鉴权预览服务仅绑定 `127.0.0.1` 随机端口并校验每实例随机令牌；在线书单、Gutenberg 下载、Google 查词与云端 TTS 仅在用户主动触发时通过宿主进程请求，不在无操作时联网。

## 开源协议与致谢

- **开源协议**：**GPL-3.0-only**（详见 [LICENSE](LICENSE)）
- **原版与上游**：[joeseesun/qiaomu-reader](https://github.com/joeseesun/qiaomu-reader) · [joeseesun/qiaomu-reader-dsh](https://github.com/joeseesun/qiaomu-reader-dsh)
- **第三方许可声明**：PDF.js（Apache-2.0）、Marked / parse5 / ws / JSZip / React / `@modelcontextprotocol/ext-apps`（MIT）、朱雀仿宋阅读子集（OFL-1.1）及内置公版示例书来源详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

---

<a name="english"></a>
# English

> **Qiaomu Reader for Antigravity** — An immersive EPUB, PDF, TXT, Markdown, and HTML reader inside Antigravity with four-color highlights, annotations, vocabulary lists, TTS speech, and Agent co-reading.

## Quick Start

Requires Node.js >= 22 and Antigravity CLI (`agy`):

```bash
agy plugin install https://github.com/joeseesun/qiaomu-reader-agy
```

Then ask Antigravity to open **乔木阅读** (`open_reader`), import local books (`reader_library`), read active highlights and passages (`reader_read_context`), or export Markdown notes (`reader_export_notes`).

## Architecture Highlights

- **Zero-`node_modules` prebuilt plugin**: `dist/mcp-server.mjs` (all Node runtime dependencies bundled) and single-file `dist/app.html` (4.69 MiB) are committed directly so `agy plugin install` works without `npm install`.
- **Authenticated `127.0.0.1` preview server**: Streams `/book/:bookId` and `/cover/:bookId` binary payloads over a token-authenticated localhost HTTP server so multi-MB EPUB and PDF files never hit the 1 MiB `CallToolResult` cap.
- **Antigravity co-reading bridge**: Selecting passages and clicking **问 AI** or opening **AI 伴读** syncs reading context to the MCP host and sends/attaches quotes + chapter context via `app.sendMessage` / `app.updateModelContext` (falling back to clipboard copy in `global` full-page views).

## Known Limitations

- **TTS playback across panel close/switch**: Because Antigravity MCP Apps run inside an isolated iframe, **closing the reader panel or switching away from the panel unloads/suspends the iframe and stops active TTS audio playback**. Background TTS playback after panel dismissal is not supported by the Antigravity host iframe lifecycle; reopening the reader resumes from the last saved sentence position.
- **Direct send in `global` full-page view**: Antigravity does not expose a conversation handle in `global` sidebar mode, so co-reading actions fall back cleanly to copying formatted prompts + quotes to the clipboard. Open in `aux_pane` for one-click direct sending.
- **License**: **GPL-3.0-only**; see [LICENSE](LICENSE), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), and [docs/ADAPTATION.md](docs/ADAPTATION.md).
