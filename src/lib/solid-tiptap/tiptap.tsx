import { Editor } from "@tiptap/core"
import { mergeProps, onCleanup, onMount } from "solid-js"
import { createTiptapExtensions } from "./extensions"

export type { CreateTiptapExtensionsOptions } from "./extensions"
export {
  createTiptapExtensions,
  createTiptapMarkdownManager,
} from "./extensions"

export interface TiptapControls {
  editor: Editor
  setMarkdown: (markdown: string) => void
  getMarkdown: () => string
  focus: () => void
}

interface TiptapEditorProps {
  content: string
  editable?: boolean
  placeholder?: string
  ariaLabel?: string
  /** Fires with the current markdown whenever the user edits the document. */
  onUpdate?: (markdown: string) => void
  onEditorReady?: (controls: TiptapControls) => void
  class?: string
}

export function TiptapEditor(rawProps: TiptapEditorProps) {
  const props = mergeProps(
    { editable: true, placeholder: "Start writing…", ariaLabel: "Markdown editor" },
    rawProps
  )

  let editorRef!: HTMLDivElement
  let editor: Editor | undefined
  let isSettingContent = false

  const readMarkdown = (): string => {
    if (!editor || editor.isDestroyed) return ""
    try {
      return editor.getMarkdown()
    } catch {
      return ""
    }
  }

  const safeSetMarkdown = (markdown: string) => {
    if (!editor || editor.isDestroyed) return
    const next = typeof markdown === "string" ? markdown : markdown == null ? "" : String(markdown)
    isSettingContent = true
    try {
      editor.commands.setContent(next, { contentType: "markdown", emitUpdate: false })
    } catch {
      // Never leave the editor broken: fall back to literal text or an empty doc.
      try {
        if (next.length === 0) {
          editor.commands.setContent("", { emitUpdate: false })
        } else {
          editor.commands.setContent(
            {
              type: "doc",
              content: [{ type: "paragraph", content: [{ type: "text", text: next }] }],
            },
            { emitUpdate: false }
          )
        }
      } catch {
        // Keep the previous document if even the fallback fails.
      }
    } finally {
      isSettingContent = false
    }
  }

  onMount(() => {
    editor = new Editor({
      element: editorRef,
      extensions: createTiptapExtensions({ placeholder: props.placeholder }),
      content: props.content ?? "",
      contentType: "markdown",
      editable: props.editable,
      editorProps: {
        attributes: {
          class: `md-tiptap-editor ${props.class ?? ""}`.trim(),
          spellcheck: "true",
          autocapitalize: "off",
          autocorrect: "off",
          role: "textbox",
          tabindex: "0",
          "aria-multiline": "true",
          "aria-label": props.ariaLabel,
          "aria-placeholder": props.placeholder,
        },
      },
      onUpdate: ({ editor: ed }) => {
        if (isSettingContent || ed.isDestroyed) return
        try {
          props.onUpdate?.(ed.getMarkdown())
        } catch {
          // Ignore serialization hiccups instead of crashing the editor or emitting a blank draft.
        }
      },
    })

    props.onEditorReady?.({
      editor,
      setMarkdown: safeSetMarkdown,
      getMarkdown: readMarkdown,
      focus: () => editor?.commands.focus(),
    })
  })

  onCleanup(() => {
    editor?.destroy()
    editor = undefined
  })

  return <div ref={editorRef} />
}
