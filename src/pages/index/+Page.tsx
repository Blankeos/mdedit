import Resizable from "corvu/resizable"
import { createEffect, createMemo, createSignal, onCleanup, onMount, Show } from "solid-js"
import { useMetadata } from "vike-metadata-solid"
import { IconGithub } from "@/assets/icons"
import { useTheme } from "@/contexts/theme.context"
import {
  insertMarkdownLink,
  toggleLinePrefix as toggleLinePrefixInText,
  wrapSelection,
} from "@/lib/editing"
import { countWords, DEFAULT_MD, readingTime, renderMarkdown } from "@/lib/markdown"
import {
  findMatches as findMatchesInText,
  replaceAllMatches as replaceAllInText,
} from "@/lib/search"
import { Tippy } from "@/lib/solid-tippy/tippy"
import { type TiptapControls, TiptapEditor } from "@/lib/solid-tiptap/tiptap"
import { isUrlLike, normalizeMarkdownUrl } from "@/lib/url"
import getTitle from "@/utils/get-title"
import "@/styles/editor.css"
import "@/styles/print.css"

type EditorMode = "split" | "unified"
type MobilePane = "write" | "read"
type SaveState = "saved" | "saving"

const MODE_KEY = "mdedit-mode"
const DRAFT_KEY = "mdedit-doc"
const MAX_IMPORT_BYTES = 1_500_000
const LINK_TIMEOUT_MS = 9000

type LinkFailureReason = "network" | "http" | "not-text" | "too-large" | "empty"
type LinkResult =
  | { ok: true; content: string; url: string }
  | { ok: false; reason: LinkFailureReason; status?: number }

/**
 * Try the URL straight from the browser first. Raw hosts (raw.githubusercontent.com,
 * gist.githubusercontent.com, most static file hosts) allow CORS, so this also works on the
 * static deployment where /api/fetch doesn't exist.
 */
