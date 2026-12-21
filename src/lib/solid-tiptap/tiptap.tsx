import { Editor } from "@tiptap/core"
import Image from "@tiptap/extension-image"
import { Placeholder } from "@tiptap/extension-placeholder"
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table"
import TaskItem from "@tiptap/extension-task-item"
import TaskList from "@tiptap/extension-task-list"
import { Markdown } from "@tiptap/markdown"
import StarterKit from "@tiptap/starter-kit"
import { mergeProps, onCleanup, onMount } from "solid-js"
import { Alert } from "./alert-extension"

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
  /** Fires with the current markdown whenever the user edits the document. */
  onUpdate?: (markdown: string) => void
  onEditorReady?: (controls: TiptapControls) => void
  class?: string
}

export function TiptapEditor(rawProps: TiptapEditorProps) {
  const props = mergeProps({ editable: true, placeholder: "Start writing…" }, rawProps)

  let editorRef!: HTMLDivElement
  let editor: Editor | undefined
  let isSettingContent = false

  const safeSetMarkdown = (markdown: string) => {
    if (!editor || editor.isDestroyed) return
    isSettingContent = true
    editor.commands.setContent(markdown, { contentType: "markdown", emitUpdate: false })
    isSettingContent = false
  }

  onMount(() => {
    editor = new Editor({
      element: editorRef,
      extensions: [
        StarterKit.configure({
          heading: { levels: [1, 2, 3, 4, 5, 6] },
          link: { openOnClick: false, autolink: true },
        }),
        Table.configure({ resizable: false }),
        TableRow,
        TableHeader,
        TableCell,
        TaskList,
        TaskItem.configure({ nested: true }),
        Image,
        Placeholder.configure({ placeholder: props.placeholder }),
        Alert,
        Markdown.configure({
          indentation: { style: "space", size: 2 },
          markedOptions: { gfm: true, breaks: true },
        }),
      ],
      content: props.content,
      contentType: "markdown",
      editable: props.editable,
      editorProps: {
        attributes: {
          class: `md-tiptap-editor ${props.class ?? ""}`,
          spellcheck: "false",
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": "Markdown editor",
        },
      },
      onUpdate: ({ editor: ed }) => {
        if (!isSettingContent) props.onUpdate?.(ed.getMarkdown())
      },
    })

    props.onEditorReady?.({
      editor,
      setMarkdown: safeSetMarkdown,
      getMarkdown: () => editor?.getMarkdown() ?? "",
      focus: () => editor?.commands.focus(),
    })
  })

  onCleanup(() => {
    editor?.destroy()
    editor = undefined
  })

  return <div ref={editorRef} />
}
