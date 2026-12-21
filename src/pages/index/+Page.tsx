import Resizable from "corvu/resizable"
import { createEffect, createMemo, createSignal, onCleanup, onMount, Show } from "solid-js"
import { useMetadata } from "vike-metadata-solid"
import { IconGithub } from "@/assets/icons"
import { useTheme } from "@/contexts/theme.context"
import { countWords, DEFAULT_MD, readingTime, renderMarkdown } from "@/lib/markdown"
import { Tippy } from "@/lib/solid-tippy/tippy"
import { type TiptapControls, TiptapEditor } from "@/lib/solid-tiptap/tiptap"
import { isUrlLike, normalizeMarkdownUrl } from "@/lib/url"
import getTitle from "@/utils/get-title"

type EditorMode = "split" | "unified"
type MobilePane = "write" | "read"
type SaveState = "saved" | "saving"

const MODE_KEY = "mdedit-mode"
const DRAFT_KEY = "mdedit-doc"
const MAX_IMPORT_BYTES = 1_500_000

function writeMode(mode: EditorMode) {
  try {
    localStorage.setItem(MODE_KEY, mode)
  } catch {
    /* ignore */
  }
}

function readDraft(): string | null {
  try {
    return localStorage.getItem(DRAFT_KEY)
  } catch {
    return null
  }
}

function writeDraft(value: string) {
  try {
    localStorage.setItem(DRAFT_KEY, value)
  } catch {
    /* ignore */
  }
}

