# A donor's emailed link opens the donor portal, and a video can be saved on a donor page

2026-12-29. Found on a private copy of main by the walk of donors' own pages, before any Ship.

**What was wrong.** FIX-199 (PR 1060) moved the donor's stop, pause and amount out of `server/give/portal.js` and took
`portalTimeline` out of the file's list from ctx. The sign-in and the impact update still used it. The sign-in used up the link,
set the cookie, then answered 500, and the page said "Link expired". `parseVideoRef` in `server/give/helpers.js` had the same fault:
`routes/give.js` hands it over on ctx and the file never took it, so every save of a page with a Video block failed.

**Why nothing caught it.** The client has had ESLint's `no-undef` since BUILD-21; the server had nothing. The suites that open the
portal write a session row themselves, so none went through the emailed link.

**What it does now.** Both names are back on their lists. `scripts/ci/undef-scan.js` runs the same `no-undef` over every file the
server runs (1,955), in the quick checks, with nothing let off. Those two names were all it found.

**Proven able to fail.** `tests/portal-signin.test.js`: 6 of 8 red on main at 673c7a9. The scan names all four lines there.
