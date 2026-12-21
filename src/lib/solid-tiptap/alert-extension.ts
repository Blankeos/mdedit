import { Node } from "@tiptap/core"

const ALERT_TYPES = ["note", "tip", "important", "warning", "caution"] as const

type AlertType = (typeof ALERT_TYPES)[number]

export const Alert = Node.create({
  name: "alert",

  group: "block",

  content: "block+",

  defining: true,

  addAttributes() {
    return {
      type: {
        default: "note",
        parseHTML: (element: HTMLElement) => {
          const cls = element.className
          const match = cls.match(/markdown-alert-(\w+)/)
          const found = match?.[1] ?? "note"
          return ALERT_TYPES.includes(found as AlertType) ? found : "note"
        },
        renderHTML: (attrs: { type: string }) => ({
          "data-alert-type": attrs.type,
        }),
      },
    }
  },

  parseHTML() {
    return [{ tag: "div.markdown-alert" }]
  },

  markdownTokenizer: {
    name: "alert",
    level: "block" as const,
    start(src: string) {
      const match = /^> ?\[!(?:note|tip|important|warning|caution)\]/im.exec(src)
      return match?.index ?? -1
    },
    tokenize(src: string, _tokens: unknown, helpers: { blockTokens: (s: string) => any[] }) {
      const header = /^> ?\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][^\n]*(?:\n|$)/i.exec(src)
      if (!header) return undefined
      const variant = header[1]!.toLowerCase()
      let raw = header[0]
      let rest = src.slice(raw.length)
      const firstLine = header[0]
        .replace(/^> ?\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i, "")
        .replace(/\n$/, "")
        .trim()
      const bodyLines: string[] = firstLine ? [firstLine] : []
      const lineRe = /^> ?([^\n]*)(?:\n|$)/
      while (rest.length) {
        const match = lineRe.exec(rest)
        if (!match) break
        raw += match[0]
        rest = rest.slice(match[0].length)
        // A bare ">" is a blank line inside the alert; continue collecting.
        if (match[1] !== undefined) bodyLines.push(match[1])
      }
      while (bodyLines.length && bodyLines[bodyLines.length - 1]!.trim() === "") bodyLines.pop()
      const body = bodyLines.join("\n")
      return {
        type: "alert",
        raw,
        meta: { variant },
        text: body,
        tokens: body ? helpers.blockTokens(body) : [],
      }
    },
  },

  renderHTML({ node }) {
    const t = (node.attrs.type as string) || "note"
    return [
      "div",
      {
        class: `markdown-alert markdown-alert-${t}`,
        "data-alert-type": t,
      },
      ["div", { class: "markdown-alert-title", contenteditable: "false" }, t],
      ["div", { class: "markdown-alert-body" }, 0],
    ]
  },

  parseMarkdown(token, helpers) {
    const parseChildren = helpers.parseBlockChildren ?? helpers.parseChildren
    const meta = (token.meta ?? {}) as { variant?: string }
    const type = meta.variant ? resolveAlertType(meta.variant) : getAlertType(token.text ?? "")
    const content = parseChildren(token.tokens ?? [])
    return helpers.createNode("alert", { type }, content)
  },

  renderMarkdown(node, h) {
    const t = resolveAlertType((node.attrs?.type as string) || "note")
    const prefix = `> [!${t.toUpperCase()}]`
    const content = node.content ? h.renderChildren(node.content) : ""
    const lines = content ? content.split("\n") : [""]
    return [prefix, ...lines.map((line: string) => (line ? `> ${line}` : ">"))].join("\n")
  },
})

function resolveAlertType(value: string): AlertType {
  const lower = value.toLowerCase()
  return ALERT_TYPES.includes(lower as AlertType) ? (lower as AlertType) : "note"
}

function getAlertType(text: string): string {
  const match = text.match(/\[!(\w+)\]/i)
  const alertType = match?.[1]?.toLowerCase() ?? "note"
  return ALERT_TYPES.includes(alertType as AlertType) ? alertType : "note"
}
