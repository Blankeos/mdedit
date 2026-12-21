export interface SearchMatch {
  start: number
  end: number
}

export interface SearchOptions {
  caseSensitive?: boolean
  wholeWord?: boolean
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/** Find non-overlapping literal matches for the query in order. */
export function findMatches(
  text: string,
  query: string,
  options: SearchOptions = {}
): SearchMatch[] {
  if (!query) return []
  const source = options.wholeWord
    ? `(?<![\\p{L}\\p{N}_])${escapeRegExp(query)}(?![\\p{L}\\p{N}_])`
    : escapeRegExp(query)
  const flags = `${options.caseSensitive ? "g" : "gi"}u`
  let regex: RegExp
  try {
    regex = new RegExp(source, flags)
  } catch {
    return []
  }

  const matches: SearchMatch[] = []
  let result: RegExpExecArray | null = regex.exec(text)
  while (result !== null) {
    if (result[0].length > 0) {
      matches.push({ start: result.index, end: result.index + result[0].length })
    } else {
      regex.lastIndex += 1
    }
    result = regex.exec(text)
  }
  return matches
}

/** Pick the match at/after the cursor, wrapping around to the first match. */
export function nextMatch(
  matches: SearchMatch[],
  fromIndex: number,
  direction: "next" | "prev" = "next"
): number {
  if (matches.length === 0) return -1
  if (direction === "next") {
    const found = matches.findIndex((match) => match.start >= fromIndex)
    return found === -1 ? 0 : found
  }
  for (let index = matches.length - 1; index >= 0; index--) {
    if ((matches[index]?.start ?? -1) < fromIndex) return index
  }
  return matches.length - 1
}

/** Replace the first match at/after `fromIndex` (wrapping) with a literal string. */
export function replaceMatch(
  text: string,
  query: string,
  replacement: string,
  options: SearchOptions = {},
  fromIndex = 0
): { value: string; match: SearchMatch | null; nextIndex: number } | null {
  const matches = findMatches(text, query, options)
  if (matches.length === 0) return null
  const index = nextMatch(matches, fromIndex, "next")
  const match = matches[index]!
  const value = text.slice(0, match.start) + replacement + text.slice(match.end)
  return {
    value,
    match,
    nextIndex: match.start + replacement.length,
  }
}

/** Replace every literal match (case/word rules follow SearchOptions). */
export function replaceAllMatches(
  text: string,
  query: string,
  replacement: string,
  options: SearchOptions = {}
): { value: string; count: number } {
  const matches = findMatches(text, query, options)
  if (matches.length === 0) return { value: text, count: 0 }
  let value = ""
  let cursor = 0
  for (const match of matches) {
    value += text.slice(cursor, match.start) + replacement
    cursor = match.end
  }
  value += text.slice(cursor)
  return { value, count: matches.length }
}
