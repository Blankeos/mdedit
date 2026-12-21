import { beforeAll, describe, expect, test } from "bun:test"
import type { MarkdownManager } from "@tiptap/markdown"
import { DEFAULT_MD } from "../src/lib/markdown"
import {
  createTiptapExtensions,
  createTiptapMarkdownManager,
} from "../src/lib/solid-tiptap/extensions"

let manager: MarkdownManager

beforeAll(() => {
  manager = createTiptapMarkdownManager()
})

interface JsonNode {
  type: string
  attrs?: Record<string, unknown>
  content?: JsonNode[]
  text?: string
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>
}

function roundTrip(markdown: string): string {
  return manager.serialize(manager.parse(markdown))
}

function assertStable(markdown: string): string {
  const serialized = roundTrip(markdown)
  expect(roundTrip(serialized)).toBe(serialized)
  return serialized
}

describe("tiptap extension configuration", () => {
  test("registers the editor extensions used by unified mode", () => {
    const names = createTiptapExtensions().map((extension) => extension.name)
    expect(names).toContain("starterKit")
    expect(names).toContain("table")
    expect(names).toContain("taskList")
    expect(names).toContain("taskItem")
    expect(names).toContain("image")
    expect(names).toContain("alert")
    expect(names).toContain("markdown")
  })
})

describe("tiptap markdown round-trips", () => {
  test("round-trips the default document with alerts, table, code and tasks", () => {
    const doc = manager.parse(DEFAULT_MD) as unknown as JsonNode
    expect(doc.content?.map((node) => node.type)).toEqual([
      "heading",
      "paragraph",
      "horizontalRule",
      "heading",
      "bulletList",
      "blockquote",
      "codeBlock",
      "table",
      "taskList",
      "alert",
      "alert",
      "alert",
      "alert",
      "alert",
    ])

    const serialized = assertStable(DEFAULT_MD)
    expect(serialized).toContain("# A quiet place to write.")
    expect(serialized).toContain("```ts\nconst greet")
    expect(serialized).toContain("- [x] Write something worth reading")
    expect(serialized).toContain("- [ ] Share the link with a friend")
    expect(serialized).toContain("> [!NOTE]")
    expect(serialized).toContain("> [!TIP]")
    expect(serialized).toContain("> [!IMPORTANT]")
    expect(serialized).toContain("> [!WARNING]")
    expect(serialized).toContain("> [!CAUTION]")
  })

  test("preserves common marks, links, code blocks and nested lists", () => {
    const markdown = [
      "# Title",
      "",
      'A **bold** _italic_ ~~strike~~ `inline` [link](https://example.com "tip") ![alt](https://img.test/a.png "pic")',
      "",
      "1. first",
      "2. second",
      "   - nested",
      "",
      "> quoted",
      "",
      "---",
      "",
      "```python",
      "print('hi')",
      "```",
    ].join("\n")

    const serialized = assertStable(markdown)
    expect(serialized).toContain("# Title")
    expect(serialized).toContain("**bold**")
    expect(serialized).toContain("*italic*")
    expect(serialized).toContain("~~strike~~")
    expect(serialized).toContain("`inline`")
    expect(serialized).toContain('[link](https://example.com "tip")')
    expect(serialized).toContain('![alt](https://img.test/a.png "pic")')
    expect(serialized).toContain("1. first")
    expect(serialized).toContain("  - nested")
    expect(serialized).toContain("> quoted")
    expect(serialized).toContain("---")
    expect(serialized).toContain("```python")
    expect(serialized).toContain("print('hi')")
  })

  test("preserves tables, alignment and code fence languages", () => {
    const markdown = [
      "| Left | Center | Right |",
      "| :--- | :---: | ---: |",
      "| a | **b** | `c` |",
      "",
      "```ts",
      "const x: number = 1",
      "```",
      "",
      "```",
      "plain",
      "```",
    ].join("\n")

    const doc = manager.parse(markdown) as unknown as JsonNode
    const table = doc.content?.[0]
    expect(table?.type).toBe("table")
    expect(table?.content?.[0]?.content?.[1]).toMatchObject({
      type: "tableHeader",
      attrs: { align: "center" },
    })
    expect(doc.content?.[1]).toMatchObject({
      type: "codeBlock",
      attrs: { language: "ts" },
    })

    const serialized = assertStable(markdown)
    expect(serialized).toMatch(/\| :-+ \| :-+: \| -+: \|/)
    expect(serialized).toContain("**b**")
    expect(serialized).toContain("```ts")
    expect(serialized).toContain("```\nplain\n```")
  })

  test("preserves task list state including nested and mixed lists", () => {
    const markdown = ["- [x] done", "- [ ] todo", "  - [X] nested", "- regular bullet"].join("\n")

    const doc = manager.parse(markdown) as unknown as JsonNode
    expect(doc.content?.some((node) => node.type === "taskList")).toBe(true)
    expect(doc.content?.some((node) => node.type === "bulletList")).toBe(true)

    const serialized = assertStable(markdown)
    expect(serialized).toContain("- [x] done")
    expect(serialized).toContain("- [ ] todo")
    expect(serialized).toContain("- [x] nested")
    expect(serialized).toContain("- regular bullet")
  })
})

