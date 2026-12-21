import { describe, expect, test } from "bun:test"
import {
  ALERT_TITLES,
  ALERT_TYPES,
  alertTitle,
  findAlertType,
  isAlertType,
  parseAlertBlock,
  parseAlertMarker,
  resolveAlertType,
  serializeAlert,
} from "../src/lib/alerts"

describe("alert types", () => {
  test("exposes the five GitHub alert types with titles", () => {
    expect([...ALERT_TYPES]).toEqual(["note", "tip", "important", "warning", "caution"])
    for (const type of ALERT_TYPES) {
      expect(isAlertType(type)).toBe(true)
      expect(alertTitle(type)).toBe(ALERT_TITLES[type])
    }
  })

  test("resolves types case-insensitively and falls back for unknown values", () => {
    expect(resolveAlertType("WARNING")).toBe("warning")
    expect(resolveAlertType("  TiP ")).toBe("tip")
    expect(resolveAlertType("unknown")).toBe("note")
    expect(resolveAlertType("unknown", "caution")).toBe("caution")
    expect(resolveAlertType(undefined)).toBe("note")
    expect(resolveAlertType(null)).toBe("note")
    expect(resolveAlertType(42)).toBe("note")
    expect(isAlertType("nope")).toBe(false)
    expect(isAlertType(undefined)).toBe(false)
    expect(alertTitle("custom")).toBe("Note")
  })
})

describe("parseAlertMarker", () => {
  test("parses known markers case-insensitively with trailing text", () => {
    expect(parseAlertMarker("> [!NOTE]")).toEqual({
      rawType: "note",
      type: "note",
      known: true,
      title: "",
    })
    expect(parseAlertMarker("> [!warning] Careful now")).toEqual({
      rawType: "warning",
      type: "warning",
      known: true,
      title: "Careful now",
    })
    expect(parseAlertMarker("   >   [!TiP]  trim me  ")).toMatchObject({
      type: "tip",
      known: true,
      title: "trim me",
    })
  })

  test("falls back to note for unknown marker types and keeps rawType", () => {
    expect(parseAlertMarker("> [!MYSTERY]")).toEqual({
      rawType: "mystery",
      type: "note",
      known: false,
      title: "",
    })
    expect(parseAlertMarker("> [!my-type_2] body")).toMatchObject({
      rawType: "my-type_2",
      type: "note",
      known: false,
      title: "body",
    })
  })

  test("ignores lines that are not alert headers", () => {
    expect(parseAlertMarker("> plain quote")).toBeNull()
    expect(parseAlertMarker("> [!NOTE]")?.rawType).toBe("note")
    expect(parseAlertMarker("[!NOTE]")).toBeNull()
    expect(parseAlertMarker("> [!]")).toBeNull()
    expect(parseAlertMarker("> text [!NOTE]")).toBeNull()
    expect(parseAlertMarker("> [!NOTE] trailing\r")).toMatchObject({ title: "trailing" })
  })
})

