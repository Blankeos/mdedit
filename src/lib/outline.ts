export interface Heading {
  level: number
  text: string
  line: number
  offset: number
}

/** Strip inline markdown decoration for plain outline labels. */
export function plainInlineMarkdown(input: string): string {
  return input
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/~~(.*?)~~/g, "$1")
    .replace(/\s+#+\s*$/, "")
    .trim()
}

/**
 * Extract ATX headings from markdown, ignoring fenced code blocks (``` / ~~~).
 * Returns source line and character offset so an editor can jump there.
 */
export function extractHeadings(markdown: string): Heading[] {
  const headings: Heading[] = []
  const lines = markdown.split("\n")
  let fence: { char: string; length: number } | null = null
  let offset = 0

  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index] ?? ""
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw

    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line)
    if (fenceMatch) {
      const marker = fenceMatch[1]!
      const char = marker[0]!
      if (!fence) {
        fence = { char, length: marker.length }
      } else if (
        char === fence.char &&
        marker.length >= fence.length &&
        /^\s{0,3}[`~]+\s*$/.test(line)
      ) {
        fence = null
      }
      offset += raw.length + 1
      continue
    }

    if (!fence) {
      const heading = /^\s{0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/.exec(line)
      if (heading) {
        const level = heading[1]!.length
        const text = plainInlineMarkdown(heading[2] ?? "")
        if (text) {
          headings.push({ level, text, line: index + 1, offset })
        }
      }
    }

    offset += raw.length + 1
  }

  return headings
}

export function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-")
}
