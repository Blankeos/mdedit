import { lookup } from "node:dns/promises"
import { isIP } from "node:net"
import { normalizeMarkdownUrl } from "../lib/url"
import { ApiError } from "./lib/error"

const MAX_BYTES = 1_500_000
const MAX_REDIRECTS = 5
const TIMEOUT_MS = 8_000

export class FetchLinkError extends Error {}

/** True for loopback, private, link-local, CGNAT, multicast and other non-public IPs. */
export function isPrivateAddress(ip: string): boolean {
  let addr = ip.trim().toLowerCase()
  if (addr.startsWith("[") && addr.endsWith("]")) addr = addr.slice(1, -1)
  if (addr.startsWith("::ffff:")) addr = addr.slice(7)
  // Strip IPv6 zone index (fe80::1%en0)
  const zone = addr.indexOf("%")
  if (zone !== -1) addr = addr.slice(0, zone)

  if (isIP(addr) === 4) {
    const [a, b, c] = addr.split(".").map(Number)
    if (a === 0) return true // "this" network / unspecified
    if (a === 10) return true // private
    if (a === 127) return true // loopback
    if (a === 100 && b >= 64 && b <= 127) return true // CGNAT
    if (a === 169 && b === 254) return true // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true // private
    if (a === 192 && b === 168) return true // private
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true // reserved / test-nets
    if (a === 198 && (b === 18 || b === 19)) return true // benchmarking
    if (a === 198 && b === 51 && c === 100) return true // documentation
    if (a === 203 && b === 0 && c === 113) return true // documentation
    if (a >= 224) return true // multicast + reserved + broadcast
    return false
  }

  if (isIP(addr) === 6) {
    if (addr === "::" || addr === "::1") return true
    const first = parseInt(addr.split(":")[0] || "0", 16)
    if (Number.isNaN(first)) return true
    if ((first & 0xfe00) === 0xfc00) return true // unique local fc00::/7
    if ((first & 0xffc0) === 0xfe80) return true // link-local fe80::/10
    if ((first & 0xff00) === 0xff00) return true // multicast
    if (first === 0x0064 && addr.startsWith("64:ff9b:")) return true // NAT64 well-known
    return false
  }

  return true
}

function validateUrlShape(raw: string): URL {
  const normalized = normalizeMarkdownUrl(raw)
  if (!normalized) throw new FetchLinkError("Enter a valid http(s) link.")
  let url: URL
  try {
    url = new URL(normalized)
  } catch {
    throw new FetchLinkError("Enter a valid http(s) link.")
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new FetchLinkError("Only http and https links work.")
  }
  if (url.username || url.password) {
    throw new FetchLinkError("Links with credentials in them aren't supported.")
  }
  if (url.port && url.port !== "80" && url.port !== "443") {
    throw new FetchLinkError("Only standard http/https ports are supported.")
  }
  return url
}

async function assertPublicHost(url: URL): Promise<void> {
  const hostname = url.hostname.replace(/^\[|\]$/g, "")
  if (!hostname) throw new FetchLinkError("Enter a valid http(s) link.")
  if (hostname === "localhost" || hostname.endsWith(".localhost")) {
    throw new FetchLinkError("That address is private and can't be opened.")
  }
  let addresses: { address: string }[]
  if (isIP(hostname)) {
    addresses = [{ address: hostname }]
  } else {
    try {
      addresses = await lookup(hostname, { all: true, verbatim: true })
    } catch {
      throw new FetchLinkError("Couldn't find that host. Check the link and try again.")
    }
  }
  if (addresses.length === 0) {
    throw new FetchLinkError("Couldn't find that host. Check the link and try again.")
  }
  if (addresses.some((entry) => isPrivateAddress(entry.address))) {
    throw new FetchLinkError("That address is private and can't be opened.")
  }
}

function looksLikeText(contentType: string | null): boolean {
  if (!contentType) return true
  const type = contentType.split(";")[0]?.trim().toLowerCase() ?? ""
  if (type === "text/plain" || type === "text/markdown" || type === "text/x-markdown") {
    return true
  }
  if (type === "application/octet-stream" || type === "application/x-markdown") return true
  return false
}

async function readLimitedText(res: Response): Promise<string> {
  const length = Number(res.headers.get("content-length") ?? "")
  if (Number.isFinite(length) && length > MAX_BYTES) {
    throw new FetchLinkError("That file is too large to open here (max 1.5 MB).")
  }
  if (!res.body) {
    const text = await res.text()
    if (text.length > MAX_BYTES) {
      throw new FetchLinkError("That file is too large to open here (max 1.5 MB).")
    }
    return text
  }
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    total += value.byteLength
    if (total > MAX_BYTES) {
      await reader.cancel().catch(() => {})
      throw new FetchLinkError("That file is too large to open here (max 1.5 MB).")
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder("utf-8").decode(bytes)
}

export async function fetchMarkdownFromLink(rawInput: string): Promise<{
  content: string
  url: string
}> {
  let current = validateUrlShape(rawInput)

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicHost(current)

    let res: Response
    try {
      res = await fetch(current, {
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          accept: "text/markdown, text/plain;q=0.9, */*;q=0.5",
          "user-agent": "mdedit/1.0 (markdown link preview)",
        },
      })
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") {
        throw new FetchLinkError("That link took too long to answer.")
      }
      throw new FetchLinkError("Couldn't reach that link. Check the URL and try again.")
    }

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get("location")
      if (!location || hop === MAX_REDIRECTS) {
        throw new FetchLinkError("That link redirected too many times.")
      }
      try {
        current = validateUrlShape(new URL(location, current).href)
      } catch {
        throw new FetchLinkError("That link redirected somewhere invalid.")
      }
      continue
    }

    if (!res.ok) {
      throw new FetchLinkError(`That link answered ${res.status}.`)
    }

    if (!looksLikeText(res.headers.get("content-type"))) {
      throw new FetchLinkError(
        "That link isn't a markdown or text file. Try a raw file link (or a GitHub file link)."
      )
    }

    const content = (await readLimitedText(res)).replace(/^\uFEFF/, "")
    return { content, url: current.href }
  }

  throw new FetchLinkError("That link redirected too many times.")
}

export function linkError(failure: unknown) {
  if (failure instanceof FetchLinkError) return ApiError.BadRequest(failure.message)
  return failure
}
