import { describe, expect, test } from "bun:test"
import { countWords, readingTime, renderMarkdown } from "../src/lib/markdown"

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
