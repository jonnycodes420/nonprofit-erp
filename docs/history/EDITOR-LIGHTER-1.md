# EDITOR-LIGHTER-1: the giving page editor is lighter

After PR 1080 the page editor's first load measured 304.8 KB on main against a ceiling of 305, so the next
small change anywhere in it would have turned `page-budget` red. The ceiling did not move.

- The editor needed two small things from `pages/VolunteerPage.jsx` (`pageVarsFor`, `PAGE_BUTTON_CSS`) and
  downloaded the whole public page to get them. They now live in `lib/pageVars.js`, unchanged.
- Four small files that always travel with others are joined in `scripts/chunks.mjs`, since each request
  carries about 1.4 KB of headers.

The first load is now 295.9 KB. `page-budget` also refuses the volunteer page's code in the giving page
editor; that check is red on main's build before this change.
