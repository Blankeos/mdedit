import { lookup } from "node:dns/promises"
import { isIP } from "node:net"
import { normalizeMarkdownUrl } from "../lib/url"
import { ApiError } from "./lib/error"

export const MAX_BYTES = 1_500_000
export const MAX_REDIRECTS = 5
const TIMEOUT_MS = 8_000
const TOO_LARGE_MESSAGE = "That file is too large to open here (max 1.5 MB)."
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const TEXT_CONTENT_TYPES = new Set([
  "text/plain",
  "text/markdown",
  "text/x-markdown",
  "application/markdown",
  "application/x-markdown",
  "application/octet-stream",
])

export class FetchLinkError extends Error {}

function parseIPv6Groups(addr: string): number[] | null {
  if (isIP(addr) !== 6) return null
  let normalized = addr

  // Expand an embedded IPv4 tail (e.g. ::ffff:127.0.0.1) into two hex groups.
  const lastColon = normalized.lastIndexOf(":")
  const tail = lastColon === -1 ? "" : normalized.slice(lastColon + 1)
  if (tail.includes(".")) {
    const octets = tail.split(".").map(Number)
    if (
      octets.length !== 4 ||
      octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)
    ) {
      return null
    }
    const high = ((octets[0]! << 8) | octets[1]!).toString(16)
    const low = ((octets[2]! << 8) | octets[3]!).toString(16)
    normalized = `${normalized.slice(0, lastColon + 1)}${high}:${low}`
  }

  const halves = normalized.split("::")
  if (halves.length > 2) return null
  const head = halves[0] ? halves[0].split(":") : []
  const tailGroups = halves.length === 2 && halves[1] ? halves[1].split(":") : []

  let groups: string[]
  if (halves.length === 1) {
    if (head.length !== 8) return null
    groups = head
  } else {
    if (head.length + tailGroups.length >= 8) return null
    const fill = 8 - head.length - tailGroups.length
    groups = [...head, ...Array<string>(fill).fill("0"), ...tailGroups]
  }

  const parsed: number[] = []
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null
    parsed.push(Number.parseInt(group, 16))
  }
  return parsed.length === 8 ? parsed : null
}

function isNonPublicIPv4(octets: number[]): boolean {
  const [a, b, c] = octets
  if (a === undefined || b === undefined || c === undefined) return true
  if (a === 0) return true // "this" network / unspecified
  if (a === 10) return true // private
  if (a === 100 && b >= 64 && b <= 127) return true // CGNAT
  if (a === 127) return true // loopback
  if (a === 169 && b === 254) return true // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true // private
  if (a === 192 && b === 0 && c === 0) return true // 192.0.0.0/24 reserved / IETF
  if (a === 192 && b === 0 && c === 2) return true // 192.0.2.0/24 documentation
  if (a === 192 && b === 88 && c === 99) return true // deprecated 6to4 relay
  if (a === 192 && b === 168) return true // private
  if (a === 198 && (b === 18 || b === 19)) return true // benchmarking
  if (a === 198 && b === 51 && c === 100) return true // documentation
  if (a === 203 && b === 0 && c === 113) return true // documentation
  if (a >= 224) return true // multicast + reserved + broadcast
  return false
}

