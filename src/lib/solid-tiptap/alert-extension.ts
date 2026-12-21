import { Node } from "@tiptap/core"
import {
  alertTitle,
  findAlertType,
  parseAlertBlock,
  resolveAlertType,
  serializeAlert,
} from "../alerts"

interface AlertTokenizerHelpers {
  blockTokens: (src: string) => any[]
}

interface AlertToken {
  type: string
  raw: string
  meta: { variant: string }
  text: string
  tokens: any[]
}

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
          const explicit = element.getAttribute("data-alert-type")
          const fromClass = /markdown-alert-([a-z0-9_-]+)/i.exec(element.className ?? "")?.[1]
          return resolveAlertType(explicit ?? fromClass)
        },
        renderHTML: (attrs: { type?: string }) => {
          const type = resolveAlertType(attrs.type)
          return {
            "data-alert-type": type,
          }
        },
      },
    }
  },

  parseHTML() {
    return [{ tag: "div.markdown-alert" }, { tag: "div[data-alert-type]" }]
  },

  markdownTokenizer: {
    name: "alert",
    level: "block" as const,
    start(src: string) {
      // Any `> [!TYPE]` marker at the start of a line (case-insensitive, unknown
      // types included) is an alert candidate; tokenize() validates and consumes it.
      const match = /^[ \t]{0,3}>[ \t]*\[![A-Za-z][A-Za-z0-9_-]*\]/m.exec(src)
      return match?.index ?? -1
    },
    tokenize(
      src: string,
      _tokens: unknown,
      helpers: AlertTokenizerHelpers
    ): AlertToken | undefined {
      const parsed = parseAlertBlock(src)
      if (!parsed) return undefined
      return {
        type: "alert",
        raw: parsed.raw,
        meta: { variant: parsed.type },
        text: parsed.body,
        tokens: parsed.body ? helpers.blockTokens(parsed.body) : [],
      }
    },
  },

  renderHTML({ node }) {
    const type = resolveAlertType(node.attrs.type)
    return [
      "div",
      {
        class: `markdown-alert markdown-alert-${type}`,
        "data-alert-type": type,
      },
      ["div", { class: "markdown-alert-title", contenteditable: "false" }, alertTitle(type)],
      ["div", { class: "markdown-alert-body" }, 0],
    ]
  },

  parseMarkdown(token, helpers) {
    const parseChildren = helpers.parseBlockChildren ?? helpers.parseChildren
    const meta = (token.meta ?? {}) as { variant?: string }
    const type = resolveAlertType(meta.variant ?? findAlertType(token.text ?? "") ?? "note")
    const content = parseChildren(token.tokens ?? [])
    // `content: "block+"` requires at least one block node (e.g. an empty alert).
    const children =
      content.length > 0 ? content : [helpers.createNode("paragraph", undefined, undefined)]
    return helpers.createNode("alert", { type }, children)
  },

  renderMarkdown(node, h) {
    const type = resolveAlertType(node.attrs?.type)
    // Join child blocks with a blank line so paragraphs, lists, nested quotes
    // and code fences keep their block boundaries once quoted.
    const content = node.content ? h.renderChildren(node.content, "\n\n") : ""
    return serializeAlert(type, content)
  },
})
