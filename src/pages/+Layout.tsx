import { type FlowProps, onMount } from "solid-js"
import { useMetadata } from "vike-metadata-solid"
import "@/lib/solid-tippy/tippy.css"
import { themeInitScript } from "@/contexts/theme.context"
import { registerServiceWorker } from "@/pwa/register"
import getTitle from "@/utils/get-title"

const SITE_NAME = "mdedit"
const SITE_URL = "https://mdedit.carlo.tl"
const SITE_DESCRIPTION =
  "A very fast GitHub-flavored markdown editor. Write, preview, and open markdown links right in your browser."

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
  title: getTitle(SITE_NAME),
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  manifest: "/manifest.webmanifest",
  robots: "index, follow",
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon.ico", sizes: "32x32", type: "image/x-icon" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: {
    title: getTitle(SITE_NAME),
    description: SITE_DESCRIPTION,
    type: "website",
    siteName: SITE_NAME,
    url: SITE_URL,
    images: [
      {
        url: `${SITE_URL}/og.png`,
        width: 1200,
        height: 630,
        type: "image/png",
        alt: "mdedit — a very fast, GitHub-flavored markdown editor.",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: getTitle(SITE_NAME),
    description: SITE_DESCRIPTION,
    images: [`${SITE_URL}/og.png`],
  },
  otherJSX: () => (
    <>
      <link rel="canonical" href={`${SITE_URL}/`} />
      <meta name="color-scheme" content="light dark" />
      <meta name="theme-color" media="(prefers-color-scheme: light)" content="#f6f2e9" />
      <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#16140f" />
      <meta name="apple-mobile-web-app-capable" content="yes" />
      <meta name="mobile-web-app-capable" content="yes" />
      <meta name="apple-mobile-web-app-status-bar-style" content="default" />
      <meta name="apple-mobile-web-app-title" content={SITE_NAME} />
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
      <script innerHTML={themeInitScript} />
      <script innerHTML={editorModeInitScript} />
    </>
  ),
})

export default function RootLayout(props: FlowProps) {
  onMount(() => {
    // Production only: never let the service worker shadow Vite dev / HMR.
    if (import.meta.env.PROD) registerServiceWorker()
  })

  return <>{props.children}</>
}
