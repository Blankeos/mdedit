import Resizable from "corvu/resizable"
import { marked } from "marked"
import markedAlert from "marked-alert"
import { createMemo, createSignal, onMount, Show } from "solid-js"
import TurndownService from "turndown"
import { useMetadata } from "vike-metadata-solid"
import { IconGithub } from "@/assets/icons"
import { useTheme } from "@/contexts/theme.context"
import { Tippy } from "@/lib/solid-tippy/tippy"
import { type TiptapControls, TiptapEditor } from "@/lib/solid-tiptap/tiptap"
import getTitle from "@/utils/get-title"

marked.setOptions({ gfm: true, breaks: true })
marked.use(markedAlert())

type EditorMode = "split" | "unified"
const MODE_KEY = "mdedit-mode"

function writeMode(mode: EditorMode) {
  try {
    localStorage.setItem(MODE_KEY, mode)
  } catch {
    /* ignore */
  }
}

function sanitize(html: string): string {
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(html, "text/html")
    for (const el of doc.querySelectorAll("script,style")) {
      el.remove()
    }
    return doc.body.innerHTML
  }
  return html.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, "")
}

const tdService = new TurndownService({
  headingStyle: "atx",
  hr: "---",
  bulletListMarker: "-",
  codeBlockStyle: "fenced",
  emDelimiter: "*",
})

tdService.addRule("alert", {
  filter: (node) => node instanceof HTMLElement && node.classList.contains("markdown-alert"),
  replacement: (_content, node) => {
    const el = node as HTMLElement
    const type = el.getAttribute("data-alert-type") ?? "note"
    const bodyEl = el.querySelector<HTMLElement>(".markdown-alert-body")
    if (!bodyEl) return _content

    const bodyHtml = bodyEl.innerHTML
    const bodyMd = tdService.turndown(bodyHtml)
    const lines = bodyMd.trim().split("\n")
    const result = [`> [!${type.toUpperCase()}]`]
    for (const line of lines) {
      result.push(line ? `> ${line}` : ">")
    }
    return `\n\n${result.join("\n")}\n\n`
  },
})

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, "")
}

const DEFAULT_MD = `# A quiet place to write.

*mdedit* is a small, fast editor for **GitHub-flavored markdown** —
nothing more, nothing less.

---

## How it works

- Type on the left.
- Read on the right.
- Pass \`?content=...\` in the URL and it renders instantly.

> "The best tool is the one you forget you're using."

\`\`\`ts
const greet = (name: string) => \`hello, \${name}\`
console.log(greet("world"))
\`\`\`

| Feature | Status |
| --- | :---: |
| GFM tables | ✓ |
| Live preview | ✓ |
| Distractions | — |

> [!NOTE]
> Useful information that users should know, even when skimming.

> [!TIP]
> Helpful advice for doing things better or more easily.

> [!IMPORTANT]
> Key information users need to know to achieve their goal.

> [!WARNING]
> Urgent info that needs immediate user attention.

> [!CAUTION]
> Advises about risks or negative outcomes of certain actions.
`

