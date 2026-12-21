import DOMPurify from "dompurify"
import { Marked } from "marked"
import { ALERT_TITLES, alertTitle, parseAlertBlock, resolveAlertType } from "./alerts"

/** The document a first-time visitor sees, and what "New document" resets to. */
export const DEFAULT_MD = `# A quiet place to write.

*mdedit* is a small, fast editor for **GitHub-flavored markdown** —
nothing more, nothing less.

---

## How it works

- Type on the left, read on the right — or switch to **unified** editing.
- Pass \`?content=...\` in the URL and it renders instantly.
- Or open a link to a raw markdown file with **Open link**.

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

- [x] Write something worth reading
- [ ] Share the link with a friend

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

const EXTERNAL_URL_RE = /^(?:https?:)?\/\//i
const LINK_PROTOCOLS = new Set(["http", "https", "mailto", "tel"])
const SAFE_IMAGE_DATA_RE = /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[a-z0-9+/=]+$/i

/** Drop raw HTML tags/scripts while keeping any human-readable inner text. */
function stripHtmlTags(value: string): string {
  return String(value ?? "")
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\/?[a-zA-Z][^>]*>/g, "")
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function decodeCodePoint(value: number): string {
  try {
    return Number.isFinite(value) && value >= 0 && value <= 0x10ffff
      ? String.fromCodePoint(value)
      : ""
  } catch {
    return ""
  }
}

/** Decode entities/control characters browsers would decode before reading a URL scheme. */
function decodeEntitiesForProtocol(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) => decodeCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);?/g, (_, dec: string) => decodeCodePoint(Number.parseInt(dec, 10)))
    .replace(/&colon;/gi, ":")
    .replace(/&tab;/gi, "\t")
    .replace(/&newline;/gi, "\n")
}

function urlScheme(url: string): string | null {
  let compact = ""
  for (const char of decodeEntitiesForProtocol(url).toLowerCase()) {
    const code = char.codePointAt(0) ?? 0
    // Skip ASCII controls, whitespace and C1 controls the way browsers do.
    if (code <= 0x20 || (code >= 0x7f && code <= 0x9f)) continue
    compact += char
  }
  const match = /^([a-z][a-z0-9+.-]*):/.exec(compact)
  return match?.[1] ?? null
}

/**
 * Return an encoded, protocol-safe URL, or `null` when the URL should not be
 * emitted at all. Works identically in Bun/SSR and the browser.
 */
export function sanitizeUrl(raw: string, kind: "link" | "image" = "link"): string | null {
  const url = String(raw ?? "").trim()
  if (!url) return null

  const scheme = urlScheme(url)
  if (scheme) {
    if (kind === "image") {
      const isHttp = scheme === "http" || scheme === "https"
      const isSafeData = scheme === "data" && SAFE_IMAGE_DATA_RE.test(url.replace(/\s+/g, ""))
      if (!isHttp && !isSafeData) return null
    } else if (!LINK_PROTOCOLS.has(scheme)) {
      return null
    }
  }

  try {
    // Keep already percent-encoded sequences intact, like marked's own cleanUrl.
    return encodeURI(url).replace(/%25([0-9a-f]{2})/gi, "%$1")
  } catch {
    return null
  }
}

/** Convert rendered inline HTML to plain text (for heading slugs). */
function inlineHtmlToText(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) => decodeCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);?/g, (_, dec: string) => decodeCodePoint(Number.parseInt(dec, 10)))
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
}

/** GitHub-style heading slug: lowercase, drop punctuation, spaces to hyphens. */
export function slugifyHeading(text: string): string {
  return String(text ?? "")
    .normalize("NFKD")
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s_-]+/gu, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
}

let headingSlugCounts = new Map<string, number>()

function nextHeadingId(text: string): string {
  const base = slugifyHeading(text) || "section"
  const count = headingSlugCounts.get(base) ?? 0
  headingSlugCounts.set(base, count + 1)
  return count === 0 ? base : `${base}-${count}`
}

interface MarkdownTokenLike {
  type?: string
  raw?: string
  text?: string
  tokens?: MarkdownTokenLike[]
  meta?: Record<string, unknown>
  task?: boolean
  checked?: boolean
  header?: Array<{ tokens?: MarkdownTokenLike[]; align?: string | null }>
  align?: Array<string | null> | null
  rows?: Array<Array<{ tokens?: MarkdownTokenLike[]; align?: string | null }>>
}

/**
 * Remove the leading `[!TYPE]` marker from an already-lexed blockquote's first
 * paragraph once the blockquote has been converted into an alert token.
 */
function stripAlertMarkerFromTokens(tokens?: MarkdownTokenLike[]): void {
  if (!Array.isArray(tokens) || tokens.length === 0) return

  const first = tokens[0]
  if (!first || (first.type !== "paragraph" && first.type !== "text")) return

  const inline = first.tokens
  if (!Array.isArray(inline) || inline.length === 0) {
    tokens.shift()
    return
  }

  const head = inline[0]
  if (!head || head.type !== "text" || typeof head.text !== "string") return

  const marker = /^\s*\[![A-Za-z][A-Za-z0-9_-]*\][ \t]?/.exec(head.text)
  if (!marker) return

  const rest = head.text.slice(marker[0].length)
  if (rest.trim().length > 0) {
    head.text = rest
    if (typeof head.raw === "string") head.raw = rest
  } else {
    inline.shift()
    // Drop the line break that only separated the marker line from the body.
    if (inline[0]?.type === "br") inline.shift()
  }

  const remaining = inline.filter(
    (token) =>
      !(token.type === "text" && typeof token.text === "string" && token.text.trim() === "")
  )
  if (remaining.length === 0) tokens.shift()
}

const markdown = new Marked({ gfm: true, breaks: true })

markdown.use({
  renderer: {
    // Raw HTML in untrusted markdown (e.g. `?content=`) is shown as text instead
    // of being injected. This keeps SSR output safe without needing a DOM.
    html(token) {
      const raw = String(token.text ?? "")
      if (/^<br\s*\/?>$/i.test(raw.trim())) return "<br>"
      const text = stripHtmlTags(raw)
      if (!text.trim()) return ""
      const escaped = escapeHtml(text)
      if ("block" in token && token.block) {
        const lines = escaped.replace(/\n$/, "").replace(/\n/g, "<br>")
        return `<p>${lines}</p>\n`
      }
      return escaped
    },
    heading({ tokens, depth }) {
      const inner = this.parser.parseInline(tokens)
      const id = nextHeadingId(inlineHtmlToText(inner))
      return `<h${depth} id="${escapeHtml(id)}">${inner}</h${depth}>\n`
    },
    link({ href, title, tokens }) {
      const inner = this.parser.parseInline(tokens)
      const safe = sanitizeUrl(href, "link")
      if (!safe) return inner
      const attrs = [`href="${escapeHtml(safe)}"`]
      if (title) attrs.push(`title="${escapeHtml(title)}"`)
      if (EXTERNAL_URL_RE.test(safe)) {
        attrs.push('target="_blank"', 'rel="noopener noreferrer nofollow"')
      }
      return `<a ${attrs.join(" ")}>${inner}</a>`
    },
    image({ href, title, text, tokens }) {
      let alt = text ?? ""
      if (tokens?.length) alt = this.parser.parseInline(tokens, this.parser.textRenderer)
      const safe = sanitizeUrl(href, "image")
      if (!safe) return escapeHtml(alt)
      const attrs = [
        `src="${escapeHtml(safe)}"`,
        `alt="${escapeHtml(alt)}"`,
        'loading="lazy"',
        'decoding="async"',
      ]
      if (title) attrs.push(`title="${escapeHtml(title)}"`)
      return `<img ${attrs.join(" ")}>`
    },
    checkbox({ checked }) {
      const state = checked ? ' checked=""' : ""
      const label = checked ? "Completed task" : "Incomplete task"
      return `<input type="checkbox" disabled=""${state} aria-label="${label}" tabindex="-1"> `
    },
    listitem(item) {
      const body = this.parser.parse(item.tokens)
      return item.task ? `<li class="task-list-item">${body}</li>\n` : `<li>${body}</li>\n`
    },
    table(token) {
      const cell = (
        value: { tokens?: MarkdownTokenLike[]; align?: string | null },
        tag: "th" | "td"
      ) => {
        const content = this.parser.parseInline((value.tokens ?? []) as any)
        const attrs: string[] = []
        if (tag === "th") attrs.push('scope="col"')
        if (value.align) attrs.push(`align="${escapeHtml(value.align)}"`)
        const attrText = attrs.length > 0 ? ` ${attrs.join(" ")}` : ""
        return `<${tag}${attrText}>${content}</${tag}>\n`
      }

      let head = ""
      for (const headerCell of token.header ?? []) head += cell(headerCell, "th")

      let rows = ""
      for (const row of token.rows ?? []) {
        let cells = ""
        for (const bodyCell of row) cells += cell(bodyCell, "td")
        rows += `<tr>\n${cells}</tr>\n`
      }

      const tbody = rows ? `<tbody>${rows}</tbody>` : ""
      return `<table>\n<thead>\n<tr>\n${head}</tr>\n</thead>\n${tbody}</table>\n`
    },
  },
  walkTokens(token) {
    const candidate = token as unknown as MarkdownTokenLike
    if (candidate.type !== "blockquote" || typeof candidate.raw !== "string") return
    const parsed = parseAlertBlock(candidate.raw)
    if (!parsed) return

    candidate.type = "alert"
    candidate.meta = {
      className: "markdown-alert",
      variant: parsed.type,
      rawType: parsed.rawType,
      title: alertTitle(parsed.type),
      titleClassName: "markdown-alert-title",
    }
    stripAlertMarkerFromTokens(candidate.tokens)
  },
  extensions: [
    {
      name: "alert",
      level: "block",
      renderer(token) {
        const variant = resolveAlertType(token?.meta?.variant)
        const title = escapeHtml(ALERT_TITLES[variant])
        const body = this.parser.parse((token?.tokens as any[] | undefined) ?? [])
        return `<div class="markdown-alert markdown-alert-${variant}" data-alert-type="${variant}">\n<p class="markdown-alert-title">${title}</p>\n${body}</div>\n`
      },
    },
  ],
})

let hooksInstalled = false

function installHooks() {
  if (hooksInstalled || typeof window === "undefined") return
  hooksInstalled = true
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    if (node.tagName === "A") {
      const href = node.getAttribute("href") ?? ""
      if (EXTERNAL_URL_RE.test(href)) {
        node.setAttribute("target", "_blank")
        node.setAttribute("rel", "noopener noreferrer nofollow")
      }
    }
  })
}

/**
 * Render markdown to safe HTML for the read-only preview.
 *
 * Safe in SSR and in the browser: raw HTML is escaped by the marked renderer,
 * URL protocols are validated before links/images are emitted, and DOMPurify
 * runs as a second layer of defence whenever a DOM is available.
 */
export function renderMarkdown(md: string): string {
  const source = typeof md === "string" ? md : md == null ? "" : String(md)
  headingSlugCounts = new Map()

  let html: string
  try {
    html = markdown.parse(source, { async: false }) as string
  } catch {
    headingSlugCounts = new Map()
    html = `<pre><code>${escapeHtml(source)}</code></pre>`
  }

  if (typeof window === "undefined") return html
  installHooks()
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    ADD_ATTR: ["target", "rel", "loading", "decoding", "scope", "align"],
  })
}

export function htmlToText(html: string): string {
  if (typeof window !== "undefined") {
    return new DOMParser().parseFromString(html, "text/html").body.textContent ?? ""
  }
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
}

export function countWords(html: string): number {
  const text = htmlToText(html).trim()
  return text ? text.split(/\s+/).filter(Boolean).length : 0
}

export function readingTime(words: number): string {
  if (words === 0) return "0 min read"
  const minutes = Math.max(1, Math.round(words / 220))
  return `${minutes} min read`
}
