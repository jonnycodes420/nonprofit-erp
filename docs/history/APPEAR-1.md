# APPEAR-1 · Light, dark, and no more mint (21 Dec 2026)

Each person can set Steward to Light, Dark or Match my computer. The brief asked for a move, not a redesign.

- **The tokens became CSS variables with the light value as the fallback.** `T.white` is `var(--t-white,#ffffff)`. Nothing
  re-renders on a switch, a page with no sheet is light, and a box marked `data-theme="light"` drops back to light, which is
  how a donor's page stays a donor's page inside a dark editor.
- **The names were the hard part.** `T.white` was used as a card and as the words on a button; `T.greenDk` as a fill and as a
  link. Two roles that share a light value need two names before there can be a second theme: `onFill`, `greenText` and the
  rest exist for that, and `tests/palette.test.js` refuses a fill used as a text colour.
- **No flash means deciding before the page draws.** A fixed inline script in app.html reads the choice kept in the browser.
  The Content-Security-Policy lets it run by its hash, and the build fails with the new hash if the script is edited.
- **Text size had to be rem in 300 files.** A build step turns px text sizes into rem in staff files, so nobody has to
  remember, and a donor's page is not read by it.
- **A walk that clicks nothing passes.** The first crawl of dialogs in dark reported 247 screens and one fault. Its selector
  was malformed, every click failed, and the script swallowed the error, so it had read the same plain screens over and
  over. The screenshots showed it. Counting clicks that changed the screen, the same crawl found nine real faults (words the
  colour of their card in the editors' rail, a green backdrop behind every dialog). Count what a walk did, not what it opened.
- **A colour read mid-fade is neither theme.** The smoke walk turns transitions off while it reads.
- The marketing site keeps its own palette (LANDING-6 and LANDING-7) and has no dark mode.
