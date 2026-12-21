// @ts-nocheck -- runs in ServiceWorkerGlobalScope, which this project's tsconfig/lib doesn't type.
/**
 * mdedit service worker — offline app shell for production builds.
 *
 * Registered only in production (see src/pwa/register.ts), so `vike dev` is never
 * intercepted. Dependency-free, hand-written JS.
 *
 * Strategy:
 *  - Navigations: network-first. The bare app shell ("/") is refreshed in the
 *    background and used as the offline fallback. Query-string navigations such as
 *    "/?content=..." or "/?url=..." are NEVER written to a cache: they can carry
 *    someone's document text and must stay network-only.
 *  - Hashed build assets ("/assets/*"): cache-first. Filenames are content-hashed,
 *    so a cached copy is always correct for that URL.
 *  - Static public files (manifest, icons, og image): stale-while-revalidate.
 *  - Google Fonts: network-first for the stylesheet (fonts.googleapis.com),
 *    cache-first for the immutable font files (fonts.gstatic.com). Opaque
 *    ("no-cors") font responses are handled explicitly — they have status 0.
 *  - "/api/*": never intercepted, never cached. Always live network.
 *  - Caches are versioned and old "mdedit-*" caches are removed on activate.
 */
const SW_VERSION = "v1"
const CACHE_PREFIX = "mdedit-"
const SHELL_CACHE = `${CACHE_PREFIX}shell-${SW_VERSION}`
const RUNTIME_CACHE = `${CACHE_PREFIX}runtime-${SW_VERSION}`

/** Resolve an app-relative path against the worker's origin (absolute URLs are safe cache keys). */
function absoluteUrl(path) {
  return new URL(path, self.location.origin).href
}

const SHELL_URL = "/"
/** Minimal set needed to boot the app and show a proper icon offline. */
const PRECACHE_URLS = [
  SHELL_URL,
  "/manifest.webmanifest",
  "/favicon.svg",
  "/apple-touch-icon.png",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
]

/** Same-origin static files served with stale-while-revalidate. */
const STATIC_PATHS = new Set([
  "/manifest.webmanifest",
  "/favicon.svg",
  "/favicon.ico",
  "/apple-touch-icon.png",
  "/og.png",
  "/robots.txt",
])

const FONT_CSS_HOST = "fonts.googleapis.com"
const FONT_FILE_HOST = "fonts.gstatic.com"

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE)
      // Fetch each entry individually: cache.addAll() is atomic, so a single
      // transient failure would abort the whole install. Best-effort precache
      // instead, bypassing the HTTP cache so the shell is fresh for this version.
      await Promise.all(
        PRECACHE_URLS.map(async (path) => {
          try {
            // Absolute URL as both request and cache key.
            const request = new Request(absoluteUrl(path), { cache: "reload" })
            const response = await fetch(request)
            if (response && response.ok) await cache.put(request, response)
          } catch {
            /* offline / transient error: runtime caching will fill this in later */
          }
        })
      )
      // Safe to activate immediately: navigations are network-first and runtime
      // assets are content-hashed under a fresh, empty versioned cache.
      await self.skipWaiting()
    })()
  )
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL_CACHE, RUNTIME_CACHE])
      const keys = await caches.keys()
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && !keep.has(key))
          .map((key) => caches.delete(key))
      )
      await self.clients.claim()
    })()
  )
})

// ---------------------------------------------------------------------------
// Cache helpers
// ---------------------------------------------------------------------------

/** True when a response is worth storing (opaque no-cors responses have status 0). */
function isCacheable(response) {
  if (!response) return false
  if (response.type === "opaque") return true
  return response.ok && response.status === 200
}

/** Queue a cache write so the fetch event's lifetime covers it. */
function track(background, promise) {
  background.push(Promise.resolve(promise).catch(() => {}))
}

function offlineAssetResponse() {
  return new Response("", { status: 504, statusText: "Offline" })
}

function offlineDocumentResponse() {
  return new Response(
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>mdedit — offline</title><body style="margin:0;display:grid;place-items:center;min-height:100vh;background:#f6f2e9;color:#1c1917;font-family:Georgia,serif;text-align:center;padding:2rem"><main><h1 style="font-size:2rem;margin:0 0 .5rem">mdedit is offline</h1><p style="color:#6f6659;margin:0">Open mdedit once while online to cache it for offline use.</p></main></body></html>',
    {
      status: 503,
      statusText: "Offline",
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    }
  )
}