function isNonPublicIPv6(groups: number[]): boolean {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups
  if (
    g0 === undefined ||
    g1 === undefined ||
    g2 === undefined ||
    g3 === undefined ||
    g4 === undefined ||
    g5 === undefined ||
    g6 === undefined ||
    g7 === undefined
  ) {
    return true
  }
  // ::/128 (unspecified) and ::1/128 (loopback)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 <= 1) {
    return true
  }
  // ::ffff:0:0/96 IPv4-mapped addresses (reserved/non-global)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) return true
  // ::/96 deprecated IPv4-compatible addresses
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return true
  // 64:ff9b::/96 NAT64 well-known prefix + 64:ff9b:1::/48 local-use NAT64
  if (g0 === 0x0064 && g1 === 0xff9b) return true
  // 100::/64 discard-only prefix
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true
  // 2001::/23 IETF protocol assignments (Teredo, benchmarking, ORCHID, ...)
  if (g0 === 0x2001 && g1 <= 0x01ff) return true
  // 2001:db8::/32 documentation
  if (g0 === 0x2001 && g1 === 0x0db8) return true
  // 2002::/16 6to4 (deprecated transition range)
  if (g0 === 0x2002) return true
  // 3fff::/20 documentation
  if (g0 === 0x3fff && (g1 & 0xf000) === 0) return true
  // fc00::/7 unique local
  if ((g0 & 0xfe00) === 0xfc00) return true
  // fe80::/10 link-local and fec0::/10 deprecated site-local
  if ((g0 & 0xffc0) === 0xfe80) return true
  if ((g0 & 0xffc0) === 0xfec0) return true
  // ff00::/8 multicast
  if ((g0 & 0xff00) === 0xff00) return true
  // Only 2000::/3 is allocated global unicast; block unknown reserved space.
  if ((g0 & 0xe000) !== 0x2000) return true
  return false
}

/** True for loopback, private, link-local, CGNAT, multicast and other non-public IPs. */
export function isPrivateAddress(ip: string): boolean {
  let addr = ip.trim().toLowerCase()
  if (addr.startsWith("[") && addr.endsWith("]")) addr = addr.slice(1, -1)
  // Strip IPv6 zone index (fe80::1%en0) or IPv4 zone-like suffix.
  const zone = addr.indexOf("%")
  if (zone !== -1) addr = addr.slice(0, zone)

  const family = isIP(addr)
  if (family === 4) {
    return isNonPublicIPv4(addr.split(".").map(Number))
  }
  if (family === 6) {
    const groups = parseIPv6Groups(addr)
    return groups ? isNonPublicIPv6(groups) : true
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
  if (!url.hostname) {
    throw new FetchLinkError("Enter a valid http(s) link.")
  }
  return url
}

async function assertPublicHost(url: URL): Promise<void> {
  const rawHostname = url.hostname.replace(/^\[|\]$/g, "")
  const hostNoZone = rawHostname.split("%")[0] ?? ""
  const hostname = hostNoZone.replace(/\.+$/, "")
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

function mediaType(contentType: string | null): string {
  return contentType?.split(";")[0]?.trim().toLowerCase() ?? ""
}

/** True for markdown/plain-text/octet-stream responses (or a missing header). */
export function looksLikeText(contentType: string | null): boolean {
  if (contentType === null) return true
  const type = mediaType(contentType)
  if (!type) return true
  return TEXT_CONTENT_TYPES.has(type)
}

function assertTextContentType(contentType: string | null): void {
  if (looksLikeText(contentType)) return
  const type = mediaType(contentType)
  if (type === "text/html" || type === "application/xhtml+xml") {
    throw new FetchLinkError(
      "That link is a web page, not a markdown or text file. Try a raw file link (or a GitHub file link)."
    )
  }
  throw new FetchLinkError(
    "That link isn't a markdown or text file. Try a raw file link (or a GitHub file link)."
  )
}

function charsetFromContentType(contentType: string | null): string | null {
  if (!contentType) return null
  const match = /;\s*charset\s*=\s*(?:"([^"]+)"|'([^']+)'|([^;\s]+))/i.exec(contentType)
  const charset = (match?.[1] ?? match?.[2] ?? match?.[3] ?? "").trim().toLowerCase()
  return charset || null
}

/** Decode response bytes using a BOM when present, otherwise the declared charset. */
export function decodeText(bytes: Uint8Array, contentType: string | null): string {
  let encoding = charsetFromContentType(contentType) ?? "utf-8"
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    encoding = "utf-8"
  } else if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    encoding = "utf-16le"
  } else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    encoding = "utf-16be"
  }

  let decoder: TextDecoder
  try {
    decoder = new TextDecoder(encoding)
  } catch {
    decoder = new TextDecoder("utf-8")
  }
  return decoder.decode(bytes).replace(/^\uFEFF/, "")
}

