import { describe, expect, test } from "bun:test"
import { isUrlLike, normalizeMarkdownUrl } from "../src/lib/url"
import { isPrivateAddress } from "../src/server/fetch-url"

describe("normalizeMarkdownUrl", () => {
  test("turns GitHub blob and raw links into raw links", () => {
    expect(normalizeMarkdownUrl("https://github.com/Blankeos/mdedit/blob/main/README.md")).toBe(
      "https://raw.githubusercontent.com/Blankeos/mdedit/main/README.md"
    )
    expect(normalizeMarkdownUrl("https://github.com/Blankeos/mdedit/raw/main/docs/guide.md")).toBe(
      "https://raw.githubusercontent.com/Blankeos/mdedit/main/docs/guide.md"
    )
    expect(normalizeMarkdownUrl("https://www.github.com/o/r/blob/main/a.md")).toBe(
      "https://raw.githubusercontent.com/o/r/main/a.md"
    )
    expect(normalizeMarkdownUrl("HTTPS://GITHUB.COM/o/r/raw/main/a.md")).toBe(
      "https://raw.githubusercontent.com/o/r/main/a.md"
    )
  })

  test("cleans GitHub viewer queries and fragments while keeping meaningful params", () => {
    expect(normalizeMarkdownUrl("https://github.com/o/r/blob/main/docs/a.md?plain=1")).toBe(
      "https://raw.githubusercontent.com/o/r/main/docs/a.md"
    )
    expect(normalizeMarkdownUrl("https://github.com/o/r/blob/main/docs/a.md?plain=1#L10-L20")).toBe(
      "https://raw.githubusercontent.com/o/r/main/docs/a.md"
    )
    expect(normalizeMarkdownUrl("https://github.com/o/r/raw/main/docs/a.md?plain=1")).toBe(
      "https://raw.githubusercontent.com/o/r/main/docs/a.md"
    )
    expect(
      normalizeMarkdownUrl("https://github.com/o/r/blob/main/docs/a.md?plain=1&token=abc%20def")
    ).toBe("https://raw.githubusercontent.com/o/r/main/docs/a.md?token=abc%20def")
    expect(
      normalizeMarkdownUrl("https://github.com/o/r/blob/main/a.md?plain=0&plain=1#readme")
    ).toBe("https://raw.githubusercontent.com/o/r/main/a.md?plain=0")
  })

  test("cleans raw.githubusercontent.com viewer queries and keeps real query params", () => {
    expect(normalizeMarkdownUrl("https://raw.githubusercontent.com/o/r/main/a.md?plain=1#L2")).toBe(
      "https://raw.githubusercontent.com/o/r/main/a.md"
    )
    expect(normalizeMarkdownUrl("https://raw.githubusercontent.com/o/r/main/a.md?token=abc")).toBe(
      "https://raw.githubusercontent.com/o/r/main/a.md?token=abc"
    )
  })

  test("leaves non-file GitHub links alone (minus fragments)", () => {
    expect(normalizeMarkdownUrl("https://github.com/o/r#readme")).toBe("https://github.com/o/r")
    expect(normalizeMarkdownUrl("https://github.com/o/r/blob/main")).toBe(
      "https://github.com/o/r/blob/main"
    )
  })

  test("turns Gist links into raw links", () => {
    expect(normalizeMarkdownUrl("https://gist.github.com/user/abc123")).toBe(
      "https://gist.githubusercontent.com/user/abc123/raw"
    )
    expect(normalizeMarkdownUrl("https://gist.github.com/user/abc123/raw/notes.md")).toBe(
      "https://gist.githubusercontent.com/user/abc123/raw/notes.md"
    )
    expect(normalizeMarkdownUrl("https://gist.github.com/user/abc123#file-notes-md")).toBe(
      "https://gist.githubusercontent.com/user/abc123/raw"
    )
    expect(normalizeMarkdownUrl("https://gist.github.com/user/abc123/raw/notes.md#L2")).toBe(
      "https://gist.githubusercontent.com/user/abc123/raw/notes.md"
    )
  })

  test("turns GitLab blob links into raw links", () => {
    expect(normalizeMarkdownUrl("https://gitlab.com/group/project/-/blob/main/README.md")).toBe(
      "https://gitlab.com/group/project/-/raw/main/README.md"
    )
    expect(
      normalizeMarkdownUrl(
        "https://gitlab.com/group/sub/project/-/blob/main/docs/a.md?ref_type=heads#L3"
      )
    ).toBe("https://gitlab.com/group/sub/project/-/raw/main/docs/a.md?ref_type=heads")
    expect(normalizeMarkdownUrl("HTTPS://GITLAB.COM/group/project/-/blob/main/a.md")).toBe(
      "https://gitlab.com/group/project/-/raw/main/a.md"
    )
    expect(normalizeMarkdownUrl("https://gitlab.com/group/project/-/raw/main/README.md#L1")).toBe(
      "https://gitlab.com/group/project/-/raw/main/README.md"
    )
    expect(normalizeMarkdownUrl("https://gitlab.com/group/project/-/blob/main")).toBe(
      "https://gitlab.com/group/project/-/blob/main"
    )
  })

  test("turns Bitbucket source links into raw links", () => {
    expect(normalizeMarkdownUrl("https://bitbucket.org/owner/repo/src/main/README.md")).toBe(
      "https://bitbucket.org/owner/repo/raw/main/README.md"
    )
    expect(
      normalizeMarkdownUrl(
        "https://bitbucket.org/owner/repo/src/feature/ref/docs/a.md?at=main#frag"
      )
    ).toBe("https://bitbucket.org/owner/repo/raw/feature/ref/docs/a.md?at=main")
    expect(normalizeMarkdownUrl("https://bitbucket.org/owner/repo/src/main")).toBe(
      "https://bitbucket.org/owner/repo/src/main"
    )
  })

  test("turns Codeberg/Gitea branch links into raw links", () => {
    expect(normalizeMarkdownUrl("https://codeberg.org/owner/repo/src/branch/main/README.md")).toBe(
      "https://codeberg.org/owner/repo/raw/branch/main/README.md"
    )
    expect(
      normalizeMarkdownUrl("https://codeberg.org/owner/repo/src/branch/main/docs/a.md?x=1#L4")
    ).toBe("https://codeberg.org/owner/repo/raw/branch/main/docs/a.md?x=1")
    expect(normalizeMarkdownUrl("https://gitea.com/owner/repo/src/tag/v1.0/README.md")).toBe(
      "https://gitea.com/owner/repo/raw/tag/v1.0/README.md"
    )
    expect(normalizeMarkdownUrl("https://gitea.com/owner/repo/src/commit/abc123/README.md")).toBe(
      "https://gitea.com/owner/repo/raw/commit/abc123/README.md"
    )
    expect(normalizeMarkdownUrl("https://codeberg.org/owner/repo/src/branch/main")).toBe(
      "https://codeberg.org/owner/repo/src/branch/main"
    )
  })

  test("trims, lowercases hosts and strips fragments from plain http(s) links", () => {
    expect(normalizeMarkdownUrl("  https://example.com/notes.md?x=1#heading  ")).toBe(
      "https://example.com/notes.md?x=1"
    )
    expect(normalizeMarkdownUrl("HTTPS://EXAMPLE.COM/Notes.md#top")).toBe(
      "https://example.com/Notes.md"
    )
    expect(normalizeMarkdownUrl("http://example.com/notes.md")).toBe("http://example.com/notes.md")
  })

  test("rejects non-http(s) and malformed links", () => {
    for (const value of [
      "",
      "   ",
      "not a link",
      "javascript:alert(1)",
      "data:text/plain,hello",
      "file:///etc/passwd",
      "ftp://example.com/a.md",
      "//example.com/a.md",
      "https://",
      "http://",
      "https://exa mple.com/a.md",
    ]) {
      expect(normalizeMarkdownUrl(value)).toBeNull()
    }
  })
})

describe("isUrlLike", () => {
  test("detects http(s) links only", () => {
    expect(isUrlLike(" https://example.com ")).toBe(true)
    expect(isUrlLike("HTTP://example.com")).toBe(true)
    expect(isUrlLike("javascript:alert(1)")).toBe(false)
    expect(isUrlLike("not a link")).toBe(false)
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
