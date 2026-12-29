# FIX-165 · Undo in the page editor (after part C)

29 Dec 2026. Found on staging by the fleet (FIX-165-F8).

**Fix.** A save's answer is laid into the settings on her screen by comparing them with what that save sent (`catchUp` in `client/src/lib/onlyChanged.js`, used by `useSettingsSave.js`), so whatever she changed since stays hers. Blocks already worked this way.

**Test.** `tests/lib/fix165OlderPage.js` §22, run by `giveedit1-pages`. Two checks, both red before the fix.
