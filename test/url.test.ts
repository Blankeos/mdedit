import { describe, expect, test } from "bun:test"
import { normalizeMarkdownUrl } from "../src/lib/url"
import { isPrivateAddress } from "../src/server/fetch-url"

describe("normalizeMarkdownUrl", () => {
  test("turns GitHub blob links into raw links", () => {
    expect(normalizeMarkdownUrl("https://github.com/Blankeos/mdedit/blob/main/README.md")).toBe(
      "https://raw.githubusercontent.com/Blankeos/mdedit/main/README.md"
    )
  })

  test("keeps query strings on GitHub blob links", () => {
    expect(normalizeMarkdownUrl("https://github.com/o/r/blob/main/docs/a.md?plain=1")).toBe(
      "https://raw.githubusercontent.com/o/r/main/docs/a.md?plain=1"
    )
  })

  test("turns Gist links into raw links", () => {
    expect(normalizeMarkdownUrl("https://gist.github.com/user/abc123")).toBe(
      "https://gist.githubusercontent.com/user/abc123/raw"
    )
    expect(normalizeMarkdownUrl("https://gist.github.com/user/abc123/raw/notes.md")).toBe(
      "https://gist.githubusercontent.com/user/abc123/raw/notes.md"
    )
  })

  test("keeps ordinary http(s) links and rejects everything else", () => {
    expect(normalizeMarkdownUrl("https://example.com/notes.md")).toBe(
      "https://example.com/notes.md"
    )
    expect(normalizeMarkdownUrl("http://example.com/notes.md")).toBe("http://example.com/notes.md")
    expect(normalizeMarkdownUrl("javascript:alert(1)")).toBeNull()
    expect(normalizeMarkdownUrl("not a link")).toBeNull()
    expect(normalizeMarkdownUrl("")).toBeNull()
  })
})

describe("isPrivateAddress", () => {
  test.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.0.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "::",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "[::1]",
  ])("blocks private/reserved address %s", (ip) => {
    expect(isPrivateAddress(ip)).toBe(true)
  })

  test.each([
    "8.8.8.8",
    "1.1.1.1",
    "172.15.0.1",
    "172.32.0.1",
    "2606:4700:4700::1111",
  ])("allows public address %s", (ip) => {
    expect(isPrivateAddress(ip)).toBe(false)
  })
})
