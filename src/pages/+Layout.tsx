import type { FlowProps } from "solid-js"
import { useMetadata } from "vike-metadata-solid"
import getTitle from "@/utils/get-title"

useMetadata.setGlobalDefaults({
  title: getTitle("mdedit"),
  description: "A very fast GitHub-flavored markdown editor.",
})

export default function RootLayout(props: FlowProps) {
  return <>{props.children}</>
}
