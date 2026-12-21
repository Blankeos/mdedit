export interface EditResult {
  value: string
  selectionStart: number
  selectionEnd: number
}

/** Wrap the selected range (or placeholder when collapsed) and select the content. */
export function wrapSelection(
  text: string,
  start: number,
  end: number,
  before: string,
  after: string,
  placeholder: string
): EditResult {
  const selected = text.slice(start, end)
  const body = selected || placeholder
  const value = text.slice(0, start) + before + body + after + text.slice(end)
  const selectionStart = start + before.length
  return {
    value,
    selectionStart,
    selectionEnd: selectionStart + body.length,
  }
}

/** Insert `[label](url)` and select `url` so the next keystroke replaces it. */
export function insertMarkdownLink(text: string, start: number, end: number): EditResult {
  const selected = text.slice(start, end)
  const label = selected || "link text"
  const prefix = `${text.slice(0, start)}[${label}](`
  const value = `${prefix}url)${text.slice(end)}`
  const urlStart = prefix.length
  return { value, selectionStart: urlStart, selectionEnd: urlStart + 3 }
}

function isPrefixed(line: string, prefix: string): boolean {
  return line.replace(/^\s*/, "").startsWith(prefix)
}

/**
 * Add or remove a line prefix for every line touched by the selection.
 * Works when the cursor/selection starts mid-line without dropping text.
 * Heading prefixes (`"## "`) change existing heading levels instead of stacking.
 */
export function toggleLinePrefix(
  text: string,
  start: number,
  end: number,
  prefix: string
): EditResult {
  const clampedStart = Math.max(0, Math.min(start, text.length))
  const clampedEnd = Math.max(clampedStart, Math.min(end, text.length))

  const lineStart = text.lastIndexOf("\n", Math.max(0, clampedStart - 1)) + 1
  // A selection that ends right at the start of the next line shouldn't include that line.
  let lineEnd: number
  if (clampedEnd > clampedStart && text[clampedEnd - 1] === "\n") {
    lineEnd = clampedEnd - 1
  } else {
    lineEnd = text.indexOf("\n", clampedEnd)
    if (lineEnd === -1) lineEnd = text.length
  }

  const block = text.slice(lineStart, lineEnd)
  const lines = block.split("\n")
  const headingPrefix = /^#{1,6}\s$/.test(prefix)

  const meaningful = lines.filter((line) => line.trim() !== "")
  const allPrefixed = meaningful.length > 0 && meaningful.every((line) => isPrefixed(line, prefix))

  const nextLines = lines.map((line) => {
    if (line.trim() === "") return line
    const lead = line.match(/^\s*/)?.[0] ?? ""
    const rest = line.slice(lead.length)

    if (allPrefixed) {
      if (headingPrefix) {
        return lead + rest.slice(prefix.length)
      }
      return rest.startsWith(prefix) ? lead + rest.slice(prefix.length) : line
    }

    if (headingPrefix) {
      return lead + prefix + rest.replace(/^#{1,6}\s/, "")
    }
    if (rest.startsWith(prefix)) return line
    return lead + prefix + rest
  })

  const replacement = nextLines.join("\n")
  const value = text.slice(0, lineStart) + replacement + text.slice(lineEnd)

  const nextLineStarts: number[] = []
  let cursor = lineStart
  for (const line of nextLines) {
    nextLineStarts.push(cursor)
    cursor += line.length + 1
  }

  const mapPosition = (position: number): number => {
    if (position <= lineStart) return lineStart
    if (position >= lineEnd) {
      // Position at the end of the block (or after a trailing newline).
      if (position > lineEnd) return position + (replacement.length - block.length)
      return lineStart + replacement.length
    }
    const rel = position - lineStart
    let before = 0
    let lineIndex = 0
    for (let i = 0; i < lines.length; i++) {
      const lineLength = lines[i]!.length
      if (rel <= before + lineLength) {
        lineIndex = i
        break
      }
      before += lineLength + 1
      lineIndex = i + 1
    }
    lineIndex = Math.min(lineIndex, lines.length - 1)
    const oldLine = lines[lineIndex] ?? ""
    const newLine = nextLines[lineIndex] ?? ""
    const col = rel - before
    const newCol = Math.max(0, Math.min(newLine.length, col + (newLine.length - oldLine.length)))
    return (nextLineStarts[lineIndex] ?? lineStart) + newCol
  }

  return {
    value,
    selectionStart: mapPosition(clampedStart),
    selectionEnd: mapPosition(clampedEnd),
  }
}
