import { type Accessor, createEffect, createSignal } from "solid-js"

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

function readInitial(): Theme {
  if (typeof document === "undefined") return "light"
  return document.documentElement.classList.contains("dark") ? "dark" : "light"
}

const [theme, setThemeRaw] = createSignal<Theme>(readInitial())

createEffect(() => {
  if (typeof document === "undefined") return
  const t = theme()
  themes.forEach((name) => {
    if (name === t) document.documentElement.classList.add(name)
    else document.documentElement.classList.remove(name)
  })
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(t))
  } catch (_e) {}
})

export function useTheme(): {
  theme: Accessor<Theme>
  setTheme: (t: Theme) => void
  toggleTheme: () => void
} {
  return {
    theme,
    setTheme: (t) => setThemeRaw(t),
    toggleTheme: () => setThemeRaw(theme() === "light" ? "dark" : "light"),
  }
}