async function fetchLinkDirect(url: string): Promise<LinkResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), LINK_TIMEOUT_MS)
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "text/plain, text/markdown;q=0.9, */*;q=0.5" },
      redirect: "follow",
    })
    if (!res.ok) return { ok: false, reason: "http", status: res.status }
    const declared = Number(res.headers.get("content-length") ?? "")
    if (Number.isFinite(declared) && declared > MAX_IMPORT_BYTES) {
      return { ok: false, reason: "too-large" }
    }
    const type = (res.headers.get("content-type") ?? "").toLowerCase()
    if (type.includes("text/html") || type.includes("application/xhtml")) {
      return { ok: false, reason: "not-text" }
    }
    const content = await res.text()
    if (content.length > MAX_IMPORT_BYTES) return { ok: false, reason: "too-large" }
    if (/^\s*<(?:!doctype html|html[\s>])/i.test(content) || !content.trim()) {
      return { ok: false, reason: "not-text" }
    }
    return { ok: true, content, url: res.url || url }
  } catch {
    return { ok: false, reason: "network" }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Fall back to the server proxy only when a real server answers with JSON. On a static host
 * (Cloudflare Pages) /api/fetch returns an HTML 404 page, which is treated as "unavailable".
 */
async function fetchLinkViaServer(
  url: string
): Promise<{ ok: true; content: string; url: string } | { ok: false; message?: string }> {
  try {
    const res = await fetch(`/api/fetch?url=${encodeURIComponent(url)}`)
    const type = (res.headers.get("content-type") ?? "").toLowerCase()
    if (!type.includes("json")) return { ok: false }
    const data = (await res.json().catch(() => null)) as {
      content?: unknown
      url?: unknown
      error?: { message?: string }
    } | null
    if (!res.ok) {
      return { ok: false, message: data?.error?.message }
    }
    if (!data || typeof data.content !== "string") {
      return { ok: false, message: "That link didn't return any text." }
    }
    return { ok: true, content: data.content, url: typeof data.url === "string" ? data.url : url }
  } catch {
    return { ok: false }
  }
}

function linkFailureMessage(failure: Extract<LinkResult, { ok: false }>): string {
  if (failure.reason === "too-large") return "That file is too large to open here (max 1.5 MB)."
  if (failure.reason === "not-text") return "That link isn't a markdown or text file."
  if (failure.reason === "empty") return "That link didn't return any text."
  if (failure.reason === "http") {
    return failure.status === 404
      ? "Couldn't find that link (404)."
      : `Couldn't open that link (${failure.status ?? "error"}).`
  }
  return "Couldn't read that link here. The host may block cross-origin requests — try a raw or GitHub link."
}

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
  useMetadata({
    title: getTitle("mdedit"),
    viewport: { width: "device-width", initialScale: 1, viewportFit: "cover" },
  })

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

  const [findOpen, setFindOpen] = createSignal(false)
  const [findQuery, setFindQuery] = createSignal("")
  const [replaceText, setReplaceText] = createSignal("")
  const [findCase, setFindCase] = createSignal(false)
  const [findWholeWord, setFindWholeWord] = createSignal(false)
  const [findIndex, setFindIndex] = createSignal(0)

  let textareaRef: HTMLTextAreaElement | undefined
  let rightPaneRef: HTMLDivElement | undefined
  let previewRef: HTMLElement | undefined
  let unifiedPaneRef: HTMLElement | undefined
  let outlineRef: HTMLDetailsElement | undefined
  let linkDialogRef: HTMLDialogElement | undefined
  let fileInputRef: HTMLInputElement | undefined
  let dialogTrigger: HTMLElement | null = null
  let findInputRef: HTMLInputElement | undefined
  let findTrigger: HTMLElement | null = null
  let unifiedControls: TiptapControls | undefined
  let unifiedDirty = false
  let noticeTimer: ReturnType<typeof setTimeout> | undefined
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  let isSyncingScroll = false

  const previewHtml = createMemo(() => renderMarkdown(text()))
  const previewEmpty = createMemo(() => previewHtml().trim().length === 0)
  const outline = createMemo(() => {
    const items: { level: number; text: string; index: number }[] = []
    const html = previewHtml()
    const re = /<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/gi
    let match: RegExpExecArray | null = re.exec(html)
    while (match && items.length < 40) {
      const text = match[2]
        .replace(/<[^>]*>/g, "")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .trim()
      items.push({ level: Number(match[1]), text: text || "Untitled", index: items.length })
      match = re.exec(html)
    }
    return items
  })
  const words = createMemo(() => countWords(previewHtml()))
  const findMatchesList = createMemo(() =>
    findMatchesInText(text(), findQuery(), {
      caseSensitive: findCase(),
      wholeWord: findWholeWord(),
    })
  )
  const findStatus = createMemo(() => {
    if (!findQuery()) return ""
    const total = findMatchesList().length
    if (total === 0) return "No matches"
    return `${Math.min(findIndex() + 1, total)} of ${total}`
  })

  // Preview task-list checkboxes are rendered by marked without labels; name each from its item text.
  createEffect(() => {
    previewHtml()
    const preview = previewRef
    if (!preview) return
    for (const box of preview.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
      if (box.hasAttribute("aria-label")) continue
      const text = box.closest("li")?.textContent?.trim() ?? ""
      box.setAttribute("aria-label", text || "Task item")
    }
    for (const el of preview.querySelectorAll<HTMLElement>("pre, table")) {
      if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "0")
    }
    queueMicrotask(() => {
      const unified = unifiedPaneRef
      if (!unified) return
      for (const el of unified.querySelectorAll<HTMLElement>("pre, table")) {
        if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "0")
      }
    })
  })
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

  function scrollRatio(el: HTMLElement | undefined | null): number {
    if (!el) return 0
    const max = el.scrollHeight - el.clientHeight
    return max > 0 ? el.scrollTop / max : 0
  }

  function applyScrollRatio(el: HTMLElement | undefined | null, ratio: number) {
    if (!el) return
    const max = el.scrollHeight - el.clientHeight
    el.scrollTop = ratio * Math.max(0, max)
  }

  function scrollToHeading(index: number) {
    const heading = previewRef?.querySelectorAll<HTMLElement>("h1, h2, h3")[index]
    if (!heading || !rightPaneRef) return
    // Scroll the pane directly; the pane's scroll handler keeps the source pane in step.
    rightPaneRef.scrollTop = Math.max(0, heading.offsetTop - 56)
    if (outlineRef) outlineRef.open = false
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
      const ratio = scrollRatio(unifiedPaneRef)
      // Only serialize back to markdown when the rich editor actually changed;
      // viewing and switching back keeps the original markdown formatting intact.
      if (unifiedDirty) {
        const md = unifiedControls?.getMarkdown() ?? text()
        setText(md)
        syncTextarea(md)
      }
      unifiedDirty = false
      applyMode("split")
      requestAnimationFrame(() => {
        applyScrollRatio(textareaRef, ratio)
        applyScrollRatio(rightPaneRef, ratio)
      })
    } else {
      const sourceEl = rightPaneRef?.offsetParent ? rightPaneRef : textareaRef
      const ratio = scrollRatio(sourceEl)
      unifiedControls?.setMarkdown(text())
      unifiedDirty = false
      applyMode("unified")
      requestAnimationFrame(() => {
        unifiedControls?.focus()
        applyScrollRatio(unifiedPaneRef, ratio)
        requestAnimationFrame(() => applyScrollRatio(unifiedPaneRef, ratio))
      })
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
      let doc: { content: string; url: string } | null = null
      const direct = await fetchLinkDirect(normalized)
      if (direct.ok) {
        doc = { content: direct.content, url: direct.url }
      } else {
        const viaServer = await fetchLinkViaServer(normalized)
        if (viaServer.ok) doc = { content: viaServer.content, url: viaServer.url }
        else if (viaServer.message) {
          setLinkError(viaServer.message)
          return false
        } else {
          setLinkError(linkFailureMessage(direct))
          return false
        }
      }
      setDocument(doc.content)
      setSourceUrl(doc.url)
      setLinkInput("")
      if (!opts.keepDialog && linkDialogRef?.open) linkDialogRef.close()
      notify("Opened from link")
      return true
    } finally {
      setLinkBusy(false)
    }
  }

  function focusEditor() {
    if (mode() === "unified") unifiedControls?.focus()
    else textareaRef?.focus()
  }

  function handleFormatKeyDown(e: KeyboardEvent) {
    const toolbar = e.currentTarget as HTMLElement
    const buttons = Array.from(toolbar.querySelectorAll<HTMLButtonElement>(".md-fmtbtn"))
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (current < 0) return
    let next = -1
    if (e.key === "ArrowRight") next = (current + 1) % buttons.length
    else if (e.key === "ArrowLeft") next = (current - 1 + buttons.length) % buttons.length
    else if (e.key === "Home") next = 0
    else if (e.key === "End") next = buttons.length - 1
    else return
    e.preventDefault()
    buttons.forEach((btn, i) => {
      btn.tabIndex = i === next ? 0 : -1
    })
    buttons[next]?.focus()
  }

  function openLinkDialog() {
    dialogTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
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
    const trigger = dialogTrigger
    dialogTrigger = null
    if (trigger?.isConnected) queueMicrotask(() => trigger.focus())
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
    focusEditor()
  }

  // ---- Split-view markdown toolbar ---------------------------------------------------------

  function applyEdit(result: { value: string; selectionStart: number; selectionEnd: number }) {
    const ta = textareaRef
    if (!ta) return
    ta.value = result.value
    setText(result.value)
    if (sourceUrl()) setSourceUrl(null)
    ta.focus()
    ta.setSelectionRange(result.selectionStart, result.selectionEnd)
  }

  function wrap(from: string, to: string, placeholder: string) {
    const ta = textareaRef
    if (!ta) return
    applyEdit(wrapSelection(ta.value, ta.selectionStart, ta.selectionEnd, from, to, placeholder))
  }

  function insertLink() {
    const ta = textareaRef
    if (!ta) return
    applyEdit(insertMarkdownLink(ta.value, ta.selectionStart, ta.selectionEnd))
  }

  function toggleLinePrefix(prefix: string) {
    const ta = textareaRef
    if (!ta) return
    applyEdit(toggleLinePrefixInText(ta.value, ta.selectionStart, ta.selectionEnd, prefix))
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

  // ---- Find & replace -----------------------------------------------------------------

  function findOptions() {
    return { caseSensitive: findCase(), wholeWord: findWholeWord() }
  }

  function ensureSplitForFind() {
    if (mode() === "unified") switchMode("split")
    if (mobilePane() === "read") setMobilePane("write")
  }

  function selectMatchAt(index: number) {
    const list = findMatchesList()
    if (list.length === 0) {
      setFindIndex(0)
      return
    }
    const bounded = ((index % list.length) + list.length) % list.length
    setFindIndex(bounded)
    const match = list[bounded]
    const ta = textareaRef
    if (!match || !ta) return
    const lineHeight = Number.parseFloat(getComputedStyle(ta).lineHeight || "") || 22
    const line = ta.value.slice(0, match.start).split("\n").length - 1
    const targetTop = line * lineHeight
    if (targetTop < ta.scrollTop || targetTop > ta.scrollTop + ta.clientHeight - lineHeight * 2) {
      ta.scrollTop = Math.max(0, targetTop - ta.clientHeight / 3)
    }
    ta.setSelectionRange(match.start, match.end)
  }

  function openFind() {
    findTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (!findOpen()) {
      const ta = textareaRef
      const selected = ta ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : ""
      if (selected && !selected.includes("\n") && selected.length <= 120) {
        setFindQuery(selected)
      }
      setFindIndex(0)
      setFindOpen(true)
    }
    queueMicrotask(() => {
      ensureSplitForFind()
      const input = findInputRef
      if (!input) return
      input.focus()
      input.select()
      if (findQuery()) selectMatchAt(0)
    })
  }

  function closeFind() {
    setFindOpen(false)
    queueMicrotask(() => {
      if (findTrigger && document.contains(findTrigger)) findTrigger.focus()
      else focusEditor()
      findTrigger = null
    })
  }

  function updateFindQuery(value: string) {
    setFindQuery(value)
    setFindIndex(0)
    queueMicrotask(() => selectMatchAt(0))
  }

  function toggleFindCase() {
    setFindCase((value) => !value)
    setFindIndex(0)
    selectMatchAt(0)
  }

  function toggleFindWholeWord() {
    setFindWholeWord((value) => !value)
    setFindIndex(0)
    selectMatchAt(0)
  }

  function stepFind(direction: "next" | "prev") {
    if (findMatchesList().length === 0) return
    selectMatchAt(direction === "next" ? findIndex() + 1 : findIndex() - 1)
  }

  function replaceCurrentMatch() {
    const list = findMatchesList()
    if (list.length === 0 || !findQuery()) return
    const index = Math.min(Math.max(findIndex(), 0), list.length - 1)
    const match = list[index]
    if (!match) return
    const replacement = replaceText()
    const value = text().slice(0, match.start) + replacement + text().slice(match.end)
    setDocument(value)
    if (sourceUrl()) setSourceUrl(null)
    const nextList = findMatchesInText(value, findQuery(), findOptions())
    if (nextList.length === 0) {
      setFindIndex(0)
      notify("Replaced the last match", 1400)
      return
    }
    const nextPosition = match.start + replacement.length
    const nextFound = nextList.findIndex((item) => item.start >= nextPosition)
    selectMatchAt(nextFound === -1 ? 0 : nextFound)
    notify("Replaced match", 1200)
  }

  function replaceEveryMatch() {
    if (!findQuery()) return
    const result = replaceAllInText(text(), findQuery(), replaceText(), findOptions())
    if (result.count === 0) {
      notify("No matches to replace", 1800)
      return
    }
    setDocument(result.value)
    if (sourceUrl()) setSourceUrl(null)
    setFindIndex(0)
    selectMatchAt(0)
    notify(`Replaced ${result.count} ${result.count === 1 ? "match" : "matches"}`, 1800)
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

    // vike-solid emits its own viewport meta; keep a single tag with viewport-fit for safe areas.
    const viewportMetas = document.querySelectorAll<HTMLMetaElement>('meta[name="viewport"]')
    viewportMetas.forEach((meta, index) => {
      if (index > 0) meta.remove()
      else meta.content = "width=device-width, initial-scale=1, viewport-fit=cover"
    })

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
      if (!mod || e.altKey) return
      const key = e.key.toLowerCase()
      if (key === "s") {
        e.preventDefault()
        downloadMarkdown()
      } else if (key === "f") {
        e.preventDefault()
        openFind()
      }
    }
    const flushDraft = () => {
      if (!hydrated()) return
      if (saveTimer) {
        clearTimeout(saveTimer)
        saveTimer = undefined
      }
      writeDraft(text())
      setSaveState("saved")
    }
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushDraft()
    }
    window.addEventListener("keydown", onKeyDown)
    window.addEventListener("pagehide", flushDraft)
    document.addEventListener("visibilitychange", onVisibility)
    onCleanup(() => {
      window.removeEventListener("keydown", onKeyDown)
      window.removeEventListener("pagehide", flushDraft)
      document.removeEventListener("visibilitychange", onVisibility)
    })
  })

  createEffect(() => {
    const value = text()
    if (!hydrated()) return
    setSaveState("saving")
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      writeDraft(value)
      setSaveState("saved")
      saveTimer = undefined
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
      {/* biome-ignore lint/a11y/noStaticElementInteractions: drag-and-drop target; all actions have buttons */}
      <div
        class="md-shell"
        data-editor-mode={mode()}
        data-mobile-pane={mobilePane()}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {/* biome-ignore lint/a11y/useValidAnchor: in-page skip link; focus moves to the active editor */}
        <a
          class="md-skip"
          href="#md-editor"
          onClick={(e) => {
            e.preventDefault()
            focusEditor()
          }}
        >
          Skip to editor
        </a>

        <header class="md-header">
          <h1 class="md-brand">
            mdedit
            <span class="dot" aria-hidden="true" />
          </h1>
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
              class="md-iconbtn md-github"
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
              props={{
                placement: "bottom-end",
                interactive: true,
                maxWidth: 300,
                trigger: "mouseenter focus click",
              }}
              content={
                <div>
                  <h4>How to use</h4>
                  <p>
                    Type on the left, read on the right — or switch to unified editing. Drafts save
                    in this browser automatically.
                  </p>
                  <p>
                    Pass{" "}
                    <code
                      style={{
                        color: "var(--accent-on-ink)",
                        background: "color-mix(in srgb, var(--paper) 12%, transparent)",
                      }}
                    >
                      ?content=
                    </code>{" "}
                    with markdown or a link, or use{" "}
                    <code
                      style={{
                        color: "var(--accent-on-ink)",
                        background: "color-mix(in srgb, var(--paper) 12%, transparent)",
                      }}
                    >
                      ?url=
                    </code>{" "}
                    with a link to a markdown file.
                  </p>
                  <p>
                    <strong>⌘/Ctrl + B</strong> bold · <strong>I</strong> italic ·{" "}
                    <strong>K</strong> link · <strong>S</strong> download
                  </p>
                  <p>
                    <a
                      href="https://github.com/blankeos/mdedit"
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "var(--accent-on-ink)" }}
                    >
                      Source on GitHub ↗
                    </a>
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

        <section class="md-actions" aria-label="Document actions">
          <button type="button" class="md-actbtn" onClick={newDocument}>
            New
          </button>
          <button type="button" class="md-actbtn" onClick={() => fileInputRef?.click()}>
            Open file
          </button>
          <button type="button" class="md-actbtn" onClick={openLinkDialog}>
            Open link
          </button>
          <button
            type="button"
            class="md-actbtn"
            title="Find and replace (⌘/Ctrl+F)"
            aria-keyshortcuts="Meta+F Control+F"
            onClick={openFind}
          >
            Find
          </button>
          <button type="button" class="md-actbtn" onClick={copyMarkdown}>
            Copy markdown
          </button>
          <button type="button" class="md-actbtn" onClick={shareLink}>
            Share link
          </button>
          <button
            type="button"
            class="md-actbtn"
            title="Download markdown (⌘/Ctrl+S)"
            aria-keyshortcuts="Meta+S Control+S"
            onClick={downloadMarkdown}
          >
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
        </section>

        <Show when={findOpen()}>
          <search
            class="md-findbar"
            aria-label="Find and replace"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault()
                closeFind()
              }
            }}
          >
            <input
              ref={findInputRef}
              type="search"
              class="md-findinput"
              placeholder="Find in document"
              aria-label="Find in document"
              aria-controls="md-editor"
              value={findQuery()}
              onInput={(e) => updateFindQuery(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  stepFind(e.shiftKey ? "prev" : "next")
                }
              }}
            />
            <span class="md-findcount" aria-live="polite">
              {findStatus()}
            </span>
            <button
              type="button"
              class="md-actbtn md-findbtn"
              aria-pressed={findCase()}
              title="Match case"
              aria-label="Match case"
              onClick={toggleFindCase}
            >
              Aa
            </button>
            <button
              type="button"
              class="md-actbtn md-findbtn"
              aria-pressed={findWholeWord()}
              title="Match whole word"
              aria-label="Match whole word"
              onClick={toggleFindWholeWord}
            >
              ab
            </button>
            <button
              type="button"
              class="md-actbtn md-findbtn"
              title="Previous match (Shift+Enter)"
              aria-label="Previous match"
              onClick={() => stepFind("prev")}
            >
              ↑
            </button>
            <button
              type="button"
              class="md-actbtn md-findbtn"
              title="Next match (Enter)"
              aria-label="Next match"
              onClick={() => stepFind("next")}
            >
              ↓
            </button>
            <span class="md-findsep" aria-hidden="true" />
            <input
              type="text"
              class="md-findinput md-replaceinput"
              placeholder="Replace with"
              aria-label="Replace with"
              value={replaceText()}
              onInput={(e) => setReplaceText(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  replaceCurrentMatch()
                }
              }}
            />
            <button type="button" class="md-actbtn md-findbtn" onClick={replaceCurrentMatch}>
              Replace
            </button>
            <button type="button" class="md-actbtn md-findbtn" onClick={replaceEveryMatch}>
              Replace all
            </button>
            <button
              type="button"
              class="md-actbtn md-findbtn md-findclose"
              aria-label="Close find and replace"
              title="Close (Esc)"
              onClick={closeFind}
            >
              ✕
            </button>
          </search>
        </Show>

        <main id="md-editor" class="md-main" tabindex="-1">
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
              <Resizable.Panel
                initialSize={0.5}
                minSize={0.2}
                class="md-pane md-pane-write"
                role="region"
                aria-labelledby="write-label"
              >
                <div class="md-pane-head">
                  <h2 class="md-label" id="write-label">
                    <span class="num" aria-hidden="true">
                      01
                    </span>
                    Write
                  </h2>
                  <div
                    class="md-format"
                    role="toolbar"
                    aria-label="Formatting"
                    aria-orientation="horizontal"
                    onKeyDown={handleFormatKeyDown}
                  >
                    <button
                      type="button"
                      class="md-fmtbtn"
                      title="Bold (⌘/Ctrl+B)"
                      aria-label="Bold"
                      aria-keyshortcuts="Meta+B Control+B"
                      tabIndex={0}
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
                      aria-keyshortcuts="Meta+I Control+I"
                      tabIndex={-1}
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
                      aria-keyshortcuts="Meta+E Control+E"
                      tabIndex={-1}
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
                      aria-keyshortcuts="Meta+K Control+K"
                      tabIndex={-1}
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
                      tabIndex={-1}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => toggleLinePrefix("## ")}
                    >
                      H2
                    </button>
                    <button
                      type="button"
                      class="md-fmtbtn"
                      title="Quote"
                      aria-label="Quote"
                      tabIndex={-1}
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
                      tabIndex={-1}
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
                  aria-keyshortcuts="Meta+B Control+B Meta+I Control+I Meta+E Control+E Meta+K Control+K"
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
                role="region"
                aria-labelledby="read-label"
                tabIndex={0}
              >
                <div class="md-pane-head">
                  <h2 class="md-label" id="read-label">
                    <span class="num" aria-hidden="true">
                      02
                    </span>
                    Read
                  </h2>
                  <Show when={outline().length >= 2}>
                    <details
                      class="md-outline"
                      ref={outlineRef}
                      onKeyDown={(e) => {
                        if (e.key !== "Escape" || !outlineRef?.open) return
                        e.preventDefault()
                        outlineRef.open = false
                        outlineRef.querySelector("summary")?.focus()
                      }}
                    >
                      <summary>
                        Outline
                        <span class="md-outline-count">{outline().length}</span>
                      </summary>
                      <nav class="md-outline-list" aria-label="Document outline">
                        {outline().map((item) => (
                          <button
                            type="button"
                            class="md-outline-item"
                            data-level={item.level}
                            onClick={() => scrollToHeading(item.index)}
                          >
                            {item.text}
                          </button>
                        ))}
                      </nav>
                    </details>
                  </Show>
                </div>
                <Show
                  when={!previewEmpty()}
                  fallback={
                    <div class="md-empty">
                      <p>Nothing to preview yet — start writing.</p>
                    </div>
                  }
                >
                  <article
                    ref={previewRef}
                    class="md-preview"
                    aria-label="Preview"
                    innerHTML={previewHtml()}
                  />
                </Show>
              </Resizable.Panel>
            </Resizable>

            <section class="md-unified" ref={unifiedPaneRef} aria-labelledby="edit-label">
              <div class="md-unified-inner">
                <div class="md-pane-head">
                  <h2 class="md-label" id="edit-label">
                    <span class="num" aria-hidden="true">
                      01
                    </span>
                    Edit
                  </h2>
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
            </section>

            <div class="md-drop" classList={{ show: dragging() }} aria-hidden={!dragging()}>
              Drop a markdown file to open
            </div>
          </div>
        </main>

        <footer class="md-footer">
          <span class="left">
            <span>
              {words()} words · {chars()} chars · {readingTime(words())}
            </span>
          </span>
          <span class="right">
            <span
              class="md-save"
              role="status"
              aria-live="polite"
              aria-atomic="true"
              title="Drafts save in this browser"
            >
              <span
                class="md-saved-dot"
                classList={{ saving: saveState() === "saving" }}
                aria-hidden="true"
              />
              {saveState() === "saving" ? "saving…" : "saved"}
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

        <div
          class="md-toast"
          classList={{ show: !!notice() }}
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {notice()}
        </div>
      </div>

      <dialog
        ref={linkDialogRef}
        class="md-dialog"
        aria-labelledby="open-link-title"
        aria-describedby="open-link-desc"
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
            <button
              type="button"
              class="md-iconbtn"
              aria-label="Close"
              title="Close"
              onClick={closeLinkDialog}
            >
              ✕
            </button>
          </div>
          <p id="open-link-desc">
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
