# FIX-165 · Undo while a save is on its way (after part C)

29 Dec 2026. Found on staging by the fleet (FIX-165-F8): a word typed again, Undo once, and the headline lost the word for a moment, then had it again, on the screen and on the published page.

**Cause.** A save's answer is laid into the settings on her screen, and what she changed since is meant to stay hers. "Changed since" was asked against the server's answer before that save (`known`), not against what the save sent. Undo puts a setting back to exactly that older value, so it read as "not changed" and the answer put the new one back. The same happened to any choice picked again within the save, the fund too. It came with FIX-165 part A.

**Fix.** `catchUp` compares with what that save sent (`client/src/lib/onlyChanged.js`, `useSettingsSave.js`). Blocks were never open to it: their answer is taken only when nothing changed since.

**Test.** `tests/lib/fix165OlderPage.js` §22, run by `giveedit1-pages`: each save held for 1.5 seconds, then Undo, then a fund picked away and back. Both were red before the fix. The existing Undo check pressed it after the save had finished, so it couldn't see this.
