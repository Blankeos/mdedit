import { afterEach, describe, expect, test } from "bun:test"
import { HTTPException } from "hono/http-exception"
import {
  decodeText,
  FetchLinkError,
  fetchMarkdownFromLink,
  linkError,
  looksLikeText,
  MAX_BYTES,
  MAX_REDIRECTS,
  statusErrorMessage,
} from "../src/server/fetch-url"

const realFetch = globalThis.fetch
const PUBLIC_URL = "https://93.184.216.34/notes.md"

type FetchCall = { url: string; init?: RequestInit }
let fetchCalls: FetchCall[] = []

function mockFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>
): void {
  fetchCalls = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    fetchCalls.push({ url, init })
    return await handler(url, init)
  }) as typeof fetch
}

function textResponse(body: string, contentType = "text/plain; charset=utf-8"): Response {
  return new Response(body, { status: 200, headers: { "content-type": contentType } })
}

function bytesResponse(bytes: Uint8Array<ArrayBuffer>, contentType: string): Response {
  return new Response(bytes, { status: 200, headers: { "content-type": contentType } })
}

function chunkedResponse(totalBytes: number): Response {
  const chunkSize = 100_000
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let sent = 0
      while (sent < totalBytes) {
        const size = Math.min(chunkSize, totalBytes - sent)
        controller.enqueue(new Uint8Array(size).fill(97))
        sent += size
      }
      controller.close()
    },
  })
  return new Response(stream, { status: 200, headers: { "content-type": "text/plain" } })
}

async function failureFor(input: string): Promise<FetchLinkError> {
  try {
    await fetchMarkdownFromLink(input)
  } catch (error) {
    expect(error).toBeInstanceOf(FetchLinkError)
    return error as FetchLinkError
  }
  throw new Error(`Expected fetchMarkdownFromLink(${JSON.stringify(input)}) to fail`)
}

afterEach(() => {
  globalThis.fetch = realFetch
  fetchCalls = []
})

describe("fetchMarkdownFromLink success paths", () => {
  test("fetches markdown text with a manually-redirected request and strips fragments", async () => {
    mockFetch(() => textResponse("# Hello\n"))

    const result = await fetchMarkdownFromLink(`  HTTPS://93.184.216.34/notes.md#section  `)

    expect(result).toEqual({ content: "# Hello\n", url: PUBLIC_URL })
    expect(fetchCalls).toHaveLength(1)
    expect(fetchCalls[0]?.url).toBe(PUBLIC_URL)
    expect(fetchCalls[0]?.init?.redirect).toBe("manual")
    const headers = fetchCalls[0]?.init?.headers as Record<string, string>
    expect(headers.accept).toContain("text/markdown")
    expect(headers.accept).toContain("text/plain")
  })

  test.each([
    "text/plain",
    "text/plain; charset=utf-8",
    "text/markdown",
    "text/x-markdown",
    "application/markdown",
    "application/x-markdown",
    "application/octet-stream",
    "TEXT/PLAIN; CHARSET=UTF-8",
  ])("accepts content type %s", async (contentType) => {
    mockFetch(() => textResponse("ok", contentType))
    const result = await fetchMarkdownFromLink(PUBLIC_URL)
    expect(result.content).toBe("ok")
  })

  test("accepts responses with no content-type header", async () => {
    mockFetch(() => {
      const res = textResponse("ok")
      res.headers.delete("content-type")
      return res
    })
    const result = await fetchMarkdownFromLink(PUBLIC_URL)
    expect(result.content).toBe("ok")
  })

  test("accepts an empty 204 response", async () => {
    mockFetch(() => new Response(null, { status: 204 }))
    const result = await fetchMarkdownFromLink(PUBLIC_URL)
    expect(result.content).toBe("")
  })

  test("returns the final URL after redirects", async () => {
    const responses = [
      new Response(null, { status: 302, headers: { location: "/raw/first.md" } }),
      new Response(null, { status: 301, headers: { location: "https://8.8.8.8/final.md" } }),
      textResponse("final content"),
    ]
    let index = 0
    mockFetch(() => responses[index++] ?? textResponse("unexpected"))

    const result = await fetchMarkdownFromLink(PUBLIC_URL)

    expect(result).toEqual({ content: "final content", url: "https://8.8.8.8/final.md" })
    expect(fetchCalls.map((call) => call.url)).toEqual([
      PUBLIC_URL,
      "https://93.184.216.34/raw/first.md",
      "https://8.8.8.8/final.md",
    ])
  })

  test("allows exactly the maximum number of redirects", async () => {
    let index = 0
    mockFetch(() => {
      index++
      if (index <= MAX_REDIRECTS) {
        return new Response(null, { status: 307, headers: { location: `/hop-${index}.md` } })
      }
      return textResponse("arrived")
    })

    const result = await fetchMarkdownFromLink(PUBLIC_URL)

    expect(result.content).toBe("arrived")
    expect(fetchCalls).toHaveLength(MAX_REDIRECTS + 1)
  })
})

