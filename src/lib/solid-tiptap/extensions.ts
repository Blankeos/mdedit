import type { Extensions } from "@tiptap/core"
import Image from "@tiptap/extension-image"
import { Placeholder } from "@tiptap/extension-placeholder"
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table"
import TaskItem from "@tiptap/extension-task-item"
import TaskList from "@tiptap/extension-task-list"
import { Markdown, MarkdownManager } from "@tiptap/markdown"
import StarterKit from "@tiptap/starter-kit"
import { Alert } from "./alert-extension"

export interface CreateTiptapExtensionsOptions {
  placeholder?: string
}

/**
 * Build the Tiptap extension list (pure, DOM-free) so the exact same markdown
 * pipeline used by the editor can also be exercised from Bun tests.
 */
export function createTiptapExtensions(options: CreateTiptapExtensionsOptions = {}): Extensions {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      codeBlock: {
        languageClassPrefix: "language-",
        defaultLanguage: null,
        exitOnTripleEnter: true,
        exitOnArrowDown: true,
      },
      link: {
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        defaultProtocol: "https",
        HTMLAttributes: {
          target: "_blank",
          rel: "noopener noreferrer nofollow",
          class: null,
        },
      },
    }),
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader,
    TableCell,
    TaskList,
    TaskItem.configure({ nested: true }),
    Image.configure({
      HTMLAttributes: {
        loading: "lazy",
        decoding: "async",
      },
    }),
    Placeholder.configure({ placeholder: options.placeholder ?? "Start writing…" }),
    Alert,
    Markdown.configure({
      indentation: { style: "space", size: 2 },
      markedOptions: { gfm: true, breaks: true },
    }),
  ]
}

/**
 * Standalone markdown manager mirroring the editor's parse/serialize setup.
 * Used by Bun tests to verify round-trips without a DOM.
 */
export function createTiptapMarkdownManager(
  options: CreateTiptapExtensionsOptions = {}
): MarkdownManager {
  return new MarkdownManager({
    indentation: { style: "space", size: 2 },
    markedOptions: { gfm: true, breaks: true },
    extensions: createTiptapExtensions(options),
  })
}
