import { describe, expect, test } from "bun:test"
import { findMatches, nextMatch, replaceAllMatches, replaceMatch } from "../src/lib/search"

describe("findMatches", () => {
  test("finds case-insensitive literal matches in order", () => {
    expect(findMatches("Hello hello HELLO", "hello")).toEqual([
      { start: 0, end: 5 },
      { start: 6, end: 11 },
      { start: 12, end: 17 },
    ])
  })

  test("supports case-sensitive matching", () => {
    expect(findMatches("Hello hello", "hello", { caseSensitive: true })).toEqual([
      { start: 6, end: 11 },
    ])
  })

  test("treats regex metacharacters literally", () => {
    expect(findMatches("a.b axb a.b", "a.b")).toEqual([
      { start: 0, end: 3 },
      { start: 8, end: 11 },
    ])
  })

  test("matches whole words only when requested", () => {
    expect(findMatches("cat catalog cat", "cat", { wholeWord: true })).toEqual([
      { start: 0, end: 3 },
      { start: 12, end: 15 },
    ])
  })

  test("returns empty for an empty query", () => {
    expect(findMatches("anything", "")).toEqual([])
  })
})

describe("nextMatch", () => {
  const matches = [
    { start: 0, end: 3 },
    { start: 10, end: 13 },
    { start: 20, end: 23 },
  ]

  test("selects the next match at or after index and wraps", () => {
    expect(nextMatch(matches, 0)).toBe(0)
    expect(nextMatch(matches, 1)).toBe(1)
    expect(nextMatch(matches, 14)).toBe(2)
    expect(nextMatch(matches, 99)).toBe(0)
  })

  test("selects the previous match and wraps", () => {
    expect(nextMatch(matches, 20, "prev")).toBe(1)
    expect(nextMatch(matches, 1, "prev")).toBe(0)
    expect(nextMatch(matches, 0, "prev")).toBe(2)
  })

  test("returns -1 for no matches", () => {
    expect(nextMatch([], 0)).toBe(-1)
  })
})

describe("replaceMatch", () => {
  test("replaces the next match and returns the new cursor", () => {
    const result = replaceMatch("one two one", "one", "1", {}, 1)
    expect(result).toEqual({
      value: "one two 1",
      match: { start: 8, end: 11 },
      nextIndex: 9,
    })
  })

  test("wraps around to the first match", () => {
    expect(replaceMatch("one two one", "one", "1", {}, 9)?.value).toBe("1 two one")
  })

  test("returns null when nothing matches", () => {
    expect(replaceMatch("one", "two", "x")).toBeNull()
  })
})

describe("replaceAllMatches", () => {
  test("replaces every match and reports the count", () => {
    expect(replaceAllMatches("aA a", "a", "b")).toEqual({ value: "bb b", count: 3 })
    expect(replaceAllMatches("aA a", "a", "b", { caseSensitive: true })).toEqual({
      value: "bA b",
      count: 2,
    })
  })

  test("returns the original text when nothing matches", () => {
    expect(replaceAllMatches("abc", "z", "x")).toEqual({ value: "abc", count: 0 })
  })
})
