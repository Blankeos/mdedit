import { describe, expect, test } from "bun:test"
import { extractHeadings, plainInlineMarkdown, slugifyHeading } from "../src/lib/outline"

describe("extractHeadings", () => {
  test("finds ATX headings with level, text and offsets", () => {
    const md = "# Title\n\nsome text\n\n## Section two\n"
    const headings = extractHeadings(md)
    expect(headings).toEqual([
      { level: 1, text: "Title", line: 1, offset: 0 },
      { level: 2, text: "Section two", line: 5, offset: md.indexOf("## Section two") },
    ])
  })

  test("ignores headings inside fenced code blocks", () => {
    const md = "# Real\n```md\n# Not a heading\n```\n## After\n~~~\n## Also not\n~~~\n### End"
    expect(extractHeadings(md).map((h) => h.text)).toEqual(["Real", "After", "End"])
  })

  test("handles fences with more backticks and different markers", () => {
    const md = "````\n# nope\n```\n# still nope\n````\n# yes"
    expect(extractHeadings(md).map((h) => h.text)).toEqual(["yes"])
  })

  test("ignores hash characters without a following space", () => {
    expect(extractHeadings("#hashtag\n#5 issue\n# Heading")).toEqual([
      { level: 1, text: "Heading", line: 3, offset: 18 },
    ])
  })

  test("strips closing hashes and inline formatting", () => {
    expect(
      extractHeadings("## **Bold** `code` [link](https://x.test) ##").map((h) => h.text)
    ).toEqual(["Bold code link"])
  })

  test("returns an empty list for an empty document", () => {
    expect(extractHeadings("")).toEqual([])
  })
})

describe("plainInlineMarkdown", () => {
  test("strips images, links, emphasis and code", () => {
    expect(plainInlineMarkdown("![alt](x.png) **bold** _em_ ~~gone~~ `a`")).toBe(
      "alt bold em gone a"
    )
  })
})

describe("slugifyHeading", () => {
  test("makes readable anchor slugs", () => {
    expect(slugifyHeading("Hello, World! 2026")).toBe("hello-world-2026")
    expect(slugifyHeading("  Café  Déjà Vu ")).toBe("café-déjà-vu")
  })
})