describe("fetchMarkdownFromLink response decoding", () => {
  test("decodes the charset declared in content-type", async () => {
    mockFetch(() =>
      bytesResponse(new Uint8Array([0x63, 0x61, 0x66, 0xe9]), "text/plain; charset=iso-8859-1")
    )
    const result = await fetchMarkdownFromLink(PUBLIC_URL)
    expect(result.content).toBe("café")
  })

  test("strips a UTF-8 BOM from response bytes", async () => {
    mockFetch(() =>
      bytesResponse(
        new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x65, 0x6c, 0x6c, 0x6f]),
        "text/plain; charset=utf-8"
      )
    )
    const result = await fetchMarkdownFromLink(PUBLIC_URL)
    expect(result.content).toBe("hello")
  })

  test("BOM sniffing overrides the declared charset", async () => {
    mockFetch(() =>
      bytesResponse(
        new Uint8Array([0xff, 0xfe, 0x68, 0x00, 0x69, 0x00]),
        "text/plain; charset=utf-8"
      )
    )
    const result = await fetchMarkdownFromLink(PUBLIC_URL)
    expect(result.content).toBe("hi")
  })

  test("decodeText handles UTF-16 BOMs, quoted charsets, and unknown charsets", () => {
    const enc = (value: string) => new TextEncoder().encode(value)
    expect(decodeText(enc("plain"), null)).toBe("plain")
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69]), "text/plain")).toBe("hi")
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x68, 0x00]), null)).toBe("h")
    expect(decodeText(new Uint8Array([0xfe, 0xff, 0x00, 0x68]), null)).toBe("h")
    expect(
      decodeText(new Uint8Array([0x68, 0x00, 0x69, 0x00]), "text/plain; charset=utf-16le")
    ).toBe("hi")
    expect(
      decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]), 'text/plain; charset="iso-8859-1"')
    ).toBe("café")
    expect(
      decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]), "text/plain; charset=not-real")
    ).toBe("caf\ufffd")
  })
})

describe("fetchMarkdownFromLink content and size limits", () => {
  test("rejects HTML pages with a clear message and cancels the body", async () => {
    let canceled = false
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("<html><body>hi</body></html>"))
      },
      cancel() {
        canceled = true
      },
    })
    mockFetch(
      () => new Response(stream, { headers: { "content-type": "text/html; charset=utf-8" } })
    )

    const error = await failureFor(PUBLIC_URL)

    expect(error.message).toContain("web page")
    expect(canceled).toBe(true)
  })

  test.each([
    "text/html; charset=utf-8",
    "application/xhtml+xml",
  ])("rejects HTML web pages (%s) with a clear message", async (contentType) => {
    mockFetch(() => textResponse("<html></html>", contentType))
    const error = await failureFor(PUBLIC_URL)
    expect(error.message).toContain("web page")
    expect(error.message).toContain("raw file link")
  })

  test.each([
    "application/json",
    "application/pdf",
    "image/png",
  ])("rejects non-text content type %s", async (contentType) => {
    mockFetch(() => textResponse("{}", contentType))
    const error = await failureFor(PUBLIC_URL)
    expect(error.message).toContain("isn't a markdown or text file")
  })

  test("looksLikeText accepts text markdown/plain, octet-stream and empty headers only", () => {
    expect(looksLikeText(null)).toBe(true)
    expect(looksLikeText("")).toBe(true)
    expect(looksLikeText("text/plain; charset=utf-8")).toBe(true)
    expect(looksLikeText("text/markdown")).toBe(true)
    expect(looksLikeText("application/octet-stream")).toBe(true)
    expect(looksLikeText("text/html")).toBe(false)
    expect(looksLikeText("application/json")).toBe(false)
  })

  test("rejects a declared content-length over the limit", async () => {
    mockFetch(
      () =>
        new Response("small", {
          headers: {
            "content-type": "text/plain",
            "content-length": String(MAX_BYTES + 1),
          },
        })
    )
    const error = await failureFor(PUBLIC_URL)
    expect(error.message).toBe("That file is too large to open here (max 1.5 MB).")
    expect(fetchCalls).toHaveLength(1)
  })

  test("rejects a streamed body over the limit without trusting content-length", async () => {
    mockFetch(() => chunkedResponse(MAX_BYTES + 1))
    const error = await failureFor(PUBLIC_URL)
    expect(error.message).toBe("That file is too large to open here (max 1.5 MB).")
  })

  test("accepts a streamed body exactly at the limit", async () => {
    mockFetch(() => chunkedResponse(MAX_BYTES))
    const result = await fetchMarkdownFromLink(PUBLIC_URL)
    expect(result.content.length).toBe(MAX_BYTES)
  })

  test("ignores a malformed content-length header", async () => {
    mockFetch(
      () =>
        new Response("ok", {
          headers: { "content-type": "text/plain", "content-length": "not-a-number" },
        })
    )
    const result = await fetchMarkdownFromLink(PUBLIC_URL)
    expect(result.content).toBe("ok")
  })
})

