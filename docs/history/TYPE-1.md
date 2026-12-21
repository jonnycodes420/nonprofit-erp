# TYPE-1 · the app in Besley and Jost (21 Dec 2026)

One sentence: every screen in the app, the sign-in page and every email Steward sends to staff are set in Besley and Jost, the
same as the public site, with nothing jumping as the fonts load.

- **The tokens are `--font-serif` and `--font-sans`,** on `:root` in `client/index.html`. About 145 files named DM Serif Display, DM
  Sans, Lora, Fraunces, Playfair or Inter; none of the staff ones does now. APPEAR-1 builds on these names.
- **The app has its own cuts of the public site's files, under names of their own.** The public site's Besley and Jost could not be
  dropped in unchanged. Their line boxes are 22% and 11% taller than DM's, so every headline with no line-height grew. Safari has no
  `ascent-override`, so the old metrics are written into the files. The app says 600 to 800 in a great many places, so Jost's axis
  stops at 500 and answers for the rest. The names differ ('Besley App') because the public site and the app can share one document.
- **Besley is drawn at .89.** At full size it ran 13% wider than DM Serif Display, and one-line headings broke: "Welcome back." at
  1440, the greeting on a phone, "Major gifts". One number in the file (units per em) puts its capitals at DM Serif's height and
  its words at DM Serif's width, so no heading had to be patched.
- **Clipping.** Every tab at 1440 and 390 was measured against main: nothing is newly cut off. The app has no
  `background-clip:text`, so PR #872's room was not needed anywhere.
- **Buttons were in Arial.** A browser gives a button its own font unless told otherwise; dozens in the app were never told.
- **What the codemod got wrong:** it moved the org's own look fonts (Lora in `looks/`) and a donor page's thumbnail turned Besley.
  A walk that listed every typeface on every screen caught it. Donor pages are now the same as main, face for face.
- **Seven staff pages and the offline page still asked Google for fonts.** They don't now.
- **Emails:** the faces are added at the one Resend client, only to a message that names them, hidden from Outlook on Windows (which
  would draw Times). `/fonts/` sends `Access-Control-Allow-Origin: *`, because a mail app reads a font from another origin.
