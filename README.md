# mdedit

A very fast, GitHub-flavored markdown editor. Quick and easy — not a startup, just a small tool you won't forget.

Made for quickly writing markdown when you need to. Open it, type, done.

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

## Tests

```sh
bun test
bun run check
bun run lint
```

## Build

```sh
bun run build
bun run preview
```

## License

MIT — made by [Blankeos](https://github.com/blankeos) (Carlo Taleon).