describe("tiptap alert round-trips", () => {
  test("parses all alert variants case-insensitively and falls back to note", () => {
    const markdown = [
      "> [!note]",
      "> n",
      "",
      "> [!TIP]",
      "> t",
      "",
      "> [!important]",
      "> i",
      "",
      "> [!warning]",
      "> w",
      "",
      "> [!cAuTiOn]",
      "> c",
      "",
      "> [!MYSTERY]",
      "> fallback",
    ].join("\n")

    const doc = manager.parse(markdown) as unknown as JsonNode
    expect(doc.content?.map((node) => node.type)).toEqual([
      "alert",
      "alert",
      "alert",
      "alert",
      "alert",
      "alert",
    ])
    expect(doc.content?.map((node) => node.attrs?.type)).toEqual([
      "note",
      "tip",
      "important",
      "warning",
      "caution",
      "note",
    ])

    const serialized = assertStable(markdown)
    expect(serialized).toContain("> [!NOTE]\n> n")
    expect(serialized).toContain("> [!TIP]\n> t")
    expect(serialized).toContain("> [!IMPORTANT]\n> i")
    expect(serialized).toContain("> [!WARNING]\n> w")
    expect(serialized).toContain("> [!CAUTION]\n> c")
    expect(serialized).toContain("> [!NOTE]\n> fallback")
    expect(serialized).not.toContain("MYSTERY")
  })

  test("keeps multiline bodies with blank lines, nested lists, quotes and code fences", () => {
    const markdown = [
      "> [!NOTE] Inline title",
      "> paragraph one",
      ">",
      "> - item one",
      ">   - nested item",
      "> - item two",
      ">",
      "> > nested quote",
      ">",
      "> ```js",
      "> const x = 1",
      "> ```",
    ].join("\n")

    const doc = manager.parse(markdown) as unknown as JsonNode
    const alert = doc.content?.[0]
    expect(alert?.type).toBe("alert")
    expect(alert?.attrs?.type).toBe("note")
    expect(alert?.content?.map((node) => node.type)).toEqual([
      "paragraph",
      "bulletList",
      "blockquote",
      "codeBlock",
    ])

    const serialized = assertStable(markdown)
    expect(serialized).toBe(
      [
        "> [!NOTE]",
        "> Inline title  ",
        "> paragraph one",
        ">",
        "> - item one",
        ">   - nested item",
        "> - item two",
        ">",
        "> > nested quote",
        ">",
        "> ```js",
        "> const x = 1",
        "> ```",
      ].join("\n")
    )
    // Every body line is quoted; no bare unquoted lines leak out.
    for (const line of serialized.split("\n").slice(1)) {
      expect(line.startsWith(">")).toBe(true)
    }
  })

  test("supports empty alerts, trailing text and nested alerts", () => {
    expect(assertStable("> [!NOTE]")).toBe("> [!NOTE]")
    expect(assertStable("> [!WARNING] Careful!\n> More detail")).toBe(
      "> [!WARNING]\n> Careful!  \n> More detail"
    )
    expect(assertStable("> [!NOTE]\n> > [!TIP]\n> > inner")).toBe(
      "> [!NOTE]\n> > [!TIP]\n> > inner"
    )
  })

  test("stops alert bodies at the first unquoted line", () => {
    const doc = manager.parse("> [!TIP]\n> inside\n\noutside") as unknown as JsonNode
    expect(doc.content?.map((node) => node.type)).toEqual(["alert", "paragraph"])
    expect(assertStable("> [!TIP]\n> inside\n\noutside")).toBe("> [!TIP]\n> inside\n\noutside")
  })

  test("normalizes CRLF alerts and indented markers", () => {
    const markdown = "  > [!caution] Title\r\n  > body\r\n  >\r\n  > second\r\n"
    const doc = manager.parse(markdown) as unknown as JsonNode
    expect(doc.content?.[0]?.type).toBe("alert")
    expect(doc.content?.[0]?.attrs?.type).toBe("caution")
    expect(roundTrip(markdown)).toBe("> [!CAUTION]\n> Title  \n> body\n>\n> second")
  })
})

describe("tiptap markdown edge cases", () => {
  test("handles empty and whitespace-only documents", () => {
    expect(manager.serialize(manager.parse(""))).toBe("")
    expect(manager.serialize(manager.parse("   \n\t\n"))).toBe("")
    expect(manager.parse("").content).toEqual([])
  })

  test("handles raw HTML and malformed markdown without throwing", () => {
    const samples = [
      "<script>alert(1)</script>",
      "Hello <img src=x onerror=alert(1)> world",
      "<div>block <b>html</b></div>",
      "<!-- comment -->",
      "| broken |\n| --- |\n",
      "```\nunclosed fence",
      "[](no-text) ![ ](no-alt)",
      "> [!NOTE]\n> \t\n> ",
      "a\n\n\n\nb",
    ]
    for (const sample of samples) {
      const doc = manager.parse(sample) as unknown as JsonNode
      expect(doc.type).toBe("doc")
      expect(typeof manager.serialize(doc)).toBe("string")
    }
  })

  test("keeps alert and quote semantics distinct", () => {
    const quote = manager.parse("> plain quote\n> [!NOTE] not a header") as unknown as JsonNode
    expect(quote.content?.[0]?.type).toBe("blockquote")
    const alert = manager.parse("> [!NOTE] header\n> body") as unknown as JsonNode
    expect(alert.content?.[0]?.type).toBe("alert")
  })
})
