import type { Config } from "vike/types"
import vikePhoton from "vike-photon/config"
import config from "vike-solid/config"

// Default config (can be overridden by pages)
export default {
  extends: [config, vikePhoton],
  prerender: true,
  // We emit our own viewport meta (with viewport-fit=cover) through vike-metadata-solid;
  // disable vike-solid's default so the page only has one.
  viewport: null,
  photon: {
    server: "../server/server.ts", // Recommended: relative to this file.
  },
} satisfies Config
