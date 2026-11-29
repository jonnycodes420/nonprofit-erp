## GUARD-1 · No control ships unwired, and a bug the fleet found never comes back (2026-11-29)

Classes 6 and 7 of the seven (Jarvis, 29 Nov). The fleet kept finding controls that did nothing, and bugs that came back after a build had fixed them. Each was patched on its own screen, and the next one shipped. GUARD-1 puts both rules in one place and has the machine enforce them.

- **Every control is clicked in CI.** Smoke-walk's last leg (`tests/lib/deadControlWalk.js`) opens Home, every rail tab, a donor profile and each of its tabs, Lost and Found, and Home as staff without Major Gifts. On each screen it clicks every enabled button, link and menu item, one level into any dialog a click opens. A click fails when nothing happens within 2 s: no request, no dialog or file chooser, no navigation, and no change to the page. `tests/lib/deadControls.js` is the pass.
  - Real links count without a click.
  - Sending, charging and signing out are never clicked.
  - A destructive control has to ask first.
- **A control can't be written without its behaviour.** arch-check's `unwired-controls` is a hard rule at 0. It fails on a `<button>` with no onClick, no `type="submit"`, and no disabled-with-a-title, and on an `<a>` with no href. `disabled-no-reason` is a ratchet: 511 disabled buttons today don't say why, and a new one fails.
- **Fleet FAILs are tests.** `tests/fleet/<fleet ID>.test.js`, run by `tests/fleet.test.js`. GUARD-1 seeds the folder with the 16 fixed IDs that can be checked at the API level.
- **The seven classes** are in ARCHITECTURE.md, each with its rule, its guard and its owner. Every brief now names its class (`docs/briefs/TEMPLATE.md`).

What the pass found on its first run, beyond the fleet's five, all fixed:
- the task checklist's Add with nothing typed;
- Copy, in 40 places, when the browser refused the clipboard: every one said nothing. One fix covers them all: `client/src/lib/copyFallback.js` falls back to the older copy command at boot;
- the middle of an event card, where a tile swallowed the click;
- four choice buttons that didn't say they were already chosen;
- Branding's preview button.

Left for the brief that owns confirm and undo (the pass logs these as NOTE, it doesn't fail on them): Journeys' "Remove it" deletes a journey at once, and a profile tag's ✕ removes the tag at once.

Why "a refused move says so": Home's "Open the pipeline" called `navigateTo("majorgifts")`. For somebody without Major Gifts, NAV-2's `routeMajorGifts` turned that into Home, and she was already on Home, so the click did nothing at all. The general rule is that a move a person may not make says why, where she clicked.