// ---------------------------------------------------------------------------
// Strategies
// ---------------------------------------------------------------------------

/**
 * Network-first navigation with cached app-shell fallback.
 * Only the bare shell (no query string) is stored, and only on a 200 same-origin
 * response, so shared links like "/?content=..." never leak into the cache.
 */
async function handleNavigation(request, background) {
  const url = new URL(request.url)
  const isBareShell = url.origin === self.location.origin && url.pathname === "/" && !url.search

  try {
    const response = await fetch(request)
    if (isBareShell && isCacheable(response) && response.type === "basic") {
      const copy = response.clone()
      const shellUrl = absoluteUrl(SHELL_URL)
      track(background, caches.open(SHELL_CACHE).then((cache) => cache.put(shellUrl, copy)))
    }
    return response
  } catch {
    const cache = await caches.open(SHELL_CACHE)
    const cached =
      (await cache.match(absoluteUrl(SHELL_URL))) ||
      (await cache.match(absoluteUrl("/index.html")))
    return cached || offlineDocumentResponse()
  }
}

/** Cache-first for content-hashed build assets. */
async function cacheFirst(request, cacheName, background) {
  const cache = await caches.open(cacheName)
  const cached = await cache.match(request)
  if (cached) return cached

  try {
    const response = await fetch(request)
    if (isCacheable(response) && response.status !== 206) {
      const copy = response.clone()
      track(background, cache.put(request, copy))
    }
    return response
  } catch {
    return offlineAssetResponse()
  }
}

/** Network-first with cache fallback (used for the Google Fonts stylesheet). */
async function networkFirst(request, cacheName, background) {
  const cache = await caches.open(cacheName)
  try {
    const response = await fetch(request)
    if (isCacheable(response) && response.status !== 206) {
      const copy = response.clone()
      track(background, cache.put(request, copy))
    }
    return response
  } catch {
    const cached = await cache.match(request)
    return cached || offlineAssetResponse()
  }
}

/** Stale-while-revalidate for unhashed static public files. */
async function staleWhileRevalidate(request, cacheName, background) {
  const cache = await caches.open(cacheName)
  const cached = await cache.match(request)

  const network = fetch(request)
    .then((response) => {
      if (isCacheable(response) && response.status !== 206) {
        const copy = response.clone()
        track(background, cache.put(request, copy))
      }
      return response
    })
    .catch(() => null)

  if (cached) {
    track(background, network.then((response) => response?.body?.cancel()))
    return cached
  }

  const response = await network
  return response || offlineAssetResponse()
}

// ---------------------------------------------------------------------------
// Fetch routing
// ---------------------------------------------------------------------------

function routeFetch(request, background) {
  if (request.method !== "GET") return null
  // Range requests bypass the cache (e.g. media seeking, partial downloads).
  if (request.headers.has("range")) return null

  let url
  try {
    url = new URL(request.url)
  } catch {
    return null
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null

  if (url.origin === self.location.origin) {
    // API calls always go straight to the network and are never cached.
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return null

    if (request.mode === "navigate") return handleNavigation(request, background)
    if (url.pathname.startsWith("/assets/")) return cacheFirst(request, RUNTIME_CACHE, background)
    if (STATIC_PATHS.has(url.pathname) || url.pathname.startsWith("/icons/")) {
      return staleWhileRevalidate(request, RUNTIME_CACHE, background)
    }
    // Anything else same-origin: default browser handling.
    return null
  }

  // Google Fonts stylesheet and font files (the only cross-origin requests the app makes).
  if (url.hostname === FONT_CSS_HOST) return networkFirst(request, RUNTIME_CACHE, background)
  if (url.hostname === FONT_FILE_HOST) return cacheFirst(request, RUNTIME_CACHE, background)

  return null
}

self.addEventListener("fetch", (event) => {
  const background = []
  const responsePromise = routeFetch(event.request, background)
  if (!responsePromise) return

  event.respondWith(responsePromise)
  // Keep the worker alive for background cache writes, attaching waitUntil
  // synchronously while the event is still active.
  event.waitUntil(
    responsePromise.then(
      () => Promise.allSettled(background),
      () => Promise.allSettled(background)
    )
  )
})
