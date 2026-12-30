# FIX-165 · Undo in the page editor (after part C)

29 Dec 2026. Found on staging by the fleet (FIX-165-F8), and two more like it in the review.

**What it does.**
- A save's answer is laid into the settings on her screen by comparing them with what that save sent (`catchUp` in `client/src/lib/onlyChanged.js`, used by `useSettingsSave.js`), so whatever she changed since stays hers. Blocks already worked this way.
- A design choice that is gone from her screen is sent as null, which the server reads as Steward's own choice (`settingsToSend`).
- A form nobody had set is one nobody set again after Undo: `formSet: false` takes the mark off the draft (`server/give/pages.js`), so Publish leaves the page's form alone.

**Test.** `tests/lib/fix165OlderPage.js` §22, run by `giveedit1-pages`. Four checks, all red before their fix.
