import type { FlowProps } from "solid-js"
import { useMetadata } from "vike-metadata-solid"
import "@/lib/solid-tippy/tippy.css"
import { themeInitScript } from "@/contexts/theme.context"
import getTitle from "@/utils/get-title"

const editorModeInitScript = `
(function() {
  var key = "mdedit-mode"
  var saved = null
  try { saved = localStorage.getItem(key) } catch (e) {}
  if (saved === "split" || saved === "unified") {
    document.documentElement.dataset.editorMode = saved
  } else {
    document.documentElement.dataset.editorMode = "unified"
  }
})()
`

useMetadata.setGlobalDefaults({
  title: getTitle("mdedit"),
  description:
    "A very fast GitHub-flavored markdown editor. Write, preview, and open markdown links right in your browser.",
  otherJSX: () => (
    <>
      <script innerHTML={themeInitScript} />
      <script innerHTML={editorModeInitScript} />
    </>
  ),
})

export default function RootLayout(props: FlowProps) {
  return <>{props.children}</>
}
