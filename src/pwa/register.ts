const SW_URL = "/sw.js"
const SW_SCOPE = "/"

/**
 * Register the offline app-shell service worker (public/sw.js).
 *
 * Callers must gate this behind `import.meta.env.PROD`: in development the worker
 * would shadow Vite's module graph and HMR with stale cached responses.
 */
export function registerServiceWorker(): void {
  if (typeof window === "undefined") return
  if (!("serviceWorker" in navigator)) return

  const register = () => {
    navigator.serviceWorker.register(SW_URL, { scope: SW_SCOPE }).catch((error) => {
      // Registration is a progressive enhancement — never let it break the editor.
      console.warn("[mdedit] Service worker registration failed:", error)
    })
  }

  // Wait until the page has loaded so precaching never competes with first paint.
  if (document.readyState === "complete") register()
  else window.addEventListener("load", register, { once: true })
}
