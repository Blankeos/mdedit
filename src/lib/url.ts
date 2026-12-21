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
  if (!url.hostname) return null

  // Raw files never need the viewer fragment GitHub/GitLab add for line anchors.
  url.hash = ""

  const parts = url.pathname.split("/").filter(Boolean)

  const providerUrl =
    normalizeGitHubUrl(url, parts) ??
    normalizeGitLabUrl(url, parts) ??
    normalizeBitbucketUrl(url, parts) ??
    normalizeGiteaUrl(url, parts)
  if (providerUrl) return providerUrl

  return url.href
}

export function isUrlLike(value: string): boolean {
  return /^https?:\/\//i.test(value.trim())
}

const GITHUB_HOSTS = new Set(["github.com", "www.github.com"])
const BITBUCKET_HOSTS = new Set(["bitbucket.org", "www.bitbucket.org"])
const GITEA_REF_KINDS = new Set(["branch", "tag", "commit"])

function normalizeGitHubUrl(url: URL, parts: string[]): string | null {
  // github.com/owner/repo/{blob,raw}/ref/path.md -> raw.githubusercontent.com
  if (GITHUB_HOSTS.has(url.hostname)) {
    if (parts.length >= 5 && (parts[2] === "blob" || parts[2] === "raw")) {
      const raw = `https://raw.githubusercontent.com/${parts[0]}/${parts[1]}/${parts
        .slice(3)
        .join("/")}`
      // ?plain=1 only changes GitHub's own viewer; other query params are kept as-is.
      return `${raw}${removeQueryParam(url.search, "plain", "1")}`
    }
    return null
  }

  // Raw GitHub links are already fetchable; just clean GitHub viewer params.
  if (url.hostname === "raw.githubusercontent.com") {
    return `${url.origin}${url.pathname}${removeQueryParam(url.search, "plain", "1")}`
  }

  // gist.github.com/user/id[/raw/file] -> gist.githubusercontent.com/user/id/raw[/file]
  if (url.hostname === "gist.github.com" && parts.length >= 2) {
    if (parts[2] === "raw") {
      return `https://gist.githubusercontent.com/${parts.join("/")}`
    }
    return `https://gist.githubusercontent.com/${parts[0]}/${parts[1]}/raw`
  }

  return null
}

function normalizeGitLabUrl(url: URL, parts: string[]): string | null {
  // GitLab (including self-hosted): /group/project/-/blob/ref/path -> /-/raw/ref/path
  for (let index = 2; index < parts.length - 2; index++) {
    if (parts[index] === "-" && parts[index + 1] === "blob") {
      const rest = parts.slice(index + 2)
      if (rest.length < 2) return null
      const rewritten = [...parts.slice(0, index), "-", "raw", ...rest]
      return `${url.origin}/${rewritten.join("/")}${url.search}`
    }
  }
  return null
}

function normalizeBitbucketUrl(url: URL, parts: string[]): string | null {
  // bitbucket.org/owner/repo/src/ref/path -> /raw/ref/path
  if (!BITBUCKET_HOSTS.has(url.hostname)) return null
  if (parts.length >= 5 && parts[2] === "src") {
    const rewritten = [...parts]
    rewritten[2] = "raw"
    return `${url.origin}/${rewritten.join("/")}${url.search}`
  }
  return null
}

function normalizeGiteaUrl(url: URL, parts: string[]): string | null {
  // Codeberg/Gitea/Forgejo: /owner/repo/src/branch/ref/path -> /raw/branch/ref/path
  if (parts.length >= 6 && parts[2] === "src" && GITEA_REF_KINDS.has(parts[3] ?? "")) {
    const rewritten = [...parts]
    rewritten[2] = "raw"
    return `${url.origin}/${rewritten.join("/")}${url.search}`
  }
  return null
}

/** Drop one query parameter pair while preserving the encoding of every other pair. */
function removeQueryParam(search: string, name: string, value: string): string {
  if (!search || search === "?") return ""
  const kept = search
    .slice(1)
    .split("&")
    .filter((pair) => {
      if (!pair) return false
      const eq = pair.indexOf("=")
      const key = eq === -1 ? pair : pair.slice(0, eq)
      const val = eq === -1 ? "" : pair.slice(eq + 1)
      return !(key === name && val === value)
    })
  return kept.length > 0 ? `?${kept.join("&")}` : ""
}
