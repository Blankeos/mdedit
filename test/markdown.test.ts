import { describe, expect, test } from "bun:test"
import {
  countWords,
  DEFAULT_MD,
  htmlToText,
  readingTime,
  renderMarkdown,
  sanitizeUrl,
  slugifyHeading,
} from "../src/lib/markdown"

describe("markdown helpers", () => {
  test("renders GFM tables and alerts", () => {
    const html = renderMarkdown("| A | B |\n| --- | --- |\n| 1 | 2 |\n\n> [!NOTE]\n> Hello")
    expect(html).toContain("<table>")
    expect(html).toContain("markdown-alert-note")
    expect(html).toContain("Hello")
  })

  test("counts words from rendered text, not tags", () => {
    expect(countWords("<p>one two <strong>three</strong></p>")).toBe(3)
    expect(countWords("<p>  </p>")).toBe(0)
  })

  test("reading time is at least one minute for real text", () => {
    expect(readingTime(1)).toBe("1 min read")
    expect(readingTime(0)).toBe("0 min read")
    expect(readingTime(440)).toBe("2 min read")
  })
})

describe("renderMarkdown edge cases", () => {
  test("renders the default document deterministically", () => {
    const first = renderMarkdown(DEFAULT_MD)
    const second = renderMarkdown(DEFAULT_MD)
    expect(first).toBe(second)
    expect(first).toContain('id="a-quiet-place-to-write"')
    expect(first).toContain('class="language-ts"')
    expect(first).toContain('class="markdown-alert markdown-alert-note"')
    expect(first).toContain('class="markdown-alert markdown-alert-tip"')
    expect(first).toContain('class="markdown-alert markdown-alert-important"')
    expect(first).toContain('class="markdown-alert markdown-alert-warning"')
    expect(first).toContain('class="markdown-alert markdown-alert-caution"')
    expect(first).toContain('aria-label="Completed task"')
    expect(first).toContain('aria-label="Incomplete task"')
    expect(first).toContain('scope="col"')
  })

  test("handles empty, whitespace and non-string input without throwing", () => {
    expect(renderMarkdown("")).toBe("")
    expect(renderMarkdown("   \n\t\n")).toBe("")
    expect(renderMarkdown(undefined as unknown as string)).toBe("")
    expect(renderMarkdown(null as unknown as string)).toBe("")
  })

  test("adds unique heading slug ids and resets them between renders", () => {
    const md = "# Hello, World!\n\n## Hello, World!\n\n### Héllo & C++ Tips\n\n#### 日本語 見出し"
    const html = renderMarkdown(md)
    expect(html).toContain('<h1 id="hello-world">')
    expect(html).toContain('<h2 id="hello-world-1">')
    expect(html).toContain('<h3 id="hello-c-tips">')
    expect(html).toContain('<h4 id="日本語-見出し">')
    // Slug counters are per-render, not global.
    expect(renderMarkdown(md)).toBe(html)
    expect(slugifyHeading("  A -- B  ")).toBe("a-b")
    expect(slugifyHeading("!!!")).toBe("")
    expect(renderMarkdown("## !!!").length).toBeGreaterThan(0)
  })

  test("renders external links with safe target/rel and leaves internal links alone", () => {
    const html = renderMarkdown(
      '[ext](https://example.com "Title") [prot](//cdn.example.com/x) [rel](./doc.md) [anchor](#top) [mail](mailto:a@b.c) [tel](tel:+123)'
    )
    expect(html).toContain(
      '<a href="https://example.com" title="Title" target="_blank" rel="noopener noreferrer nofollow">ext</a>'
    )
    expect(html).toContain(
      '<a href="//cdn.example.com/x" target="_blank" rel="noopener noreferrer nofollow">prot</a>'
    )
    expect(html).toContain('<a href="./doc.md">rel</a>')
    expect(html).toContain('<a href="#top">anchor</a>')
    expect(html).toContain('<a href="mailto:a@b.c">mail</a>')
    expect(html).toContain('<a href="tel:+123">tel</a>')
    // mailto/relative links must not get target.
    expect(html).not.toContain('href="mailto:a@b.c" target')
  })

  test("blocks unsafe link protocols including entity and whitespace obfuscation", () => {
    const html = renderMarkdown(
      "[js](javascript:alert(1)) [JS](JaVaScRiPt:alert(1)) [ent](java&#x73;cript:alert(1)) [vb](vbscript:msgbox(1)) [data](data:text/html,<script>alert(1)</script>) [file](file:///etc/passwd) [ok](https://ok.test)"
    )
    expect(html).not.toContain("javascript:")
    expect(html).not.toContain("vbscript:")
    expect(html).not.toContain("data:text/html")
    expect(html).not.toContain("file:///")
    // Blocked links keep their text but emit no anchor.
    expect(html).toContain("js JS ent vb data file <a")
    expect(html).not.toContain(">js</a>")
    expect(html).not.toContain(">JS</a>")
    expect(html).not.toContain(">ent</a>")
    expect(html).toContain('<a href="https://ok.test"')
  })

  test("renders images lazily with safe decoding and drops unsafe sources", () => {
    const html = renderMarkdown(
      '![Alt *text*](https://img.test/a.png "Pic") ![rel](/a.png) ![bad](javascript:alert(1)) ![svg](data:image/svg+xml;base64,PHN2Zz4=) ![png](data:image/png;base64,AAAA)'
    )
    expect(html).toContain(
      '<img src="https://img.test/a.png" alt="Alt text" loading="lazy" decoding="async" title="Pic">'
    )
    expect(html).toContain('<img src="/a.png" alt="rel" loading="lazy" decoding="async">')
    expect(html).toContain(
      '<img src="data:image/png;base64,AAAA" alt="png" loading="lazy" decoding="async">'
    )
    expect(html).not.toContain("javascript:")
    expect(html).not.toContain("data:image/svg+xml")
    expect(html).toContain("bad")
  })

  test("escapes/strips raw HTML so SSR output is safe without a DOM", () => {
    const html = renderMarkdown(
      '<script>alert(1)</script>\n\n<img src=x onerror="alert(1)">\n\n**bold** <b>raw</b>\n\n<div>block <i>html</i></div>'
    )
    expect(html).not.toContain("<script")
    expect(html).not.toContain("<img")
    expect(html).not.toContain("onerror")
    expect(html).not.toContain("<b>")
    expect(html).not.toContain("<div>")
    expect(html).toContain("<strong>bold</strong>")
    expect(html).toContain("raw")
    expect(html).toContain("block html")
    expect(renderMarkdown("2 < 3 & 4 > 1")).toBe("<p>2 &lt; 3 &amp; 4 &gt; 1</p>\n")
  })

  test("renders alerts case-insensitively with unknown type fallback and multiline bodies", () => {
    const html = renderMarkdown(
      [
        "> [!note] Trailing title",
        "> first paragraph",
        ">",
        "> - one",
        "> - two",
        ">",
        "> > quoted",
        ">",
        "> ```js",
        "> x()",
        "> ```",
        "",
        "> [!ALIEN]",
        "> unknown type",
        "",
        "> plain quote",
        "> [!TIP] not a header",
      ].join("\n")
    )
    expect(html).toContain(
      '<div class="markdown-alert markdown-alert-note" data-alert-type="note">'
    )
    expect(html).toContain('<p class="markdown-alert-title">Note</p>')
    expect(html).toContain("Trailing title<br>first paragraph")
    expect(html).toContain("<ul>")
    expect(html).toContain("<blockquote>")
    expect(html).toContain('<code class="language-js">')
    // unknown marker falls back to a note alert
    expect(html).toContain("unknown type")
    expect(html.match(/markdown-alert-note/g)?.length).toBe(2)
    // A marker that is not the first line of the blockquote stays a quote.
    expect(html).toContain("<blockquote>")
    expect(html).toContain("[!TIP] not a header")
  })

  test("renders tables with alignment and accessible header scope", () => {
    const html = renderMarkdown("| Left | Center | Right |\n| :--- | :---: | ---: |\n| a | b | c |")
    expect(html).toContain('<th scope="col" align="left">Left</th>')
    expect(html).toContain('<th scope="col" align="center">Center</th>')
    expect(html).toContain('<th scope="col" align="right">Right</th>')
    expect(html).toContain('<td align="left">a</td>')
    expect(html).toContain('<td align="center">b</td>')
    expect(html).toContain('<td align="right">c</td>')
    expect(html).toContain("<tbody>")
  })

  test("renders accessible GFM task list items", () => {
    const html = renderMarkdown("- [x] done\n- [ ] todo\n  - [X] nested done")
    expect(html.match(/class="task-list-item"/g)?.length).toBe(3)
    expect(html).toContain(
      '<input type="checkbox" disabled="" checked="" aria-label="Completed task" tabindex="-1"> done'
    )
    expect(html).toContain(
      '<input type="checkbox" disabled="" aria-label="Incomplete task" tabindex="-1"> todo'
    )
    expect(html.match(/checked=""/g)?.length).toBe(2)
  })

  test("supports common GFM/CommonMark constructs", () => {
    const html = renderMarkdown(
      [
        "~~gone~~ and `code`",
        "",
        "line one",
        "line two",
        "",
        "```ts",
        "const x = 1",
        "```",
        "",
        "> quote",
        "",
        "---",
        "",
        "www.example.com",
      ].join("\n")
    )
    expect(html).toContain("<del>gone</del>")
    expect(html).toContain("<code>code</code>")
    expect(html).toContain("line one<br>line two")
    expect(html).toContain('<pre><code class="language-ts">const x = 1\n</code></pre>')
    expect(html).toContain("<blockquote>")
    expect(html).toContain("<hr>")
    expect(html).toContain('href="http://www.example.com"')
    expect(html).toContain('target="_blank"')
  })

  test("does not confuse code fences containing alert-like lines", () => {
    const html = renderMarkdown("```md\n> [!NOTE]\n> inside code\n```")
    expect(html).toContain('<pre><code class="language-md">')
    expect(html).not.toContain("markdown-alert")
  })
})

