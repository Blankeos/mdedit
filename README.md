# mdedit

A very fast, GitHub-flavored markdown editor. Quick and easy — not a startup, just a small tool you won't forget.

Made for quickly writing markdown when you need to. Open it, type, done.

**Live:** [mdedit.carlo.tl](https://mdedit.carlo.tl)

## Features

- ⚡ Instant live preview, or unified Notion-style editing
- 🐙 GitHub-flavored markdown: tables, task lists, alerts (`> [!NOTE]`), code blocks, strikethrough
- 🔗 Open a link to a markdown file (GitHub file links, gists and raw URLs work) — via **Open link**, `?url=`, or `?content=<link>`
- 📝 Pass markdown directly with `?content=...` in the URL — it renders immediately
- 📤 Share a link to the current document, copy markdown, download `.md`, or drop a markdown file in
- 💾 Drafts save automatically in your browser (and survive a refresh)
- 🌗 Light/dark theme, responsive split view on phones, keyboard shortcuts (`⌘/Ctrl + B`, `I`, `E`, `K`, `S`)
- 🪶 Tiny, no accounts, no clutter

## Usage

```sh
bun install
bun dev
```

Then open the page. Try:

```
/?content=%23%20Hello%20world
/?content=https://github.com/Blankeos/mdedit/blob/main/README.md
/?url=https://raw.githubusercontent.com/Blankeos/mdedit/main/README.md
```

## How it works

- **Markdown is the source of truth.** Split mode edits the markdown source directly and renders a sanitized live preview. Unified mode edits a rich Tiptap document that parses and serializes back to markdown; if you only view it and switch back, your original formatting is left untouched.
- **Links:** GitHub/Gist/Bitbucket/GitLab links are normalized to their raw file URLs. The browser fetches the file directly when the host allows it (so static hosting works); when a server is running, `/api/fetch` is used as a fallback with SSRF protections, redirect checks and a 1.5 MB limit.
- **Drafts:** saved in `localStorage` (`mdedit-doc`, 350 ms debounce). Theme and layout preferences are stored alongside them.
- **Deployment:** `bun run build` outputs a static app to `dist/client`; `bun run preview` serves it locally.

## Tests & checks

```sh
bun test        # markdown + link/SSRF unit tests
bun run check   # tsc --noemit
bun run lint    # biome
bun run build
```

## License

MIT — made by [Blankeos](https://github.com/blankeos) (Carlo Taleon).
