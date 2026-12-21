/** Turn links people actually share into a fetchable raw-text URL. */
export function normalizeMarkdownUrl(input: string): string | null {
  const trimmed = input.trim()
  if (!/^https?:\/\//i.test(trimmed)) return null
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return null
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null

  const parts = url.pathname.split("/").filter(Boolean)

  // github.com/owner/repo/blob/ref/path.md -> raw.githubusercontent.com
  if (url.hostname === "www.github.com" || url.hostname === "github.com") {
    if (parts.length >= 5 && (parts[2] === "blob" || parts[2] === "raw")) {
      const raw = `https://raw.githubusercontent.com/${parts[0]}/${parts[1]}/${parts
        .slice(3)
        .join("/")}`
      return url.search ? `${raw}${url.search}` : raw
    }
  }

  // gist.github.com/user/id[/raw/file] -> gist.githubusercontent.com/user/id/raw[/file]
  if (url.hostname === "gist.github.com") {
    if (parts.length >= 2) {
      if (parts[2] === "raw") {
        return `https://gist.githubusercontent.com/${parts.join("/")}`
      }
      return `https://gist.githubusercontent.com/${parts[0]}/${parts[1]}/raw`
    }
  }

  return url.href
}

export function isUrlLike(value: string): boolean {
  return /^https?:\/\//i.test(value.trim())
}