describe("sanitizeUrl", () => {
  test("allows safe link protocols and relative URLs", () => {
    expect(sanitizeUrl("https://example.com/a b")).toBe("https://example.com/a%20b")
    expect(sanitizeUrl("http://example.com/?a=1&b=2")).toBe("http://example.com/?a=1&b=2")
    expect(sanitizeUrl("mailto:hi@example.com")).toBe("mailto:hi@example.com")
    expect(sanitizeUrl("tel:+123")).toBe("tel:+123")
    expect(sanitizeUrl("./relative.md")).toBe("./relative.md")
    expect(sanitizeUrl("#heading")).toBe("#heading")
    expect(sanitizeUrl("https://example.com/%20")).toBe("https://example.com/%20")
  })

  test("rejects unsafe or empty URLs", () => {
    expect(sanitizeUrl("")).toBeNull()
    expect(sanitizeUrl("   ")).toBeNull()
    expect(sanitizeUrl("javascript:alert(1)")).toBeNull()
    expect(sanitizeUrl("java\nscript:alert(1)")).toBeNull()
    expect(sanitizeUrl("java&#115;cript:alert(1)")).toBeNull()
    expect(sanitizeUrl("data:text/html,<script>")).toBeNull()
    expect(sanitizeUrl("vbscript:msgbox(1)")).toBeNull()
  })

  test("restricts image URLs to http(s), relative or safe raster data URIs", () => {
    expect(sanitizeUrl("https://img.test/a.png", "image")).toBe("https://img.test/a.png")
    expect(sanitizeUrl("/a.png", "image")).toBe("/a.png")
    expect(sanitizeUrl("data:image/png;base64,AAAA", "image")).toBe("data:image/png;base64,AAAA")
    expect(sanitizeUrl("data:image/jpeg;base64,AAAA", "image")).not.toBeNull()
    expect(sanitizeUrl("data:image/svg+xml;base64,AAAA", "image")).toBeNull()
    expect(sanitizeUrl("mailto:a@b.c", "image")).toBeNull()
    expect(sanitizeUrl("javascript:alert(1)", "image")).toBeNull()
  })
})

describe("htmlToText", () => {
  test("extracts readable text without a DOM", () => {
    expect(htmlToText("<p>hello <strong>world</strong></p>")).toContain("hello")
    expect(htmlToText("<p>hello <strong>world</strong></p>")).toContain("world")
    expect(htmlToText("a &amp; b")).toContain("a & b")
    expect(countWords(renderMarkdown("# Title\n\nSome words here."))).toBe(4)
  })
})
