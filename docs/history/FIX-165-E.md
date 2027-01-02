# FIX-165 · Undo for words typed on the page itself (after part D)

31 Dec 2026. The fleet's second walk of FIX-165-F8: a word added to the headline stayed after Undo.

**Cause.** `InlineText.jsx` told its words again when the caret left them. Pressing Undo takes the caret out first, so
that telling became a new step holding the words as they stood, and Undo took back that step: nothing changed. Only
typing in the last 0.8 seconds escaped it. With the caret left in the words, leaving them later put the undone word back.

**What it does.** Leaving the words tells nothing unless they differ from what was last told, and it puts in a value that
arrived while the caret was there.

**Test.** `tests/lib/fix165OlderPage.js` §22, run by `giveedit1-pages`: typed key by key on the page, undone at once,
after a pause, and with the caret still in the words. Red before the fix (the last two). The earlier checks filled the box
beside the page, which never had the fault.