describe("parseAlertBlock", () => {
  test("parses a single-line body from the marker line", () => {
    const parsed = parseAlertBlock("> [!TIP] inline body")
    expect(parsed).toEqual({
      raw: "> [!TIP] inline body",
      type: "tip",
      known: true,
      rawType: "tip",
      title: "inline body",
      body: "inline body",
    })
  })

  test("keeps blank > lines, nested lists, quotes and fenced code in the body", () => {
    const source = [
      "> [!NOTE]",
      "> First paragraph",
      ">",
      "> - one",
      ">   - nested",
      "> - two",
      ">",
      "> > quoted",
      ">",
      "> ```js",
      ">   const x = 1",
      "> ```",
      "",
      "Outside paragraph",
    ].join("\n")
    const parsed = parseAlertBlock(source)
    expect(parsed).not.toBeNull()
    expect(parsed?.type).toBe("note")
    expect(parsed?.body).toBe(
      [
        "First paragraph",
        "",
        "- one",
        "  - nested",
        "- two",
        "",
        "> quoted",
        "",
        "```js",
        "  const x = 1",
        "```",
      ].join("\n")
    )
    // raw consumes only the quoted lines plus the newline that ends the block.
    expect(parsed?.raw).toBe(`${source.split("\n\nOutside paragraph")[0]}\n`)
    expect(parsed?.raw).not.toContain("Outside")
  })

  test("stops at the first non-blockquote line", () => {
    const parsed = parseAlertBlock("> [!WARNING]\n> alert line\nplain line\n> not part of alert")
    expect(parsed?.body).toBe("alert line")
    expect(parsed?.raw).toBe("> [!WARNING]\n> alert line\n")
  })

  test("handles CRLF input, leading indentation and unknown case-insensitive markers", () => {
    const parsed = parseAlertBlock(
      "  > [!caUtion] Title\r\n  > body one\r\n  >\r\n  > body two\r\n"
    )
    expect(parsed).toMatchObject({
      type: "caution",
      known: true,
      title: "Title",
      body: "Title\nbody one\n\nbody two",
    })
    expect(parseAlertBlock("> [!alien]\n> still an alert")?.type).toBe("note")
    expect(parseAlertBlock("> [!alien]\n> still an alert")?.known).toBe(false)
  })

  test("returns null when the marker is not on the first line", () => {
    expect(parseAlertBlock("plain\n> [!NOTE]\n> body")).toBeNull()
    expect(parseAlertBlock("> quote\n> [!NOTE]\n> body")).toBeNull()
    expect(parseAlertBlock("")).toBeNull()
  })

  test("handles empty bodies and trailing whitespace-only lines", () => {
    expect(parseAlertBlock("> [!IMPORTANT]")).toMatchObject({
      body: "",
      raw: "> [!IMPORTANT]",
    })
    expect(parseAlertBlock("> [!IMPORTANT]\n>   \n>\n")).toMatchObject({
      body: "",
      raw: "> [!IMPORTANT]\n>   \n>\n",
    })
  })
})

describe("serializeAlert", () => {
  test("writes a canonical uppercase marker and quoted body lines", () => {
    expect(serializeAlert("tip", "hello\n\nworld")).toBe("> [!TIP]\n> hello\n>\n> world")
    expect(serializeAlert("UNKNOWN", "x")).toBe("> [!NOTE]\n> x")
    expect(serializeAlert("caution", "")).toBe("> [!CAUTION]")
    expect(serializeAlert("caution", "\n\n  \n")).toBe("> [!CAUTION]")
  })

  test("preserves nested markdown lines and normalizes CRLF", () => {
    const body = "- one\n  - nested\n\n> quoted\n\n```ts\nconst x = 1\n```"
    expect(serializeAlert("note", body.replace(/\n/g, "\r\n"))).toBe(
      [
        "> [!NOTE]",
        "> - one",
        ">   - nested",
        ">",
        "> > quoted",
        ">",
        "> ```ts",
        "> const x = 1",
        "> ```",
      ].join("\n")
    )
  })

  test("round-trips parsed blocks without losing structure", () => {
    const samples = [
      "> [!NOTE]",
      "> [!warning] Heading text",
      "> [!TIP]\n> first\n>\n> second",
      "> [!IMPORTANT]\n> - a\n> - b\n>\n> > nested\n>\n> ```js\n> x()\n> ```",
      "> [!alien]\n> unknown becomes note",
      "  > [!caUtion] Title\r\n  > body\r\n  >\r\n  > last\r\n",
    ]
    for (const sample of samples) {
      const parsed = parseAlertBlock(sample)
      expect(parsed).not.toBeNull()
      if (!parsed) continue
      const serialized = serializeAlert(parsed.type, parsed.body)
      const reparsed = parseAlertBlock(serialized)
      expect(reparsed).not.toBeNull()
      expect(reparsed?.type).toBe(parsed.type)
      expect(reparsed?.body).toBe(parsed.body)
      expect(serializeAlert(reparsed!.type, reparsed!.body)).toBe(serialized)
    }
  })
})

describe("findAlertType", () => {
  test("finds the first marker regardless of case and falls back for unknown", () => {
    expect(findAlertType("> [!TiP]\n> body")).toBe("tip")
    expect(findAlertType("> [!unknown]\n> body")).toBe("note")
    expect(findAlertType("no marker here")).toBeNull()
    expect(findAlertType("")).toBeNull()
  })
})
