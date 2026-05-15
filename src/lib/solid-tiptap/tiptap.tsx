import { Editor } from "@tiptap/core"
import { Placeholder } from "@tiptap/extension-placeholder"
import StarterKit from "@tiptap/starter-kit"
import { mergeProps, onCleanup, onMount } from "solid-js"
import { Alert } from "./alert-extension"

export interface TiptapControls {
  editor: Editor
  setContent: (html: string) => void
}

interface TiptapEditorProps {
  content: string
  editable?: boolean
  placeholder?: string
  onUpdate?: (html: string) => void
  onEditorReady?: (controls: TiptapControls) => void
  class?: string
}

export function TiptapEditor(rawProps: TiptapEditorProps) {
  const props = mergeProps({ editable: true, placeholder: "Start writing..." }, rawProps)

  let editorRef!: HTMLDivElement
  let editor: Editor | undefined
  let isSettingContent = false

  const safeSetContent = (html: string) => {
    if (editor && !editor.isDestroyed) {
      isSettingContent = true
      editor.commands.setContent(html)
      isSettingContent = false
    }
  }

  onMount(() => {
    editor = new Editor({
      element: editorRef,
      extensions: [
        StarterKit.configure({
          heading: {
            levels: [1, 2, 3, 4, 5, 6],
          },
        }),
        Placeholder.configure({
          placeholder: props.placeholder,
        }),
        Alert,
      ],
      content: props.content,
      editable: props.editable,
      editorProps: {
        attributes: {
          class: `md-tiptap-editor ${props.class ?? ""}`,
          spellcheck: "false",
        },
      },
      onUpdate: ({ editor: ed }) => {
        if (!isSettingContent) {
          props.onUpdate?.(ed.getHTML())
        }
      },
    })

    props.onEditorReady?.({ editor, setContent: safeSetContent })
  })

  onCleanup(() => {
    editor?.destroy()
    editor = undefined
  })

  return <div ref={editorRef} />
}
