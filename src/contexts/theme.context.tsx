import { createSignal } from "solid-js"

/**
 * Blocking init script — must be inlined in `<head>` to avoid FOUC.
 */
export const themeInitScript = `
(function() {
  var themes = ["light", "dark"]
  var key = "mdedit-theme"
  var saved = null
  try { saved = JSON.parse(localStorage.getItem(key) || 'null') } catch (e) {}
  var theme = saved && themes.indexOf(saved) !== -1 ? saved :
    (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
  themes.forEach(function(t) {
    if (t === theme) document.documentElement.classList.add(t)
    else document.documentElement.classList.remove(t)
  })
})()
`

export const themes = ["light", "dark"] as const
export type Theme = (typeof themes)[number]

const STORAGE_KEY = "mdedit-theme"

// Always start "light" on server and client so hydration matches the prerendered HTML.
// The pre-paint script already put the real theme class on <html>; useTheme().syncTheme()
// (called on mount) moves this signal to it.
const [theme, setThemeSignal] = createSignal<Theme>("light")

function applyTheme(t: Theme) {
  if (typeof document === "undefined") return
  for (const name of themes) {
    if (name === t) document.documentElement.classList.add(name)
    else document.documentElement.classList.remove(name)
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(t))
  } catch {
    /* ignore */
  }
}

export function useTheme(): {
  theme: () => Theme
  setTheme: (t: Theme) => void
  toggleTheme: () => void
  syncTheme: () => void
} {
  const setTheme = (t: Theme) => {
    setThemeSignal(t)
    applyTheme(t)
  }
  return {
    theme,
    setTheme,
    toggleTheme: () => setTheme(theme() === "light" ? "dark" : "light"),
    syncTheme: () => {
      if (typeof document === "undefined") return
      const actual: Theme = document.documentElement.classList.contains("dark") ? "dark" : "light"
      if (theme() !== actual) setThemeSignal(actual)
    },
  }
}