export default function Page() {
  useMetadata({ title: getTitle("mdedit") })

  const { theme, toggleTheme } = useTheme()
  const [text, setText] = createSignal(DEFAULT_MD)
  const [mode, setMode] = createSignal<EditorMode>("unified")

  function applyMode(m: EditorMode) {
    if (typeof document !== "undefined") {
      document.documentElement.dataset.editorMode = m
    }
    writeMode(m)
  }
  const [splitRightHtml, setSplitRightHtml] = createSignal(sanitize(marked.parse(text()) as string))
  const [unifiedHtml, setUnifiedHtml] = createSignal(sanitize(marked.parse(text()) as string))

  let splitRightControls: TiptapControls | undefined
  let unifiedControls: TiptapControls | undefined

  let textareaRef: HTMLTextAreaElement | undefined
  let rightPaneRef: HTMLDivElement | undefined
  let isSyncingScroll = false
  let leftSyncTimer: ReturnType<typeof setTimeout> | null = null

  onMount(() => {
    const dom = document.documentElement.dataset.editorMode
    if ((dom === "split" || dom === "unified") && dom !== mode()) {
      setMode(dom)
    }

    const params = new URLSearchParams(window.location.search)
    const content = params.get("content")
    if (content !== null) {
      setText(content)
      const html = sanitize(marked.parse(content) as string)
      setSplitRightHtml(html)
      setUnifiedHtml(html)
      splitRightControls?.setContent(html)
      unifiedControls?.setContent(html)
    }
  })

  const handleTextareaInput = (value: string) => {
    setText(value)
    if (leftSyncTimer) clearTimeout(leftSyncTimer)
    leftSyncTimer = setTimeout(() => {
      const html = sanitize(marked.parse(value) as string)
      setSplitRightHtml(html)
      splitRightControls?.setContent(html)
      leftSyncTimer = null
    }, 400)
  }

  const handleRightSplitUpdate = (html: string) => {
    if (leftSyncTimer) {
      clearTimeout(leftSyncTimer)
      leftSyncTimer = null
    }
    setSplitRightHtml(html)
    const newText = tdService.turndown(html)
    setText(newText)
    if (textareaRef) textareaRef.value = newText
  }

  const handleUnifiedUpdate = (html: string) => {
    setUnifiedHtml(html)
  }

  const handleLeftScroll = () => {
    if (isSyncingScroll || !textareaRef || !rightPaneRef) return
    const el = textareaRef
    const ratio = el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight)
    isSyncingScroll = true
    rightPaneRef.scrollTop =
      ratio * Math.max(0, rightPaneRef.scrollHeight - rightPaneRef.clientHeight)
    requestAnimationFrame(() => {
      isSyncingScroll = false
    })
  }

  const handleRightScroll = () => {
    if (isSyncingScroll || !textareaRef || !rightPaneRef) return
    const el = rightPaneRef
    const ratio = el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight)
    isSyncingScroll = true
    textareaRef.scrollTop = ratio * Math.max(0, textareaRef.scrollHeight - textareaRef.clientHeight)
    requestAnimationFrame(() => {
      isSyncingScroll = false
    })
  }

  const toggleMode = () => {
    if (mode() === "unified") {
      const md = tdService.turndown(unifiedHtml())
      setText(md)
      const html = sanitize(marked.parse(md) as string)
      setSplitRightHtml(html)
      splitRightControls?.setContent(html)
      applyMode("split")
      setMode("split")
    } else {
      const html = sanitize(marked.parse(text()) as string)
      setUnifiedHtml(html)
      unifiedControls?.setContent(html)
      applyMode("unified")
      setMode("unified")
    }
  }

  const liveHtml = createMemo(() => (mode() === "split" ? splitRightHtml() : unifiedHtml()))
  const words = createMemo(() => {
    const stripped = stripTags(liveHtml()).trim()
    return stripped ? stripped.split(/\s+/).length : 0
  })
  const chars = createMemo(() => stripTags(liveHtml()).length)

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,500;0,6..72,600;0,6..72,700;1,6..72,400&family=JetBrains+Mono:wght@400;500&display=swap');

        :root, html.light {
          --paper: #f5f1e8;
          --paper-2: #efeadd;
          --ink: #1c1917;
          --ink-soft: #44403c;
          --muted: #8a8276;
          --rule: #e3ddcf;
          --accent: #b4451f;
          --selection: #f0d8a8;
        }

        html.dark {
          --paper: #16140f;
          --paper-2: #1f1c16;
          --ink: #ece6d6;
          --ink-soft: #c8c1ad;
          --muted: #7a7363;
          --rule: #2c281f;
          --accent: #e87a4a;
          --selection: #4a3a1f;
        }

        html, body { transition: background-color 200ms ease, color 200ms ease; }

        * { box-sizing: border-box; }

        html, body {
          margin: 0;
          background: var(--paper);
          color: var(--ink);
          -webkit-font-smoothing: antialiased;
          text-rendering: optimizeLegibility;
        }

        ::selection { background: var(--selection); color: var(--ink); }

        .md-shell {
          display: grid;
          grid-template-rows: auto 1fr auto;
          height: 100dvh;
          font-family: 'Newsreader', Georgia, serif;
        }

        .md-header {
          display: flex;
          align-items: baseline;
          justify-content: space-between;
          padding: 1.25rem 2rem 1rem;
          border-bottom: 1px solid var(--rule);
        }

        .md-brand {
          font-family: 'Instrument Serif', Georgia, serif;
          font-size: 1.75rem;
          font-style: italic;
          letter-spacing: 0.005em;
          line-height: 1;
          color: var(--ink);
        }
        .md-brand .dot {
          display: inline-block;
          width: 5px;
          height: 5px;
          border-radius: 999px;
          background: var(--accent);
          margin-left: 2px;
          vertical-align: 4px;
        }

        .md-meta {
          font-family: 'JetBrains Mono', ui-monospace, monospace;
          font-size: 0.68rem;
          letter-spacing: 0.14em;
          text-transform: uppercase;
          color: var(--muted);
          display: flex;
          gap: 1rem;
          align-items: center;
        }
        .md-meta b {
          font-weight: 500;
          color: var(--ink-soft);
        }

        .md-grid {
          display: flex;
          min-height: 0;
          width: 100%;
        }
        [data-editor-mode="unified"] .md-grid {
          display: none;
        }

        .md-unified {
          display: none;
          min-height: 0;
          height: 100%;
          overflow: auto;
          position: relative;
        }
        [data-editor-mode="unified"] .md-unified {
          display: block;
        }

        .md-pane {
          min-height: 0;
          height: 100%;
          overflow: auto;
          position: relative;
        }

        .md-handle {
          flex: 0 0 1px;
          width: 1px;
          align-self: stretch;
          background: var(--rule);
          position: relative;
          cursor: col-resize;
          outline: none;
          border: 0;
          padding: 0;
          margin: 0;
          transition: background 160ms ease;
        }
        .md-handle::before {
          content: "";
          position: absolute;
          top: 0;
          bottom: 0;
          left: -4px;
          right: -4px;
        }
        .md-handle:hover, .md-handle[data-dragging], .md-handle:focus-visible {
          background: var(--accent);
        }

        .md-label {
          position: sticky;
          top: 0;
          z-index: 1;
          font-family: 'JetBrains Mono', ui-monospace, monospace;
          font-size: 0.62rem;
          letter-spacing: 0.2em;
          text-transform: uppercase;
          color: var(--muted);
          padding: 1.1rem 2rem 0.6rem;
          background: linear-gradient(var(--paper) 75%, transparent);
          pointer-events: none;
        }
        .md-label .num {
          color: var(--accent);
          margin-right: 0.55rem;
          font-weight: 500;
        }

        .md-textarea {
          display: block;
          width: 100%;
          min-height: calc(100% - 3rem);
          border: 0;
          outline: 0;
          resize: none;
          background: transparent;
          color: var(--ink);
          padding: 0 2rem 3rem;
          font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
          font-size: 14px;
          line-height: 1.75;
          caret-color: var(--accent);
          tab-size: 2;
        }
        .md-textarea::placeholder { color: var(--muted); }

        .md-preview {
          padding: 0 2.25rem 4rem;
          font-family: 'Newsreader', Georgia, serif;
          font-size: 17px;
          line-height: 1.65;
          color: var(--ink);
          max-width: 42em;
        }

        .md-preview h1, .md-preview h2, .md-preview h3,
        .md-preview h4, .md-preview h5, .md-preview h6 {
          font-family: 'Instrument Serif', Georgia, serif;
          font-weight: 400;
          letter-spacing: 0.002em;
          line-height: 1.15;
          margin: 1.8em 0 0.5em;
          color: var(--ink);
        }
        .md-preview h1 { font-size: 2.4rem; margin-top: 0.6em; }
        .md-preview h2 {
          font-size: 1.7rem;
          padding-bottom: 0.25em;
          border-bottom: 1px solid var(--rule);
        }
        .md-preview h3 { font-size: 1.35rem; font-style: italic; }

        .md-preview p { margin: 0 0 1.05em; }
        .md-preview a {
          color: var(--accent);
          text-decoration: none;
          border-bottom: 1px solid currentColor;
          padding-bottom: 1px;
        }
        .md-preview strong { font-weight: 600; }
        .md-preview em { font-style: italic; }

        .md-preview ul, .md-preview ol { padding-left: 1.25em; margin: 0 0 1.1em; }
        .md-preview li { margin: 0.25em 0; }
        .md-preview ul li::marker { color: var(--accent); }

        .md-preview blockquote {
          margin: 1.4em 0;
          padding: 0.1em 0 0.1em 1.25em;
          border-left: 2px solid var(--accent);
          font-style: italic;
          color: var(--ink-soft);
        }

        .md-preview hr {
          border: 0;
          border-top: 1px solid var(--rule);
          margin: 2.2em 0;
        }

        .md-preview code {
          font-family: 'JetBrains Mono', ui-monospace, monospace;
          font-size: 0.85em;
          background: var(--paper-2);
          padding: 0.1em 0.4em;
          border-radius: 3px;
        }
        .md-preview pre {
          background: var(--paper-2);
          border: 1px solid var(--rule);
          border-radius: 4px;
          padding: 1em 1.1em;
          overflow-x: auto;
          margin: 1.3em 0;
          line-height: 1.6;
        }
        .md-preview pre code {
          background: transparent;
          padding: 0;
          font-size: 13px;
        }

        .md-preview table {
          width: 100%;
          border-collapse: collapse;
          margin: 1.4em 0;
          font-size: 0.95em;
        }
        .md-preview th, .md-preview td {
          padding: 0.55em 0.85em;
          border-bottom: 1px solid var(--rule);
          text-align: left;
        }
        .md-preview th {
          font-family: 'JetBrains Mono', monospace;
          font-size: 0.7rem;
          font-weight: 500;
          letter-spacing: 0.12em;
          text-transform: uppercase;
          color: var(--muted);
          border-bottom: 1px solid var(--ink-soft);
        }

        .md-preview img { max-width: 100%; border-radius: 3px; }

        .md-preview .markdown-alert {
          margin: 1.4em 0;
          padding: 0.85em 1.1em 0.95em;
          border-left: 2px solid var(--alert-color, var(--accent));
          background: var(--alert-bg, var(--paper-2));
          border-radius: 0 4px 4px 0;
          font-style: normal;
          color: var(--ink);
        }
        .md-preview .markdown-alert p { margin: 0.25em 0; font-style: normal; }
        .md-preview .markdown-alert p:last-child { margin-bottom: 0; }
        .md-preview .markdown-alert-title {
          display: flex;
          align-items: center;
          gap: 0.5em;
          font-family: 'JetBrains Mono', monospace;
          font-size: 0.68rem;
          font-weight: 500;
          letter-spacing: 0.18em;
          text-transform: uppercase;
          color: var(--alert-color, var(--accent));
          margin-bottom: 0.45em !important;
        }
        .md-preview .markdown-alert-title svg { display: none; }
        .md-preview .markdown-alert-note {
          --alert-color: #2563a8;
          --alert-bg: #eaf1f8;
        }
        .md-preview .markdown-alert-tip {
          --alert-color: #2f8a4d;
          --alert-bg: #ebf3ec;
        }
        .md-preview .markdown-alert-important {
          --alert-color: #7a3fb0;
          --alert-bg: #f1ebf6;
        }
        .md-preview .markdown-alert-warning {
          --alert-color: #b07a1f;
          --alert-bg: #f6efe1;
        }
        .md-preview .markdown-alert-caution {
          --alert-color: #b4451f;
          --alert-bg: #f5e8e1;
        }

        html.dark .md-preview .markdown-alert-note {
          --alert-color: #6aa8e0;
          --alert-bg: #16222e;
        }
        html.dark .md-preview .markdown-alert-tip {
          --alert-color: #6cc486;
          --alert-bg: #142318;
        }
        html.dark .md-preview .markdown-alert-important {
          --alert-color: #b78bd9;
          --alert-bg: #211827;
        }
        html.dark .md-preview .markdown-alert-warning {
          --alert-color: #d9a256;
          --alert-bg: #261d10;
        }
        html.dark .md-preview .markdown-alert-caution {
          --alert-color: #e87a4a;
          --alert-bg: #271510;
        }

        .md-iconbtn {
          appearance: none;
          background: transparent;
          border: 1px solid var(--rule);
          color: var(--ink-soft);
          width: 28px;
          height: 28px;
          border-radius: 4px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          font-family: 'JetBrains Mono', monospace;
          font-size: 0.7rem;
          line-height: 1;
          transition: color 160ms ease, border-color 160ms ease, background 160ms ease;
          gap: 0;
          padding: 0;
        }
        .md-iconbtn:hover { color: var(--accent); border-color: var(--accent); }
        .md-iconbtn svg { width: 14px; height: 14px; }
        .md-iconbtn.active {
          color: var(--accent);
          border-color: var(--accent);
          background: var(--paper-2);
        }

        /* ---- Tiptap editor (used in both modes) ---- */

        .md-tiptap-editor {
          font-family: 'Newsreader', Georgia, serif;
          font-size: 17px;
          line-height: 1.65;
          color: var(--ink);
          outline: none;
          min-height: 100%;
          caret-color: var(--accent);
        }

        .md-split-tiptap {
          padding: 0 2rem 3rem;
        }

        .md-unified-tiptap {
          padding: 0 2.25rem 4rem;
          max-width: 42em;
          margin: 0 auto;
        }

        .md-tiptap-editor p.is-editor-empty:first-child::before {
          content: attr(data-placeholder);
          color: var(--muted);
          pointer-events: none;
          float: left;
          height: 0;
          font-style: italic;
        }

        .md-tiptap-editor h1,
        .md-tiptap-editor h2,
        .md-tiptap-editor h3,
        .md-tiptap-editor h4,
        .md-tiptap-editor h5,
        .md-tiptap-editor h6 {
          font-family: 'Instrument Serif', Georgia, serif;
          font-weight: 400;
          letter-spacing: 0.002em;
          line-height: 1.15;
          margin: 1.8em 0 0.5em;
          color: var(--ink);
        }
        .md-tiptap-editor h1 { font-size: 2.4rem; margin-top: 0.6em; }
        .md-tiptap-editor h2 {
          font-size: 1.7rem;
          padding-bottom: 0.25em;
          border-bottom: 1px solid var(--rule);
        }
        .md-tiptap-editor h3 { font-size: 1.35rem; font-style: italic; }

        .md-tiptap-editor p { margin: 0 0 1.05em; }
        .md-tiptap-editor a {
          color: var(--accent);
          text-decoration: none;
          border-bottom: 1px solid currentColor;
          padding-bottom: 1px;
        }
        .md-tiptap-editor strong { font-weight: 600; }
        .md-tiptap-editor em { font-style: italic; }

        .md-tiptap-editor ul,
        .md-tiptap-editor ol {
          padding-left: 1.25em;
          margin: 0 0 1.1em;
        }
        .md-tiptap-editor li { margin: 0.25em 0; }
        .md-tiptap-editor ul li::marker { color: var(--accent); }

        .md-tiptap-editor blockquote {
          margin: 1.4em 0;
          padding: 0.1em 0 0.1em 1.25em;
          border-left: 2px solid var(--accent);
          font-style: italic;
          color: var(--ink-soft);
        }

        .md-tiptap-editor hr {
          border: 0;
          border-top: 1px solid var(--rule);
          margin: 2.2em 0;
        }

        .md-tiptap-editor code {
          font-family: 'JetBrains Mono', ui-monospace, monospace;
          font-size: 0.85em;
          background: var(--paper-2);
          padding: 0.1em 0.4em;
          border-radius: 3px;
        }
        .md-tiptap-editor pre {
          background: var(--paper-2);
          border: 1px solid var(--rule);
          border-radius: 4px;
          padding: 1em 1.1em;
          overflow-x: auto;
          margin: 1.3em 0;
          line-height: 1.6;
        }
        .md-tiptap-editor pre code {
          background: transparent;
          padding: 0;
          font-size: 13px;
        }

        .md-tiptap-editor table {
          width: 100%;
          border-collapse: collapse;
          margin: 1.4em 0;
          font-size: 0.95em;
        }
        .md-tiptap-editor th,
        .md-tiptap-editor td {
          padding: 0.55em 0.85em;
          border-bottom: 1px solid var(--rule);
          text-align: left;
        }
        .md-tiptap-editor th {
          font-family: 'JetBrains Mono', monospace;
          font-size: 0.7rem;
          font-weight: 500;
          letter-spacing: 0.12em;
          text-transform: uppercase;
          color: var(--muted);
          border-bottom: 1px solid var(--ink-soft);
        }

        .md-tiptap-editor img { max-width: 100%; border-radius: 3px; }

        .md-tiptap-editor .markdown-alert {
          margin: 1.4em 0;
          padding: 0.85em 1.1em 0.95em;
          border-left: 2px solid var(--alert-color, var(--accent));
          background: var(--alert-bg, var(--paper-2));
          border-radius: 0 4px 4px 0;
          font-style: normal;
          color: var(--ink);
        }
        .md-tiptap-editor .markdown-alert p {
          margin: 0.25em 0;
          font-style: normal;
        }
        .md-tiptap-editor .markdown-alert p:last-child {
          margin-bottom: 0;
        }
        .md-tiptap-editor .markdown-alert-title {
          font-family: 'JetBrains Mono', monospace;
          font-size: 0.68rem;
          font-weight: 500;
          letter-spacing: 0.18em;
          text-transform: uppercase;
          color: var(--alert-color, var(--accent));
          margin-bottom: 0.45em;
          user-select: none;
        }
        .md-tiptap-editor .markdown-alert-body {
        }
        .md-tiptap-editor .markdown-alert-note {
          --alert-color: #2563a8;
          --alert-bg: #eaf1f8;
        }
        .md-tiptap-editor .markdown-alert-tip {
          --alert-color: #2f8a4d;
          --alert-bg: #ebf3ec;
        }
        .md-tiptap-editor .markdown-alert-important {
          --alert-color: #7a3fb0;
          --alert-bg: #f1ebf6;
        }
        .md-tiptap-editor .markdown-alert-warning {
          --alert-color: #b07a1f;
          --alert-bg: #f6efe1;
        }
        .md-tiptap-editor .markdown-alert-caution {
          --alert-color: #b4451f;
          --alert-bg: #f5e8e1;
        }

        html.dark .md-tiptap-editor .markdown-alert-note {
          --alert-color: #6aa8e0;
          --alert-bg: #16222e;
        }
        html.dark .md-tiptap-editor .markdown-alert-tip {
          --alert-color: #6cc486;
          --alert-bg: #142318;
        }
        html.dark .md-tiptap-editor .markdown-alert-important {
          --alert-color: #b78bd9;
          --alert-bg: #211827;
        }
        html.dark .md-tiptap-editor .markdown-alert-warning {
          --alert-color: #d9a256;
          --alert-bg: #261d10;
        }
        html.dark .md-tiptap-editor .markdown-alert-caution {
          --alert-color: #e87a4a;
          --alert-bg: #271510;
        }

        .md-footer {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 0.7rem 2rem;
          border-top: 1px solid var(--rule);
          font-family: 'JetBrains Mono', monospace;
          font-size: 0.65rem;
          letter-spacing: 0.14em;
          text-transform: uppercase;
          color: var(--muted);
        }
        .md-footer .right { display: flex; gap: 1.6rem; }
        .md-footer .key {
          padding: 0.1rem 0.45rem;
          border: 1px solid var(--rule);
          border-radius: 3px;
          color: var(--ink-soft);
        }

        @media (max-width: 760px) {
          .md-grid { flex-direction: column; }
          .md-handle { display: none; }
          .md-header { padding: 1rem 1.25rem 0.75rem; }
          .md-footer { padding: 0.7rem 1.25rem; }
          .md-label, .md-tiptap-editor, .md-textarea { padding-left: 1.25rem; padding-right: 1.25rem; }
          .md-label { padding-left: 1.25rem !important; padding-right: 1.25rem !important; }
        }
      `}</style>

      <div class="md-shell">
        <header class="md-header">
          <div class="md-brand">
            mdedit
            <span class="dot" />
          </div>
          <div class="md-meta">
            <a
              class="md-iconbtn"
              href="https://github.com/blankeos/mdedit"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="View source on GitHub"
              title="View source on GitHub"
            >
              <IconGithub />
            </a>
            <button
              type="button"
              class="md-iconbtn"
              aria-label={`Switch to ${theme() === "dark" ? "light" : "dark"} mode`}
              title={`Switch to ${theme() === "dark" ? "light" : "dark"} mode`}
              onClick={toggleTheme}
            >
              <Show
                when={theme() === "dark"}
                fallback={
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.8"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  >
                    <circle cx="12" cy="12" r="4" />
                    <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
                  </svg>
                }
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                </svg>
              </Show>
            </button>
            <button
              type="button"
              class="md-iconbtn"
              classList={{ active: mode() === "split" }}
              aria-label={`Switch to ${mode() === "unified" ? "split" : "unified"} editor`}
              title={`Switch to ${mode() === "unified" ? "split" : "unified"} editor`}
              onClick={toggleMode}
            >
              <Show
                when={mode() === "split"}
                fallback={
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.8"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  >
                    <rect x="3" y="3" width="18" height="18" rx="2" />
                  </svg>
                }
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <rect x="3" y="3" width="7" height="18" rx="1" />
                  <rect x="14" y="3" width="7" height="18" rx="1" />
                </svg>
              </Show>
            </button>
            <Tippy
              props={{ placement: "bottom-end", interactive: true, maxWidth: 280 }}
              content={
                <div>
                  <h4>How to use</h4>
                  <p>
                    Type on the left, read on the right — or switch to unified Notion-style editing.
                  </p>
                  <p>
                    Pass <code>?content=</code> in the URL to prefill the editor &mdash; handy for
                    sharing a snippet via link.
                  </p>
                </div>
              }
            >
              <button type="button" class="md-iconbtn" aria-label="How to use">
                ?
              </button>
            </Tippy>
          </div>
        </header>

        <Resizable class="md-grid">
          <Resizable.Panel initialSize={0.5} minSize={0.2} class="md-pane">
            <div class="md-label">
              <span class="num">01</span>write
            </div>
            <textarea
              ref={textareaRef}
              class="md-textarea"
              onInput={(e) => handleTextareaInput(e.currentTarget.value)}
              onScroll={handleLeftScroll}
              onPaste={(e) => {
                const raw = e.clipboardData?.getData("text")
                if (!raw) return
                const converted = raw.replace(/\\n/g, "\n")
                if (converted !== raw) {
                  e.preventDefault()
                  const ta = e.currentTarget
                  const start = ta.selectionStart
                  const end = ta.selectionEnd
                  const before = ta.value.slice(0, start)
                  const after = ta.value.slice(end)
                  const newVal = before + converted + after
                  ta.value = newVal
                  handleTextareaInput(newVal)
                  ta.selectionStart = ta.selectionEnd = start + converted.length
                }
              }}
              spellcheck={false}
              placeholder="Start writing…"
            >
              {text()}
            </textarea>
          </Resizable.Panel>
          <Resizable.Handle class="md-handle" aria-label="Resize panes" />
          <Resizable.Panel
            initialSize={0.5}
            minSize={0.2}
            class="md-pane"
            ref={rightPaneRef}
            onScroll={handleRightScroll}
          >
            <div class="md-label">
              <span class="num">02</span>read
            </div>
            <TiptapEditor
              content={sanitize(marked.parse(text()) as string)}
              onUpdate={handleRightSplitUpdate}
              onEditorReady={(c) => {
                splitRightControls = c
              }}
              placeholder="Start writing…"
              class="md-split-tiptap"
            />
          </Resizable.Panel>
        </Resizable>

        <div class="md-unified">
          <div class="md-label">
            <span class="num">01</span>edit
          </div>
          <TiptapEditor
            content={sanitize(marked.parse(text()) as string)}
            onUpdate={handleUnifiedUpdate}
            onEditorReady={(c) => {
              unifiedControls = c
            }}
            placeholder="Start writing…"
            class="md-unified-tiptap"
          />
        </div>

        <footer class="md-footer">
          <span>
            {words()} words · {chars()} chars
          </span>
          <span class="right">
            <span>
              made by{" "}
              <a
                class="key"
                href="https://github.com/blankeos"
                target="_blank"
                rel="noopener noreferrer"
              >
                blankeos
              </a>
            </span>
            <span>mit</span>
          </span>
        </footer>
      </div>
    </>
  )
}