describe("fetchMarkdownFromLink HTTP errors", () => {
  test.each([
    [401, "needs sign-in"],
    [403, "private"],
    [404, "wasn't found"],
    [410, "gone"],
    [429, "rate-limiting"],
    [500, "having trouble right now (HTTP 500)"],
    [503, "having trouble right now (HTTP 503)"],
    [418, "couldn't be opened (HTTP 418)"],
  ])("maps status %i to a friendly message", async (status, expected) => {
    mockFetch(() => new Response(null, { status }))
    const error = await failureFor(PUBLIC_URL)
    expect(error.message).toContain(expected)
    expect(error.message).toBe(statusErrorMessage(status))
  })

  test("maps an unexpected 3xx status", () => {
    expect(statusErrorMessage(304)).toContain("unexpected redirect (HTTP 304)")
  })

  test("cancels error response bodies", async () => {
    let canceled = false
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]))
      },
      cancel() {
        canceled = true
      },
    })
    mockFetch(() => new Response(stream, { status: 404 }))
    await failureFor(PUBLIC_URL)
    expect(canceled).toBe(true)
  })
})

describe("fetchMarkdownFromLink network, timeout and redirect safety", () => {
  test("reports a timeout before headers", async () => {
    mockFetch(() => {
      throw new DOMException("The operation timed out.", "TimeoutError")
    })
    const error = await failureFor(PUBLIC_URL)
    expect(error.message).toBe("That link took too long to answer.")
  })

  test("reports an abort as a timeout", async () => {
    mockFetch(() => {
      throw new DOMException("Aborted", "AbortError")
    })
    const error = await failureFor(PUBLIC_URL)
    expect(error.message).toBe("That link took too long to answer.")
  })

  test("reports unreachable networks", async () => {
    mockFetch(() => {
      throw new TypeError("network down")
    })
    const error = await failureFor(PUBLIC_URL)
    expect(error.message).toBe("Couldn't reach that link. Check the URL and try again.")
  })

  test("maps a timeout while streaming the body", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("partial"))
      },
      pull(controller) {
        controller.error(new DOMException("timed out", "TimeoutError"))
      },
    })
    mockFetch(() => new Response(stream, { headers: { "content-type": "text/plain" } }))
    const error = await failureFor(PUBLIC_URL)
    expect(error.message).toBe("That link took too long to answer.")
  })

  test("maps a broken body stream to a friendly error", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("partial"))
      },
      pull(controller) {
        controller.error(new Error("connection reset"))
      },
    })
    mockFetch(() => new Response(stream, { headers: { "content-type": "text/plain" } }))
    const error = await failureFor(PUBLIC_URL)
    expect(error.message).toBe("That link stopped responding before the file finished.")
  })

  test.each([
    "http://127.0.0.1/notes.md",
    "http://127.1/notes.md",
    "http://2130706433/notes.md",
    "http://0.0.0.0/notes.md",
    "http://10.0.0.1/notes.md",
    "http://172.16.0.1/notes.md",
    "http://192.168.1.1/notes.md",
    "http://169.254.169.254/latest/meta-data",
    "http://100.64.0.1/notes.md",
    "http://localhost/notes.md",
    "http://LOCALHOST./notes.md",
    "http://foo.localhost/notes.md",
    "http://[::1]/notes.md",
    "http://[::]/notes.md",
    "http://[fe80::1]/notes.md",
    "http://[fc00::1]/notes.md",
    "http://[::ffff:127.0.0.1]/notes.md",
    "http://[::ffff:7f00:1]/notes.md",
    "http://[::ffff:8.8.8.8]/notes.md",
    "http://[64:ff9b::7f00:1]/notes.md",
    "http://[2001:db8::1]/notes.md",
  ])("blocks private/reserved target %s before fetching", async (url) => {
    mockFetch(() => textResponse("should never be fetched"))
    const error = await failureFor(url)
    expect(error.message).toBe("That address is private and can't be opened.")
    expect(fetchCalls).toHaveLength(0)
  })

  test.each([
    "ftp://93.184.216.34/notes.md",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "not a link",
    "",
    "http://[fe80::1%25eth0]/notes.md",
  ])("rejects invalid link %s before fetching", async (url) => {
    mockFetch(() => textResponse("should never be fetched"))
    const error = await failureFor(url)
    expect(error.message).toBe("Enter a valid http(s) link.")
    expect(fetchCalls).toHaveLength(0)
  })

  test("rejects link credentials before fetching", async () => {
    mockFetch(() => textResponse("should never be fetched"))
    const error = await failureFor("https://user:pass@93.184.216.34/notes.md")
    expect(error.message).toBe("Links with credentials in them aren't supported.")
    expect(fetchCalls).toHaveLength(0)
  })

  test("rejects non-standard ports before fetching", async () => {
    mockFetch(() => textResponse("should never be fetched"))
    const error = await failureFor("https://93.184.216.34:8443/notes.md")
    expect(error.message).toBe("Only standard http/https ports are supported.")
    expect(fetchCalls).toHaveLength(0)
  })

  test.each([
    "http://127.0.0.1/secret.md",
    "http://169.254.169.254/latest/meta-data",
    "http://localhost/secret.md",
    "http://[::1]/secret.md",
    "//127.0.0.1/secret.md",
  ])("blocks redirects to private address %s", async (location) => {
    mockFetch(
      () =>
        new Response(null, {
          status: 302,
          headers: { location },
        })
    )
    const error = await failureFor(PUBLIC_URL)
    expect(error.message).toBe("That address is private and can't be opened.")
    expect(fetchCalls).toHaveLength(1)
  })

  test("re-checks redirects to public IPs and follows them", async () => {
    let index = 0
    mockFetch(() => {
      index++
      if (index === 1) {
        return new Response(null, { status: 302, headers: { location: "https://8.8.8.8/ok.md" } })
      }
      return textResponse("cross-host ok")
    })
    const result = await fetchMarkdownFromLink(PUBLIC_URL)
    expect(result).toEqual({ content: "cross-host ok", url: "https://8.8.8.8/ok.md" })
  })

  test.each([
    "file:///etc/passwd",
    "ftp://example.com/notes.md",
    "http://user:pass@93.184.216.34/notes.md",
    "https://93.184.216.34:8443/notes.md",
    "http://[fe80::1%25eth0]/notes.md",
  ])("rejects invalid redirect target %s", async (location) => {
    mockFetch(
      () =>
        new Response(null, {
          status: 302,
          headers: { location },
        })
    )
    const error = await failureFor(PUBLIC_URL)
    expect(error.message).toBe("That link redirected somewhere invalid.")
    expect(fetchCalls).toHaveLength(1)
  })

  test("rejects a redirect without a location header", async () => {
    mockFetch(() => new Response(null, { status: 302 }))
    const error = await failureFor(PUBLIC_URL)
    expect(error.message).toBe("That link redirected somewhere invalid.")
    expect(fetchCalls).toHaveLength(1)
  })

  test("stops after too many redirects", async () => {
    mockFetch(() => new Response(null, { status: 302, headers: { location: "/loop.md" } }))
    const error = await failureFor(PUBLIC_URL)
    expect(error.message).toBe("That link redirected too many times.")
    expect(fetchCalls).toHaveLength(MAX_REDIRECTS + 1)
  })
})

describe("linkError", () => {
  test("maps FetchLinkError to a 400 ApiError and passes other failures through", () => {
    const mapped = linkError(new FetchLinkError("Nope"))
    expect(mapped).toBeInstanceOf(HTTPException)
    expect((mapped as HTTPException).status).toBe(400)
    expect((mapped as HTTPException).message).toBe("Nope")

    const other = new Error("boom")
    expect(linkError(other)).toBe(other)
  })
})
