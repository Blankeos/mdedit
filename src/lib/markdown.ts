import DOMPurify from "dompurify"
import { marked } from "marked"
import markedAlert from "marked-alert"

marked.setOptions({ gfm: true, breaks: true })
marked.use(markedAlert())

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

let hooksInstalled = false

function installHooks() {
  if (hooksInstalled || typeof window === "undefined") return
  hooksInstalled = true
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    if (node.tagName === "A") {
      const href = node.getAttribute("href") ?? ""
      if (/^https?:\/\//i.test(href)) {
        node.setAttribute("target", "_blank")
        node.setAttribute("rel", "noopener noreferrer nofollow")
      }
    }
  })
}

/** Render markdown to safe HTML for the read-only preview. */
export function renderMarkdown(md: string): string {
  let raw: string
  try {
    raw = marked.parse(md, { async: false }) as string
  } catch {
    const escaped = md.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    raw = `<pre><code>${escaped}</code></pre>`
  }
  if (typeof window === "undefined") return raw
  installHooks()
  return DOMPurify.sanitize(raw, {
    USE_PROFILES: { html: true },
    ADD_ATTR: ["target", "rel"],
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
