import { describe, expect, test } from "bun:test"
import { insertMarkdownLink, toggleLinePrefix, wrapSelection } from "../src/lib/editing"

describe("wrapSelection", () => {
  test("wraps selected text and keeps it selected", () => {
    expect(wrapSelection("hello world", 0, 5, "**", "**", "bold")).toEqual({
      value: "**hello** world",
      selectionStart: 2,
      selectionEnd: 7,
    })
  })

  test("inserts placeholder when cursor is collapsed", () => {
    expect(wrapSelection("", 0, 0, "*", "*", "italic text")).toEqual({
      value: "*italic text*",
      selectionStart: 1,
      selectionEnd: 12,
    })
  })

  test("works in the middle of a line", () => {
    expect(wrapSelection("say hello now", 4, 9, "`", "`", "code").value).toBe("say `hello` now")
  })
})

describe("insertMarkdownLink", () => {
  test("uses selected text as the label and selects url placeholder", () => {
    expect(insertMarkdownLink("see docs here", 4, 8)).toEqual({
      value: "see [docs](url) here",
      selectionStart: 11,
      selectionEnd: 14,
    })
  })

  test("uses a default label when nothing is selected", () => {
    expect(insertMarkdownLink("", 0, 0)).toEqual({
      value: "[link text](url)",
      selectionStart: 12,
      selectionEnd: 15,
    })
  })
})

describe("toggleLinePrefix", () => {
  test("adds a bullet to the current line from mid-line without dropping text", () => {
    const result = toggleLinePrefix("hello world", 6, 6, "- ")
    expect(result.value).toBe("- hello world")
    expect(result.value.slice(result.selectionStart, result.selectionEnd)).toBe("")
    expect(result.selectionStart).toBe(8)
  })

  test("removes the prefix when the whole line already has it", () => {
    expect(toggleLinePrefix("- hello", 3, 3, "- ").value).toBe("hello")
    expect(toggleLinePrefix("> quoted", 2, 2, "> ").value).toBe("quoted")
  })

  test("prefixes every line touched by a multi-line selection", () => {
    const result = toggleLinePrefix("one\ntwo\nthree", 2, 6, "- ")
    expect(result.value).toBe("- one\n- two\nthree")
  })

  test("leaves blank lines blank", () => {
    expect(toggleLinePrefix("one\n\ntwo", 0, 8, "> ").value).toBe("> one\n\n> two")
  })

  test("changes heading level instead of stacking markers", () => {
    expect(toggleLinePrefix("# Title", 0, 0, "## ").value).toBe("## Title")
    expect(toggleLinePrefix("### Deep", 2, 2, "## ").value).toBe("## Deep")
  })

  test("removes heading when line is already that level", () => {
    expect(toggleLinePrefix("## Title", 3, 3, "## ").value).toBe("Title")
  })

  test("preserves indentation", () => {
    expect(toggleLinePrefix("  indented", 4, 4, "- ").value).toBe("  - indented")
  })

  test("keeps the selection mapped over the edited lines", () => {
    const result = toggleLinePrefix("alpha\nbeta", 1, 8, "- ")
    expect(result.value).toBe("- alpha\n- beta")
    expect(result.selectionStart).toBe(3)
    expect(result.selectionEnd).toBe(12)
  })

  test("does not include the next line when selection ends at its start", () => {
    const result = toggleLinePrefix("one\ntwo", 0, 4, "- ")
    expect(result.value).toBe("- one\ntwo")
  })
})