function errorName(error: unknown): string {
  if (error && typeof error === "object" && "name" in error) {
    return String((error as { name: unknown }).name)
  }
  return ""
}

function isTimeoutError(error: unknown): boolean {
  const name = errorName(error)
  return name === "TimeoutError" || name === "AbortError"
}

async function discardBody(res: Response): Promise<void> {
  try {
    await res.body?.cancel()
  } catch {
    // Ignore cancellation errors; we are already failing the request.
  }
}

async function readLimitedText(res: Response, contentType: string | null): Promise<string> {
  const lengthHeader = res.headers.get("content-length")?.trim() ?? ""
  if (/^\d+$/.test(lengthHeader) && Number(lengthHeader) > MAX_BYTES) {
    await discardBody(res)
    throw new FetchLinkError(TOO_LARGE_MESSAGE)
  }

  if (!res.body) {
    let buffer: ArrayBuffer
    try {
      buffer = await res.arrayBuffer()
    } catch (error) {
      if (isTimeoutError(error)) throw new FetchLinkError("That link took too long to answer.")
      throw new FetchLinkError("That link stopped responding before the file finished.")
    }
    const bytes = new Uint8Array(buffer)
    if (bytes.byteLength > MAX_BYTES) throw new FetchLinkError(TOO_LARGE_MESSAGE)
    return decodeText(bytes, contentType)
  }

  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > MAX_BYTES) {
        await reader.cancel().catch(() => {})
        throw new FetchLinkError(TOO_LARGE_MESSAGE)
      }
      chunks.push(value)
    }
  } catch (error) {
    if (error instanceof FetchLinkError) throw error
    await reader.cancel().catch(() => {})
    if (isTimeoutError(error)) throw new FetchLinkError("That link took too long to answer.")
    throw new FetchLinkError("That link stopped responding before the file finished.")
  }

  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return decodeText(bytes, contentType)
}

/** Friendly message for a non-redirect HTTP error status. */
export function statusErrorMessage(status: number): string {
  if (status === 401) return "That link needs sign-in to open."
  if (status === 403) return "That link is private or can't be accessed."
  if (status === 404) return "That file wasn't found. Check the link and try again."
  if (status === 410) return "That link is gone. Check the link and try again."
  if (status === 429) return "That site is rate-limiting requests. Try again shortly."
  if (status >= 500 && status <= 599) {
    return `That site is having trouble right now (HTTP ${status}). Try again later.`
  }
  if (status >= 300 && status < 400) {
    return `That link returned an unexpected redirect (HTTP ${status}).`
  }
  return `That link couldn't be opened (HTTP ${status}).`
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
      if (isTimeoutError(error)) {
        throw new FetchLinkError("That link took too long to answer.")
      }
      throw new FetchLinkError("Couldn't reach that link. Check the URL and try again.")
    }

    if (REDIRECT_STATUSES.has(res.status)) {
      const location = res.headers.get("location")
      if (!location) {
        await discardBody(res)
        throw new FetchLinkError("That link redirected somewhere invalid.")
      }
      if (hop === MAX_REDIRECTS) {
        await discardBody(res)
        throw new FetchLinkError("That link redirected too many times.")
      }
      let next: URL
      try {
        next = validateUrlShape(new URL(location, current).href)
      } catch {
        await discardBody(res)
        throw new FetchLinkError("That link redirected somewhere invalid.")
      }
      await discardBody(res)
      current = next
      continue
    }

    if (!res.ok) {
      await discardBody(res)
      throw new FetchLinkError(statusErrorMessage(res.status))
    }

    const contentType = res.headers.get("content-type")
    if (!looksLikeText(contentType)) {
      await discardBody(res)
      assertTextContentType(contentType)
    }

    const content = await readLimitedText(res, contentType)
    return { content, url: current.href }
  }

  throw new FetchLinkError("That link redirected too many times.")
}

export function linkError(failure: unknown) {
  if (failure instanceof FetchLinkError) return ApiError.BadRequest(failure.message)
  return failure
}
