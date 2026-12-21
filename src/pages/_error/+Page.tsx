import { Show } from "solid-js"
import { usePageContext } from "vike-solid/usePageContext"

export default function Page() {
  const { is404 } = usePageContext()
  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,500&family=JetBrains+Mono:wght@400;500&display=swap');
        :root {
          --paper: #f6f2e9;
          --ink: #1c1917;
          --ink-soft: #44403c;
          --muted: #6f6659;
          --rule: #ddd5c5;
          --accent: #b4451f;
          color-scheme: light dark;
        }
        @media (prefers-color-scheme: dark) {
          :root {
            --paper: #16140f;
            --ink: #ece6d6;
            --ink-soft: #c8c1ad;
            --muted: #a39a86;
            --rule: #2e2a20;
            --accent: #e87a4a;
          }
        }
        html, body { margin: 0; background: var(--paper); color: var(--ink); }
        body { font-family: 'Newsreader', Georgia, serif; -webkit-font-smoothing: antialiased; }
        .err {
          min-height: 100dvh;
          display: grid;
          place-items: center;
          padding: 2rem 1.25rem;
        }
        .err-inner { max-width: 28rem; text-align: center; }
        .err-brand {
          font-family: 'Instrument Serif', Georgia, serif;
          font-style: italic;
          font-size: 1.7rem;
          color: var(--ink);
          text-decoration: none;
          display: inline-block;
          margin-bottom: 3rem;
        }
        .err-brand .dot {
          display: inline-block;
          width: 5px;
          height: 5px;
          border-radius: 999px;
          background: var(--accent);
          margin-left: 2px;
          vertical-align: 4px;
        }
        .err-code {
          font-family: 'JetBrains Mono', monospace;
          font-size: 0.68rem;
          letter-spacing: 0.2em;
          text-transform: uppercase;
          color: var(--accent);
          margin: 0 0 0.7rem;
        }
        .err h1 {
          font-family: 'Instrument Serif', Georgia, serif;
          font-weight: 400;
          font-size: clamp(2.4rem, 7vw, 3.4rem);
          line-height: 1.05;
          margin: 0 0 0.6rem;
        }
        .err p { color: var(--muted); font-size: 1.05rem; line-height: 1.5; margin: 0 0 1.6rem; }
        .err a.btn {
          display: inline-block;
          font-family: 'JetBrains Mono', monospace;
          font-size: 0.7rem;
          letter-spacing: 0.04em;
          color: #fff8f0;
          background: var(--accent);
          text-decoration: none;
          padding: 0.6rem 0.9rem;
          border-radius: 6px;
          transition: filter 140ms ease;
        }
        .err a.btn:hover { filter: brightness(1.07); }
        .err a.btn:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
        @media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
      `}</style>
      <main class="err">
        <div class="err-inner">
          <a class="err-brand" href="/">
            mdedit
            <span class="dot" />
          </a>
          <Show
            when={is404}
            fallback={
              <>
                <p class="err-code">500 / error</p>
                <h1>Something went sideways.</h1>
                <p>Try reloading the editor — your draft is saved in this browser.</p>
              </>
            }
          >
            <p class="err-code">404 / not found</p>
            <h1>This page is a blank page.</h1>
            <p>
              The address doesn't match anything here. Head back to the editor and keep writing.
            </p>
          </Show>
          <a class="btn" href="/">
            Open the editor
          </a>
        </div>
      </main>
    </>
  )
}