function filenameFor(markdown: string): string {
  const heading = markdown.match(/^\s{0,3}#\s+(.+?)\s*#*\s*$/m)?.[1]
  const base = (heading ?? "untitled")
    .toLowerCase()
    .replace(/[`*_~[\]()#>!]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
  return `${base || "untitled"}.md`
}

export default function Page() {
  useMetadata({ title: getTitle("mdedit") })

  const { theme, toggleTheme, syncTheme } = useTheme()

  const [text, setText] = createSignal(DEFAULT_MD)
  const [mode, setMode] = createSignal<EditorMode>("unified")
  const [mobilePane, setMobilePane] = createSignal<MobilePane>("write")
  const [hydrated, setHydrated] = createSignal(false)
  const [saveState, setSaveState] = createSignal<SaveState>("saved")
  const [notice, setNotice] = createSignal("")
  const [dragging, setDragging] = createSignal(false)

  const [linkInput, setLinkInput] = createSignal("")
  const [linkBusy, setLinkBusy] = createSignal(false)
  const [linkError, setLinkError] = createSignal("")
  const [sourceUrl, setSourceUrl] = createSignal<string | null>(null)

  let textareaRef: HTMLTextAreaElement | undefined
  let rightPaneRef: HTMLDivElement | undefined
  let linkDialogRef: HTMLDialogElement | undefined
  let fileInputRef: HTMLInputElement | undefined
  let unifiedControls: TiptapControls | undefined
  let unifiedDirty = false
  let noticeTimer: ReturnType<typeof setTimeout> | undefined
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  let isSyncingScroll = false

  const previewHtml = createMemo(() => renderMarkdown(text()))
  const words = createMemo(() => countWords(previewHtml()))
  const chars = createMemo(() => {
    const plain = previewHtml()
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/g, " ")
    return plain.length
  })

  function notify(message: string, ms = 2400) {
    setNotice(message)
    if (noticeTimer) clearTimeout(noticeTimer)
    noticeTimer = setTimeout(() => setNotice(""), ms)
  }

  function syncTextarea(value: string) {
    if (textareaRef && textareaRef.value !== value) {
      textareaRef.value = value
    }
  }

  /** Replace the document from code (import, new, mode switch, toolbar). */
  function setDocument(value: string, opts: { syncUnified?: boolean } = {}) {
    setText(value)
    syncTextarea(value)
    if ((opts.syncUnified ?? true) && mode() === "unified" && unifiedControls) {
      unifiedControls.setMarkdown(value)
      unifiedDirty = false
    }
  }

  function applyMode(m: EditorMode) {
    setMode(m)
    writeMode(m)
    if (typeof document !== "undefined") {
      document.documentElement.dataset.editorMode = m
    }
  }

  function switchMode(next: EditorMode) {
    if (next === mode()) return
    if (mode() === "unified") {
      // Only serialize back to markdown when the rich editor actually changed;
      // viewing and switching back keeps the original markdown formatting intact.
      if (unifiedDirty) {
        const md = unifiedControls?.getMarkdown() ?? text()
        setText(md)
        syncTextarea(md)
      }
      unifiedDirty = false
      applyMode("split")
    } else {
      unifiedControls?.setMarkdown(text())
      unifiedDirty = false
      applyMode("unified")
      requestAnimationFrame(() => unifiedControls?.focus())
    }
  }

  function handleTextareaInput(value: string) {
    setText(value)
    if (sourceUrl()) setSourceUrl(null)
  }

  async function loadFromLink(raw: string, opts: { keepDialog?: boolean } = {}): Promise<boolean> {
    const normalized = normalizeMarkdownUrl(raw)
    if (!normalized) {
      setLinkError("That doesn't look like a valid http(s) link.")
      return false
    }
    setLinkBusy(true)
    setLinkError("")
    try {
      const res = await fetch(`/api/fetch?url=${encodeURIComponent(normalized)}`)
      const data = (await res.json().catch(() => null)) as
        | { content: string; url: string }
        | { error?: { message?: string } }
        | null
      if (!res.ok) {
        const message =
          data && "error" in data && data.error?.message
            ? data.error.message
            : `Couldn't open that link (${res.status}).`
        setLinkError(message)
        return false
      }
      if (!data || !("content" in data) || typeof data.content !== "string") {
        setLinkError("That link didn't return any text.")
        return false
      }
      setDocument(data.content)
      setSourceUrl(data.url)
      setLinkInput("")
      if (!opts.keepDialog && linkDialogRef?.open) linkDialogRef.close()
      notify("Opened from link")
      return true
    } catch {
      setLinkError("Couldn't reach the server to open that link.")
      return false
    } finally {
      setLinkBusy(false)
    }
  }

  function openLinkDialog() {
    setLinkError("")
    linkDialogRef?.showModal()
    queueMicrotask(() => {
      const input = linkDialogRef?.querySelector<HTMLInputElement>("input")
      input?.focus()
      input?.select()
    })
  }

  function closeLinkDialog() {
    linkDialogRef?.close()
  }

  function handleDialogClose() {
    setLinkBusy(false)
    setLinkError("")
  }

  async function openFile(file: File) {
    if (file.size > MAX_IMPORT_BYTES) {
      notify("That file is too large to open here (max 1.5 MB).", 3500)
      return
    }
    const name = file.name.toLowerCase()
    if (name && !/\.(md|markdown|mdown|mkd|txt)$/.test(name)) {
      notify("Open a markdown or text file (.md, .markdown, .txt).", 3200)
      return
    }
    try {
      const content = (await file.text()).replace(/^\uFEFF/, "")
      setDocument(content)
      setSourceUrl(null)
      if (textareaRef && mode() === "split") textareaRef.focus()
      notify(`Opened ${file.name || "file"}`)
    } catch {
      notify("Couldn't read that file.", 3000)
    }
  }

  async function copyText(value: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(value)
      return true
    } catch {
      return false
    }
  }

  async function copyMarkdown() {
    const ok = await copyText(text())
    notify(ok ? "Markdown copied" : "Couldn't copy to clipboard", 2200)
  }

  async function shareLink() {
    const origin =
      typeof window === "undefined" ? "" : window.location.origin + window.location.pathname
    const url = `${origin}?content=${encodeURIComponent(text())}`
    if (url.length > 16_000) {
      const ok = await copyText(text())
      notify(
        ok
          ? "Too long for a link — copied the markdown instead"
          : "Document is too long for a share link",
        3400
      )
      return
    }
    const ok = await copyText(url)
    notify(ok ? "Share link copied" : "Couldn't copy the link", 2200)
  }

  function downloadMarkdown() {
    const blob = new Blob([text()], { type: "text/markdown;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = filenameFor(text())
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    notify("Downloaded markdown")
  }

  function newDocument() {
    if (
      text().trim() &&
      !window.confirm("Start a new document? Your current draft will be replaced.")
    ) {
      return
    }
    setDocument("")
    setSourceUrl(null)
    notify("New document")
    if (mode() === "unified") unifiedControls?.focus()
    else textareaRef?.focus()
  }

  // ---- Split-view markdown toolbar ---------------------------------------------------------

  function replaceSelection(
    transform: (
      before: string,
      selected: string,
      after: string
    ) => { value: string; next: string; selStart: number; selEnd: number }
  ) {
    const ta = textareaRef
    if (!ta) return
    const start = ta.selectionStart
    const end = ta.selectionEnd
    const before = ta.value.slice(0, start)
    const selected = ta.value.slice(start, end)
    const after = ta.value.slice(end)
    const result = transform(before, selected, after)
    ta.value = result.value
    setText(result.value)
    if (sourceUrl()) setSourceUrl(null)
    ta.focus()
    ta.setSelectionRange(result.selStart, result.selEnd)
  }

  function wrap(from: string, to: string, placeholder: string) {
    replaceSelection((before, selected, after) => {
      const body = selected || placeholder
      const value = `${before}${from}${body}${to}${after}`
      const selStart = before.length + from.length
      const selEnd = selStart + body.length
      return { value, next: body, selStart, selEnd }
    })
  }

  function insertLink() {
    replaceSelection((before, selected, after) => {
      const label = selected || "link text"
      const value = `${before}[${label}](url)${after}`
      const urlStart = before.length + label.length + 3
      return { value, next: "", selStart: urlStart, selEnd: urlStart + 3 }
    })
  }

  function toggleLinePrefix(prefix: string, fallbackPrefix = prefix) {
    replaceSelection((before, selected, after) => {
      const lineStart = before.lastIndexOf("\n") + 1
      const block = selected || ""
      const lines = (block || "text").split("\n")
      const allPrefixed = lines.every(
        (line) => line.trimStart().startsWith(prefix) || line.trim() === ""
      )
      const nextLines = lines.map((line) => {
        if (line.trim() === "" && !block) return line
        const lead = line.match(/^\s*/)?.[0] ?? ""
        let rest = line.slice(lead.length)
        if (allPrefixed) {
          if (rest.startsWith(prefix)) return lead + rest.slice(prefix.length)
          return line
        }
        if (fallbackPrefix === "## " && /^#{1,6}\s/.test(rest)) {
          rest = rest.replace(/^#{1,6}\s/, "")
        }
        if (rest.startsWith(fallbackPrefix)) return line
        return lead + prefix + rest
      })
      const replacement = nextLines.join("\n")
      const value = `${before.slice(0, lineStart)}${replacement}${after}`
      const selStart = lineStart + replacement.length
      return { value, next: "", selStart, selEnd: selStart }
    })
  }

  function handleTextareaKeyDown(e: KeyboardEvent) {
    const mod = e.metaKey || e.ctrlKey
    if (!mod || e.altKey) return
    const key = e.key.toLowerCase()
    if (key === "b") {
      e.preventDefault()
      wrap("**", "**", "bold text")
    } else if (key === "i") {
      e.preventDefault()
      wrap("*", "*", "italic text")
    } else if (key === "k") {
      e.preventDefault()
      insertLink()
    } else if (key === "e") {
      e.preventDefault()
      wrap("`", "`", "code")
    }
  }

  // ---- Scroll sync --------------------------------------------------------------------

  function handleLeftScroll() {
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

  function handleRightScroll() {
    if (isSyncingScroll || !textareaRef || !rightPaneRef) return
    const el = rightPaneRef
    const ratio = el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight)
    isSyncingScroll = true
    textareaRef.scrollTop = ratio * Math.max(0, textareaRef.scrollHeight - textareaRef.clientHeight)
    requestAnimationFrame(() => {
      isSyncingScroll = false
    })
  }

  // ---- Mount, URL params, drafts, shortcuts ------------------------------------------

  onMount(() => {
    // Move the signal from its hydration-safe default to the class set before paint.
    syncTheme()

    const dom = document.documentElement.dataset.editorMode
    if (dom === "split" || dom === "unified") {
      setMode(dom)
    } else {
      applyMode(mode())
    }

    const params = new URLSearchParams(window.location.search)
    const content = params.get("content")
    const urlParam = params.get("url")

    const init = async () => {
      if (urlParam?.trim()) {
        const ok = await loadFromLink(urlParam, { keepDialog: true })
        if (!ok) notify(linkError() || "Couldn't open that link", 4200)
      } else if (content !== null) {
        if (isUrlLike(content.trim()) && !/\s/.test(content.trim())) {
          const ok = await loadFromLink(content.trim(), { keepDialog: true })
          if (!ok) notify(linkError() || "Couldn't open that link", 4200)
        } else {
          setDocument(content)
        }
      } else {
        const draft = readDraft()
        if (draft !== null) setDocument(draft)
      }
      setHydrated(true)
    }
    void init()

    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (mod && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault()
        downloadMarkdown()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    onCleanup(() => window.removeEventListener("keydown", onKeyDown))
  })

  createEffect(() => {
    const value = text()
    if (!hydrated()) return
    setSaveState("saving")
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      writeDraft(value)
      setSaveState("saved")
    }, 350)
  })

  onCleanup(() => {
    if (noticeTimer) clearTimeout(noticeTimer)
    if (saveTimer) clearTimeout(saveTimer)
  })

  // ---- Drag and drop ------------------------------------------------------------------

  function handleDragOver(e: DragEvent) {
    if (!e.dataTransfer?.types.includes("Files")) return
    e.preventDefault()
    setDragging(true)
  }

  function handleDragLeave(e: DragEvent) {
    if (e.currentTarget instanceof Node && e.relatedTarget instanceof Node) {
      if (e.currentTarget.contains(e.relatedTarget)) return
    }
    setDragging(false)
  }

  function handleDrop(e: DragEvent) {
    if (!e.dataTransfer?.files?.length) return
    e.preventDefault()
    setDragging(false)
    const file = e.dataTransfer.files[0]
    if (file) void openFile(file)
  }

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,500;0,6..72,600;0,6..72,700;1,6..72,400&family=JetBrains+Mono:wght@400;500&display=swap');

        :root, html.light {
          --paper: #f6f2e9;
          --paper-2: #eee8da;
          --paper-3: #e6dfce;
          --ink: #1c1917;
          --ink-soft: #44403c;
          --muted: #6f6659;
          --rule: #ddd5c5;
          --rule-strong: #c9bfac;
          --accent: #b4451f;
          --accent-soft: #f2e2d3;
          --selection: #f0d8a8;
          --shadow: 0 10px 40px rgba(40, 30, 15, 0.08);
        }

        html.dark {
          --paper: #16140f;
          --paper-2: #201d16;
          --paper-3: #29251c;
          --ink: #ece6d6;
          --ink-soft: #c8c1ad;
          --muted: #a39a86;
          --rule: #2e2a20;
          --rule-strong: #443e31;
          --accent: #e87a4a;
          --accent-soft: #33241a;
          --selection: #4a3a1f;
          --shadow: 0 10px 40px rgba(0, 0, 0, 0.35);
        }

        * { box-sizing: border-box; }
        html, body { margin: 0; background: var(--paper); color: var(--ink); }
        html, body { transition: background-color 200ms ease, color 200ms ease; }
        html { -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; }
        ::selection { background: var(--selection); color: var(--ink); }
        button, input { font: inherit; }
        :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

        .md-shell {
          display: flex;
          flex-direction: column;
          height: 100dvh;
          font-family: 'Newsreader', Georgia, serif;
          position: relative;
          overflow: hidden;
        }

        .md-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 1rem;
          padding: 0.95rem clamp(1rem, 3vw, 2rem) 0.85rem;
          border-bottom: 1px solid var(--rule);
        }

        .md-brand {
          font-family: 'Instrument Serif', Georgia, serif;
          font-size: 1.7rem;
          font-style: italic;
          letter-spacing: 0.005em;
          line-height: 1;
          color: var(--ink);
          white-space: nowrap;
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

        .md-header-right { display: flex; align-items: center; gap: 0.55rem; flex-wrap: wrap; justify-content: flex-end; }

        .md-iconbtn {
          appearance: none;
          background: transparent;
          border: 1px solid var(--rule);
          color: var(--ink-soft);
          width: 30px;
          height: 30px;
          border-radius: 5px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          font-family: 'JetBrains Mono', monospace;
          font-size: 0.72rem;
          line-height: 1;
          transition: color 140ms ease, border-color 140ms ease, background 140ms ease;
          padding: 0;
          text-decoration: none;
        }
        .md-iconbtn:hover { color: var(--accent); border-color: var(--accent); }
        .md-iconbtn svg { width: 14px; height: 14px; }

        .md-modes {
          display: inline-flex;
          border: 1px solid var(--rule);
          border-radius: 6px;
          padding: 2px;
          gap: 2px;
          background: var(--paper-2);
          margin: 0;
          min-inline-size: 0;
        }
        .md-visually-hidden {
          position: absolute;
          width: 1px;
          height: 1px;
          padding: 0;
          margin: -1px;
          overflow: hidden;
          clip: rect(0, 0, 0, 0);
          white-space: nowrap;
          border: 0;
        }
        .md-modes button {
          appearance: none;
          border: 0;
          background: transparent;
          color: var(--muted);
          font-family: 'JetBrains Mono', monospace;
          font-size: 0.64rem;
          letter-spacing: 0.12em;
          text-transform: uppercase;
          padding: 0.35rem 0.6rem;
          border-radius: 4px;
          cursor: pointer;
          transition: color 140ms ease, background 140ms ease;
        }
        .md-modes button:hover { color: var(--ink); }
        .md-modes button[aria-pressed="true"] {
          background: var(--paper);
          color: var(--accent);
          box-shadow: 0 1px 2px rgba(0,0,0,0.08);
        }

        .md-actions {
          display: flex;
          align-items: center;
          gap: 0.35rem;
          padding: 0.5rem clamp(1rem, 3vw, 2rem);
          border-bottom: 1px solid var(--rule);
          background: var(--paper-2);
          overflow-x: auto;
          scrollbar-width: none;
        }
        .md-actions::-webkit-scrollbar { display: none; }
        .md-actbtn {
          appearance: none;
          background: transparent;
          border: 1px solid transparent;
          color: var(--ink-soft);
          font-family: 'JetBrains Mono', monospace;
          font-size: 0.66rem;
          letter-spacing: 0.04em;
          padding: 0.35rem 0.55rem;
          border-radius: 5px;
          cursor: pointer;
          white-space: nowrap;
          transition: background 140ms ease, color 140ms ease, border-color 140ms ease;
        }
        .md-actbtn:hover { background: var(--paper); border-color: var(--rule); color: var(--ink); }
        .md-actbtn:disabled { opacity: 0.5; cursor: default; }
        .md-actions .spacer { flex: 1 1 1rem; min-width: 0.25rem; }
        .md-source {
          font-family: 'JetBrains Mono', monospace;
          font-size: 0.62rem;
          color: var(--muted);
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          max-width: 18rem;
        }

        .md-mobile-tabs {
          display: none;
          gap: 2px;
          padding: 0.45rem 1rem;
          border: 0;
          border-bottom: 1px solid var(--rule);
          margin: 0;
          min-inline-size: 0;
        }
        .md-mobile-tabs button {
          flex: 1;
          appearance: none;
          background: transparent;
          border: 1px solid var(--rule);
          color: var(--muted);
          font-family: 'JetBrains Mono', monospace;
          font-size: 0.65rem;
          letter-spacing: 0.12em;
          text-transform: uppercase;
          padding: 0.42rem;
          border-radius: 5px;
          cursor: pointer;
        }
        .md-mobile-tabs button[aria-pressed="true"] {
          border-color: var(--accent);
          color: var(--accent);
          background: var(--accent-soft);
        }

        .md-workspace { flex: 1 1 0; min-height: 0; position: relative; display: flex; overflow: hidden; }

        .md-grid { display: flex; min-height: 0; width: 100%; flex: 1; min-width: 0; }
        [data-editor-mode="unified"] .md-grid { display: none !important; }

        .md-unified {
          display: none;
          min-height: 0;
          flex: 1;
          overflow: auto;
          position: relative;
        }
        [data-editor-mode="unified"] .md-unified { display: block; }
        [data-editor-mode="unified"] .md-mobile-tabs { display: none !important; }

        .md-pane {
          min-height: 0;
          height: 100%;
          overflow: auto;
          position: relative;
          min-width: 0;
          scrollbar-width: thin;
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
          transition: background 140ms ease;
        }
        .md-handle::before {
          content: "";
          position: absolute;
          top: 0;
          bottom: 0;
          left: -5px;
          right: -5px;
        }
        .md-handle:hover, .md-handle[data-dragging], .md-handle:focus-visible { background: var(--accent); }

        .md-pane-head {
          position: sticky;
          top: 0;
          z-index: 2;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 0.75rem;
          padding: 0.65rem clamp(1rem, 3.5vw, 2.25rem);
          background: color-mix(in srgb, var(--paper) 92%, transparent);
          backdrop-filter: blur(6px);
          border-bottom: 1px solid color-mix(in srgb, var(--rule) 60%, transparent);
          min-height: 44px;
        }
        .md-label {
          font-family: 'JetBrains Mono', monospace;
          font-size: 0.6rem;
          letter-spacing: 0.2em;
          text-transform: uppercase;
          color: var(--muted);
          display: inline-flex;
          align-items: center;
          gap: 0.5rem;
          white-space: nowrap;
        }
        .md-label .num { color: var(--accent); font-weight: 500; }

        .md-format { display: flex; gap: 2px; align-items: center; flex-wrap: wrap; justify-content: flex-end; }
        .md-fmtbtn {
          appearance: none;
          background: transparent;
          border: 1px solid transparent;
          color: var(--muted);
          min-width: 26px;
          height: 25px;
          padding: 0 0.35rem;
          border-radius: 4px;
          cursor: pointer;
          font-family: 'JetBrains Mono', monospace;
          font-size: 0.68rem;
          line-height: 1;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          transition: color 120ms ease, background 120ms ease, border-color 120ms ease;
        }
        .md-fmtbtn:hover { color: var(--ink); background: var(--paper-2); border-color: var(--rule); }

        .md-textarea {
          display: block;
          width: 100%;
          min-height: 100%;
          border: 0;
          outline: 0;
          resize: none;
          background: transparent;
          color: var(--ink);
          padding: 1.1rem clamp(1rem, 3.5vw, 2.25rem) 4rem;
          font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
          font-size: 13.5px;
          line-height: 1.75;
          caret-color: var(--accent);
          tab-size: 2;
        }
        .md-textarea::placeholder { color: var(--muted); }

        .md-preview {
          padding: 1.1rem clamp(1rem, 3.5vw, 2.25rem) 4rem;
          font-family: 'Newsreader', Georgia, serif;
          font-size: 17px;
          line-height: 1.65;
          color: var(--ink);
          max-width: 46em;
          margin: 0 auto;
          overflow-wrap: anywhere;
        }

        .md-preview h1, .md-preview h2, .md-preview h3,
        .md-preview h4, .md-preview h5, .md-preview h6,
        .md-tiptap-editor h1, .md-tiptap-editor h2, .md-tiptap-editor h3,
        .md-tiptap-editor h4, .md-tiptap-editor h5, .md-tiptap-editor h6 {
          font-family: 'Instrument Serif', Georgia, serif;
          font-weight: 400;
          letter-spacing: 0.002em;
          line-height: 1.15;
          margin: 1.6em 0 0.5em;
          color: var(--ink);
        }
        .md-preview h1, .md-tiptap-editor h1 { font-size: 2.35rem; margin-top: 0.35em; }
        .md-preview h2, .md-tiptap-editor h2 {
          font-size: 1.65rem;
          padding-bottom: 0.25em;
          border-bottom: 1px solid var(--rule);
        }
        .md-preview h3, .md-tiptap-editor h3 { font-size: 1.32rem; font-style: italic; }

        .md-preview p, .md-tiptap-editor p { margin: 0 0 1em; }
        .md-preview a, .md-tiptap-editor a {
          color: var(--accent);
          text-decoration: none;
          border-bottom: 1px solid color-mix(in srgb, var(--accent) 55%, transparent);
          padding-bottom: 1px;
        }
        .md-preview a:hover, .md-tiptap-editor a:hover { border-bottom-color: var(--accent); }
        .md-preview strong, .md-tiptap-editor strong { font-weight: 600; }
        .md-preview em, .md-tiptap-editor em { font-style: italic; }
        .md-preview del, .md-preview s { color: var(--muted); }

        .md-preview ul, .md-preview ol,
        .md-tiptap-editor ul, .md-tiptap-editor ol {
          padding-left: 1.3em;
          margin: 0 0 1.05em;
        }
        .md-preview li, .md-tiptap-editor li { margin: 0.25em 0; }
        .md-preview ul li::marker, .md-tiptap-editor ul li::marker { color: var(--accent); }

        .md-preview li:has(> input[type="checkbox"]),
        .md-preview li.task-list-item,
        .md-tiptap-editor ul[data-type="taskList"] li {
          list-style: none;
          margin-left: -1.2em;
        }
        .md-preview input[type="checkbox"],
        .md-tiptap-editor input[type="checkbox"] {
          accent-color: var(--accent);
          margin-right: 0.5em;
          vertical-align: -1px;
        }
        .md-preview ul:has(> li > input[type="checkbox"]) { padding-left: 0.4em; }
        .md-tiptap-editor ul[data-type="taskList"] { padding-left: 0.2em; }
        .md-tiptap-editor ul[data-type="taskList"] li > label { margin-right: 0.5em; }
        .md-tiptap-editor ul[data-type="taskList"] li > label input { pointer-events: none; }
        .md-tiptap-editor ul[data-type="taskList"] li > div { display: inline; }
        .md-tiptap-editor ul[data-type="taskList"] li[data-checked="true"] > div { color: var(--muted); text-decoration: line-through; }

        .md-preview blockquote, .md-tiptap-editor blockquote {
          margin: 1.3em 0;
          padding: 0.1em 0 0.1em 1.2em;
          border-left: 2px solid var(--accent);
          font-style: italic;
          color: var(--ink-soft);
        }

        .md-preview hr, .md-tiptap-editor hr {
          border: 0;
          border-top: 1px solid var(--rule);
          margin: 2em 0;
        }

        .md-preview code, .md-tiptap-editor code {
          font-family: 'JetBrains Mono', ui-monospace, monospace;
          font-size: 0.82em;
          background: var(--paper-2);
          padding: 0.12em 0.38em;
          border-radius: 3px;
        }
        .md-preview pre, .md-tiptap-editor pre {
          background: var(--paper-2);
          border: 1px solid var(--rule);
          border-radius: 6px;
          padding: 0.95em 1.05em;
          overflow-x: auto;
          margin: 1.25em 0;
          line-height: 1.6;
        }
        .md-preview pre code, .md-tiptap-editor pre code {
          background: transparent;
          padding: 0;
          font-size: 12.5px;
        }

        .md-preview table, .md-tiptap-editor table {
          width: 100%;
          border-collapse: collapse;
          margin: 1.3em 0;
          font-size: 0.95em;
        }
        .md-preview table { display: block; overflow-x: auto; max-width: 100%; }
        .md-preview th, .md-preview td,
        .md-tiptap-editor th, .md-tiptap-editor td {
          padding: 0.55em 0.85em;
          border-bottom: 1px solid var(--rule);
          text-align: left;
          min-width: 4.5em;
        }
        .md-preview th, .md-tiptap-editor th {
          font-family: 'JetBrains Mono', monospace;
          font-size: 0.68rem;
          font-weight: 500;
          letter-spacing: 0.1em;
          text-transform: uppercase;
          color: var(--muted);
          border-bottom: 1px solid var(--ink-soft);
        }
        .md-tiptap-editor .tableWrapper { overflow-x: auto; margin: 1.3em 0; }
        .md-tiptap-editor table { margin: 0; }
        .md-tiptap-editor .selectedCell { background: var(--accent-soft); }

        .md-preview img, .md-tiptap-editor img { max-width: 100%; border-radius: 4px; height: auto; }

        .md-preview .markdown-alert, .md-tiptap-editor .markdown-alert {
          margin: 1.3em 0;
          padding: 0.8em 1.05em 0.9em;
          border-left: 2px solid var(--alert-color, var(--accent));
          background: var(--alert-bg, var(--paper-2));
          border-radius: 0 6px 6px 0;
          font-style: normal;
          color: var(--ink);
        }
        .md-preview .markdown-alert p, .md-tiptap-editor .markdown-alert p {
          margin: 0.25em 0;
          font-style: normal;
        }
        .md-preview .markdown-alert p:last-child { margin-bottom: 0; }
        .md-preview .markdown-alert-title, .md-tiptap-editor .markdown-alert-title {
          display: flex;
          align-items: center;
          gap: 0.5em;
          font-family: 'JetBrains Mono', monospace;
          font-size: 0.66rem;
          font-weight: 500;
          letter-spacing: 0.16em;
          text-transform: uppercase;
          color: var(--alert-color, var(--accent));
          margin-bottom: 0.4em !important;
          user-select: none;
        }
        .md-preview .markdown-alert-title svg { display: none; }
        .md-preview .markdown-alert-note, .md-tiptap-editor .markdown-alert-note { --alert-color: #2563a8; --alert-bg: #eaf1f8; }
        .md-preview .markdown-alert-tip, .md-tiptap-editor .markdown-alert-tip { --alert-color: #2f7f48; --alert-bg: #ebf3ec; }
        .md-preview .markdown-alert-important, .md-tiptap-editor .markdown-alert-important { --alert-color: #7139a8; --alert-bg: #f1ebf6; }
        .md-preview .markdown-alert-warning, .md-tiptap-editor .markdown-alert-warning { --alert-color: #9a6714; --alert-bg: #f6efe1; }
        .md-preview .markdown-alert-caution, .md-tiptap-editor .markdown-alert-caution { --alert-color: #b4451f; --alert-bg: #f5e8e1; }

        html.dark .md-preview .markdown-alert-note, html.dark .md-tiptap-editor .markdown-alert-note { --alert-color: #6aa8e0; --alert-bg: #16222e; }
        html.dark .md-preview .markdown-alert-tip, html.dark .md-tiptap-editor .markdown-alert-tip { --alert-color: #6cc486; --alert-bg: #142318; }
        html.dark .md-preview .markdown-alert-important, html.dark .md-tiptap-editor .markdown-alert-important { --alert-color: #b78bd9; --alert-bg: #211827; }
        html.dark .md-preview .markdown-alert-warning, html.dark .md-tiptap-editor .markdown-alert-warning { --alert-color: #d9a256; --alert-bg: #261d10; }
        html.dark .md-preview .markdown-alert-caution, html.dark .md-tiptap-editor .markdown-alert-caution { --alert-color: #e87a4a; --alert-bg: #271510; }

        .md-tiptap-editor {
          font-family: 'Newsreader', Georgia, serif;
          font-size: 17px;
          line-height: 1.65;
          color: var(--ink);
          outline: none;
          min-height: 50vh;
          caret-color: var(--accent);
        }
        .md-unified-inner {
          max-width: 46em;
          margin: 0 auto;
          padding-bottom: 4rem;
        }
        .md-unified-inner .md-pane-head {
          background: color-mix(in srgb, var(--paper) 94%, transparent);
          backdrop-filter: blur(6px);
          border-bottom-color: var(--rule);
          padding-left: 1rem;
          padding-right: 1rem;
        }
        .md-rich-hint {
          font-family: 'JetBrains Mono', monospace;
          font-size: 0.6rem;
          color: var(--muted);
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .md-unified-tiptap { padding: 1.1rem clamp(1rem, 4vw, 2rem) 0; }
        .md-tiptap-editor p.is-editor-empty:first-child::before {
          content: attr(data-placeholder);
          color: var(--muted);
          pointer-events: none;
          float: left;
          height: 0;
          font-style: italic;
        }

        .md-footer {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 1rem;
          padding: 0.55rem clamp(1rem, 3vw, 2rem);
          border-top: 1px solid var(--rule);
          font-family: 'JetBrains Mono', monospace;
          font-size: 0.62rem;
          letter-spacing: 0.1em;
          text-transform: uppercase;
          color: var(--muted);
          min-height: 36px;
        }
        .md-footer .left, .md-footer .right { display: flex; align-items: center; gap: 0.9rem; white-space: nowrap; overflow: hidden; }
        .md-footer .right { gap: 1rem; }
        .md-footer .key {
          padding: 0.05rem 0.4rem;
          border: 1px solid var(--rule);
          border-radius: 3px;
          color: var(--ink-soft);
          text-decoration: none;
        }
        .md-footer a.key:hover { color: var(--accent); border-color: var(--accent); }
        .md-saved-dot {
          display: inline-block;
          width: 5px;
          height: 5px;
          border-radius: 999px;
          background: var(--accent);
          opacity: 0.85;
          margin-right: 0.35rem;
          vertical-align: 1px;
        }
        .md-saved-dot.saving { opacity: 0.35; }

        /* Dialogs, toast, drop overlay */
        .md-dialog {
          border: 1px solid var(--rule);
          border-radius: 10px;
          background: var(--paper);
          color: var(--ink);
          padding: 0;
          width: min(30rem, calc(100vw - 2rem));
          box-shadow: var(--shadow);
          font-family: 'Newsreader', Georgia, serif;
        }
        .md-dialog::backdrop { background: rgba(10, 8, 5, 0.45); backdrop-filter: blur(2px); }
        .md-dialog-inner { padding: 1.25rem 1.35rem 1.2rem; display: grid; gap: 0.75rem; }
        .md-dialog-head { display: flex; align-items: baseline; justify-content: space-between; gap: 1rem; }
        .md-dialog h2 {
          margin: 0;
          font-family: 'Instrument Serif', Georgia, serif;
          font-weight: 400;
          font-size: 1.5rem;
          line-height: 1.1;
        }
        .md-dialog p { margin: 0; color: var(--muted); font-size: 0.95rem; line-height: 1.4; }
        .md-dialog input[type="url"] {
          width: 100%;
          border: 1px solid var(--rule-strong);
          background: var(--paper);
          color: var(--ink);
          border-radius: 6px;
          padding: 0.6rem 0.7rem;
          font-family: 'JetBrains Mono', monospace;
          font-size: 0.78rem;
        }
        .md-dialog input[type="url"]::placeholder { color: var(--muted); }
        .md-dialog-actions { display: flex; justify-content: flex-end; gap: 0.5rem; margin-top: 0.15rem; }
        .md-dialog-error { color: #b4451f; font-size: 0.92rem; margin: 0; }
        html.dark .md-dialog-error { color: #f0936b; }
        .md-btn {
          appearance: none;
          border: 1px solid var(--rule-strong);
          background: transparent;
          color: var(--ink-soft);
          font-family: 'JetBrains Mono', monospace;
          font-size: 0.68rem;
          letter-spacing: 0.04em;
          padding: 0.48rem 0.8rem;
          border-radius: 6px;
          cursor: pointer;
          transition: color 140ms ease, border-color 140ms ease, background 140ms ease;
        }
        .md-btn:hover { color: var(--ink); border-color: var(--ink-soft); }
        .md-btn.primary { background: var(--accent); border-color: var(--accent); color: #fff8f0; }
        .md-btn.primary:hover { filter: brightness(1.06); color: #fff8f0; }
        .md-btn:disabled { opacity: 0.55; cursor: default; }

        .md-toast {
          position: fixed;
          left: 50%;
          bottom: 3.2rem;
          transform: translate(-50%, 8px);
          background: var(--ink);
          color: var(--paper);
          font-family: 'JetBrains Mono', monospace;
          font-size: 0.7rem;
          letter-spacing: 0.03em;
          padding: 0.55rem 0.85rem;
          border-radius: 6px;
          box-shadow: var(--shadow);
          opacity: 0;
          pointer-events: none;
          transition: opacity 160ms ease, transform 160ms ease;
          z-index: 20;
          max-width: calc(100vw - 2rem);
          text-align: center;
        }
        .md-toast.show { opacity: 1; transform: translate(-50%, 0); }

        .md-drop {
          position: absolute;
          inset: 0.75rem;
          border: 1.5px dashed var(--accent);
          border-radius: 10px;
          background: color-mix(in srgb, var(--paper) 88%, transparent);
          backdrop-filter: blur(3px);
          display: none;
          align-items: center;
          justify-content: center;
          z-index: 15;
          font-family: 'JetBrains Mono', monospace;
          font-size: 0.8rem;
          letter-spacing: 0.06em;
          color: var(--accent);
          pointer-events: none;
        }
        .md-drop.show { display: flex; }

        @media (max-width: 760px) {
          .md-header { padding: 0.8rem 1rem 0.75rem; }
          .md-brand { font-size: 1.55rem; }
          .md-modes button { padding: 0.35rem 0.5rem; }
          .md-actions { padding: 0.5rem 1rem; flex-wrap: wrap; overflow-x: visible; row-gap: 0.15rem; }
          .md-actions .spacer { display: none; }
          .md-source { max-width: 100%; }
          .md-mobile-tabs { display: flex; }
          .md-pane-head { flex-wrap: wrap; row-gap: 0.35rem; }
          .md-format { width: 100%; justify-content: flex-start; }
          [data-editor-mode="split"] .md-grid { flex-direction: column; }
          [data-editor-mode="split"] .md-handle { display: none; }
          [data-editor-mode="split"][data-mobile-pane="write"] .md-pane-read { display: none !important; }
          [data-editor-mode="split"][data-mobile-pane="read"] .md-pane-write { display: none !important; }
          .md-pane, .md-textarea { height: 100%; }
          .md-textarea { font-size: 13px; }
          .md-preview { font-size: 16.5px; }
          .md-footer { padding: 0.55rem 1rem; gap: 0.6rem; }
          .md-footer .right .made-by { display: none; }
          .md-unified-inner .md-pane-head { padding-left: 1rem; padding-right: 1rem; }
          .md-unified-tiptap { padding: 1rem 1rem 0; }
          .md-rich-hint { display: none; }
        }

        @media (prefers-reduced-motion: reduce) {
          *, *::before, *::after { transition: none !important; animation: none !important; }
        }
      `}</style>

      {/* biome-ignore lint/a11y/noStaticElementInteractions: drag-and-drop target; all actions have buttons */}
      <div
        class="md-shell"
        data-editor-mode={mode()}
        data-mobile-pane={mobilePane()}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <header class="md-header">
          <div class="md-brand">
            mdedit
            <span class="dot" />
          </div>
          <div class="md-header-right">
            <fieldset class="md-modes">
              <legend class="md-visually-hidden">Editor layout</legend>
              <button
                type="button"
                aria-pressed={mode() === "split"}
                onClick={() => switchMode("split")}
              >
                Split
              </button>
              <button
                type="button"
                aria-pressed={mode() === "unified"}
                onClick={() => switchMode("unified")}
              >
                Unified
              </button>
            </fieldset>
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
                    aria-hidden="true"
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
                  aria-hidden="true"
                >
                  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                </svg>
              </Show>
            </button>
            <Tippy
              props={{ placement: "bottom-end", interactive: true, maxWidth: 300 }}
              content={
                <div>
                  <h4>How to use</h4>
                  <p>
                    Type on the left, read on the right — or switch to unified editing. Drafts save
                    in this browser automatically.
                  </p>
                  <p>
                    Pass <code>?content=</code> with markdown or a link, or use <code>?url=</code>{" "}
                    with a link to a markdown file.
                  </p>
                  <p>
                    <strong>⌘/Ctrl + B</strong> bold · <strong>I</strong> italic ·{" "}
                    <strong>K</strong> link · <strong>S</strong> download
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

        <div class="md-actions">
          <button type="button" class="md-actbtn" onClick={newDocument}>
            New
          </button>
          <button type="button" class="md-actbtn" onClick={() => fileInputRef?.click()}>
            Open file
          </button>
          <button type="button" class="md-actbtn" onClick={openLinkDialog}>
            Open link
          </button>
          <button type="button" class="md-actbtn" onClick={copyMarkdown}>
            Copy markdown
          </button>
          <button type="button" class="md-actbtn" onClick={shareLink}>
            Share link
          </button>
          <button type="button" class="md-actbtn" onClick={downloadMarkdown}>
            Download
          </button>
          <span class="spacer" />
          <Show when={sourceUrl()}>
            {(url) => (
              <a
                class="md-source"
                href={url()}
                target="_blank"
                rel="noopener noreferrer"
                title={`Opened from ${url()}`}
              >
                ↗{" "}
                {url()
                  .replace(/^https?:\/\/(www\.)?/, "")
                  .slice(0, 42)}
              </a>
            )}
          </Show>
          <input
            ref={fileInputRef}
            type="file"
            accept=".md,.markdown,.mdown,.mkd,.txt,text/markdown,text/plain"
            style={{ display: "none" }}
            onChange={(e) => {
              const file = e.currentTarget.files?.[0]
              if (file) void openFile(file)
              e.currentTarget.value = ""
            }}
          />
        </div>

        <fieldset class="md-mobile-tabs">
          <legend class="md-visually-hidden">Split view pane</legend>
          <button
            type="button"
            aria-pressed={mobilePane() === "write"}
            onClick={() => setMobilePane("write")}
          >
            Write
          </button>
          <button
            type="button"
            aria-pressed={mobilePane() === "read"}
            onClick={() => setMobilePane("read")}
          >
            Read
          </button>
        </fieldset>

        <div class="md-workspace">
          <Resizable class="md-grid">
            <Resizable.Panel initialSize={0.5} minSize={0.2} class="md-pane md-pane-write">
              <div class="md-pane-head">
                <span class="md-label">
                  <span class="num">01</span>write
                </span>
                <div class="md-format" role="toolbar" aria-label="Formatting">
                  <button
                    type="button"
                    class="md-fmtbtn"
                    title="Bold (⌘/Ctrl+B)"
                    aria-label="Bold"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => wrap("**", "**", "bold text")}
                  >
                    <strong>B</strong>
                  </button>
                  <button
                    type="button"
                    class="md-fmtbtn"
                    title="Italic (⌘/Ctrl+I)"
                    aria-label="Italic"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => wrap("*", "*", "italic text")}
                  >
                    <em>I</em>
                  </button>
                  <button
                    type="button"
                    class="md-fmtbtn"
                    title="Inline code (⌘/Ctrl+E)"
                    aria-label="Inline code"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => wrap("`", "`", "code")}
                  >
                    {"<>"}
                  </button>
                  <button
                    type="button"
                    class="md-fmtbtn"
                    title="Link (⌘/Ctrl+K)"
                    aria-label="Insert link"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={insertLink}
                  >
                    link
                  </button>
                  <button
                    type="button"
                    class="md-fmtbtn"
                    title="Heading"
                    aria-label="Heading"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => toggleLinePrefix("## ", "## ")}
                  >
                    H2
                  </button>
                  <button
                    type="button"
                    class="md-fmtbtn"
                    title="Quote"
                    aria-label="Quote"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => toggleLinePrefix("> ")}
                  >
                    ❝
                  </button>
                  <button
                    type="button"
                    class="md-fmtbtn"
                    title="Bullet list"
                    aria-label="Bullet list"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => toggleLinePrefix("- ")}
                  >
                    ≡
                  </button>
                </div>
              </div>
              <textarea
                ref={textareaRef}
                class="md-textarea"
                onInput={(e) => handleTextareaInput(e.currentTarget.value)}
                onKeyDown={handleTextareaKeyDown}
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
                aria-label="Markdown source"
                placeholder="Start writing…"
              >
                {DEFAULT_MD}
              </textarea>
            </Resizable.Panel>
            <Resizable.Handle class="md-handle" aria-label="Resize panes" />
            <Resizable.Panel
              initialSize={0.5}
              minSize={0.2}
              class="md-pane md-pane-read"
              ref={rightPaneRef}
              onScroll={handleRightScroll}
            >
              <div class="md-pane-head">
                <span class="md-label">
                  <span class="num">02</span>read
                </span>
              </div>
              <div class="md-preview" innerHTML={previewHtml()} />
            </Resizable.Panel>
          </Resizable>

          <div class="md-unified">
            <div class="md-unified-inner">
              <div class="md-pane-head">
                <span class="md-label">
                  <span class="num">01</span>edit
                </span>
                <span class="md-rich-hint">Markdown shortcuts work here</span>
              </div>
              <TiptapEditor
                content={DEFAULT_MD}
                onUpdate={(md) => {
                  setText(md)
                  unifiedDirty = true
                  if (sourceUrl()) setSourceUrl(null)
                }}
                onEditorReady={(controls) => {
                  unifiedControls = controls
                  if (text() !== DEFAULT_MD) controls.setMarkdown(text())
                  unifiedDirty = false
                }}
                placeholder="Start writing…"
                class="md-unified-tiptap"
              />
            </div>
          </div>

          <div class="md-drop" classList={{ show: dragging() }} aria-hidden={!dragging()}>
            Drop a markdown file to open
          </div>
        </div>

        <footer class="md-footer">
          <span class="left">
            <span>
              {words()} words · {chars()} chars · {readingTime(words())}
            </span>
          </span>
          <span class="right">
            <span>
              <span class="md-saved-dot" classList={{ saving: saveState() === "saving" }} />
              {saveState() === "saving" ? "saving" : "saved"}
            </span>
            <span class="made-by">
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

        <div class="md-toast" classList={{ show: !!notice() }} role="status" aria-live="polite">
          {notice()}
        </div>
      </div>

      <dialog
        ref={linkDialogRef}
        class="md-dialog"
        aria-labelledby="open-link-title"
        onClose={handleDialogClose}
        onClick={(e) => {
          if (e.target === linkDialogRef) closeLinkDialog()
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") closeLinkDialog()
        }}
      >
        <form
          class="md-dialog-inner"
          onSubmit={(e) => {
            e.preventDefault()
            if (!linkBusy()) void loadFromLink(linkInput())
          }}
        >
          <div class="md-dialog-head">
            <h2 id="open-link-title">Open a link</h2>
            <button type="button" class="md-iconbtn" aria-label="Close" onClick={closeLinkDialog}>
              ✕
            </button>
          </div>
          <p>
            Paste a link to a markdown or text file — GitHub file links, gists and raw URLs work.
          </p>
          <input
            type="url"
            name="url"
            required
            autocomplete="off"
            spellcheck={false}
            placeholder="https://github.com/user/repo/blob/main/README.md"
            value={linkInput()}
            onInput={(e) => setLinkInput(e.currentTarget.value)}
            aria-invalid={!!linkError()}
            aria-describedby={linkError() ? "open-link-error" : undefined}
          />
          <Show when={linkError()}>
            <p class="md-dialog-error" id="open-link-error" role="alert">
              {linkError()}
            </p>
          </Show>
          <div class="md-dialog-actions">
            <button type="button" class="md-btn" onClick={closeLinkDialog}>
              Cancel
            </button>
            <button type="submit" class="md-btn primary" disabled={linkBusy()}>
              {linkBusy() ? "Opening…" : "Open link"}
            </button>
          </div>
        </form>
      </dialog>
    </>
  )
}
