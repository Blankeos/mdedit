import type { FlowProps } from "solid-js"
import { useMetadata } from "vike-metadata-solid"
import "@/lib/solid-tippy/tippy.css"
import { themeInitScript } from "@/contexts/theme.context"
import getTitle from "@/utils/get-title"

useMetadata.setGlobalDefaults({
  title: getTitle("mdedit"),
  description: "A very fast GitHub-flavored markdown editor.",
  otherJSX: () => (
    <>
      <script innerHTML={themeInitScript} />
    </>
  ),
})

export default function RootLayout(props: FlowProps) {
  return <>{props.children}</>
}
