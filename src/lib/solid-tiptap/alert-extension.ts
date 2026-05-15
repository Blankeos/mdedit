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

  renderHTML({ node }) {
    const t = (node.attrs.type as string) || "note"
    return [
      "div",
      {
        class: `markdown-alert markdown-alert-${t}`,
        "data-alert-type": t,
      },
      ["div", { class: "markdown-alert-title", contenteditable: "false" }, `[!${t.toUpperCase()}]`],
      ["div", { class: "markdown-alert-body" }, 0],
    ]
  },

  parseMarkdown(token, helpers) {
    const parseBlock = helpers.parseBlockChildren ?? helpers.parseChildren

    const type = getAlertType(token.text ?? "")
    return helpers.createNode("alert", { type }, parseBlock(token.tokens ?? []))
  },

  renderMarkdown(node, h) {
    if (!node.content) return ""
    const t = (node.attrs?.type as string) || "note"
    const prefix = `> [!${t.toUpperCase()}]`
    const content = h.renderChildren(node.content)
    const lines = content.split("\n")
    return [prefix, ...lines.map((line: string) => (line ? `> ${line}` : ">"))].join("\n")
  },
})

function getAlertType(text: string): string {
  const match = text.match(/\[!(\w+)\]/i)
  const alertType = match?.[1]?.toLowerCase() ?? "note"
  return ALERT_TYPES.includes(alertType as AlertType) ? alertType : "note"
}
