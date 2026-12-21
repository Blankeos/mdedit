/**
 * Pure helpers for GitHub-flavoured markdown alerts (`> [!NOTE]`).
 *
 * Shared by the read-only preview renderer (`markdown.ts`) and the Tiptap
 * editor extension, so both agree on parsing, case-insensitivity, unknown
 * type fallback and serialization. No DOM access — safe to import in Bun.
 */

export const ALERT_TYPES = ["note", "tip", "important", "warning", "caution"] as const

export type AlertType = (typeof ALERT_TYPES)[number]

export const DEFAULT_ALERT_TYPE: AlertType = "note"

export const ALERT_TITLES: Record<AlertType, string> = {
  note: "Note",
  tip: "Tip",
  important: "Important",
  warning: "Warning",
  caution: "Caution",
}

export function isAlertType(value: unknown): value is AlertType {
  return typeof value === "string" && (ALERT_TYPES as readonly string[]).includes(value)
}

/** Normalize any alert type string, falling back to `note` for unknown values. */
export function resolveAlertType(
  value: unknown,
  fallback: AlertType = DEFAULT_ALERT_TYPE
): AlertType {
  if (typeof value !== "string") return fallback
  const lower = value.trim().toLowerCase()
  return isAlertType(lower) ? lower : fallback
}

export function alertTitle(value: unknown): string {
  return ALERT_TITLES[resolveAlertType(value)]
}

export interface AlertMarker {
  /** Lowercased type as written in the marker, even when unknown. */
  rawType: string
  /** Resolved alert type (`note` when the written type is unknown). */
  type: AlertType
  /** Whether the written type is a recognized GitHub alert type. */
  known: boolean
  /** Trailing text on the marker line, trimmed. */
  title: string
}

// Allows up to 3 leading spaces (CommonMark blockquote) and a case-insensitive
// marker with any identifier-like type, so unknown types can fall back to note.
const ALERT_HEADER_RE = /^[ \t]{0,3}>[ \t]*\[!([A-Za-z][A-Za-z0-9_-]*)\](.*)$/

/** Parse a single `> [!TYPE] trailing text` header line. */
export function parseAlertMarker(line: string): AlertMarker | null {
  if (typeof line !== "string") return null
  const match = ALERT_HEADER_RE.exec(line.replace(/\r$/, ""))
  if (!match) return null
  const rawType = (match[1] ?? "").toLowerCase()
  const known = isAlertType(rawType)
  return {
    rawType,
    type: resolveAlertType(rawType),
    known,
    title: (match[2] ?? "").trim(),
  }
}

const QUOTE_LINE_RE = /^[ \t]{0,3}>/
const QUOTE_PREFIX_RE = /^[ \t]{0,3}>[ \t]?/

export interface ParsedAlertBlock {
  /** Exact source prefix consumed by this alert block (for marked token.raw). */
  raw: string
  type: AlertType
  known: boolean
  rawType: string
  /** Trailing text from the marker line (not part of the body). */
  title: string
  /** De-quoted, blank-trimmed body markdown. */
  body: string
}

/**
 * Parse an alert block at the very start of `src`.
 *
 * Consumes the marker line plus every immediately following blockquote line
 * (including bare `>`, nested quotes, lists, code fences and blank `>` lines).
 * Returns `null` when `src` does not start with an alert marker.
 */
export function parseAlertBlock(src: string): ParsedAlertBlock | null {
  if (typeof src !== "string" || src.length === 0) return null

  // Split on "\n" but keep "\r" in raw lines so `raw` stays an exact prefix.
  const rawLines = src.split("\n")
  const header = parseAlertMarker((rawLines[0] ?? "").replace(/\r$/, ""))
  if (!header) return null

  let consumed = 1
  const bodyLines: string[] = []
  if (header.title) bodyLines.push(header.title)

  while (consumed < rawLines.length) {
    const line = (rawLines[consumed] ?? "").replace(/\r$/, "")
    if (!QUOTE_LINE_RE.test(line)) break
    bodyLines.push(line.replace(QUOTE_PREFIX_RE, ""))
    consumed++
  }

  // Normalize whitespace-only lines to empty so block tokenizers see real blank lines.
  const normalizedBody = bodyLines.map((line) => (line.trim() === "" ? "" : line))
  while (normalizedBody.length > 0 && normalizedBody[0] === "") normalizedBody.shift()
  while (normalizedBody.length > 0 && normalizedBody[normalizedBody.length - 1] === "") {
    normalizedBody.pop()
  }

  const hasTrailingNewline = consumed < rawLines.length
  const raw = rawLines.slice(0, consumed).join("\n") + (hasTrailingNewline ? "\n" : "")

  return {
    raw,
    type: header.type,
    known: header.known,
    rawType: header.rawType,
    title: header.title,
    body: normalizedBody.join("\n"),
  }
}

/**
 * Serialize an alert back to canonical GitHub alert markdown.
 * Every body line is prefixed with `> ` (blank lines become a bare `>`),
 * which keeps nested lists, quotes and code blocks intact on round-trip.
 */
export function serializeAlert(type: unknown, body: string): string {
  const resolved = resolveAlertType(type)
  const header = `> [!${resolved.toUpperCase()}]`
  const lines = String(body ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === "") lines.pop()
  while (lines.length > 0 && lines[0]!.trim() === "") lines.shift()
  if (lines.length === 0) return header
  const quoted = lines.map((line) => (line === "" ? ">" : `> ${line}`))
  return [header, ...quoted].join("\n")
}

/** Extract the first `[!TYPE]` marker type from a run of text, if present. */
export function findAlertType(text: string): AlertType | null {
  if (typeof text !== "string") return null
  const match = /\[!([A-Za-z][A-Za-z0-9_-]*)\]/i.exec(text)
  if (!match) return null
  return resolveAlertType(match[1])
}
