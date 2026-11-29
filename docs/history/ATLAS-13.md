# ATLAS-13 · Atlas says the same thing the screen says, in whole sentences

28 Nov 2026. From Jarvis's competitor report (Big bet 4), the Nov 27 walk and the Sat 28 Nov lead. Each item was
reproduced on staging (ebe3f14, the walker, org_stagewalk, real clicks in Playwright) before it was changed; Harborlight
was read only by SELECT.

- **One lapsed, said one way.** "How many donors lapsed in 2025?" answered today's rolling Lapsed list; LYBUNT said
  "last fiscal year" with no year; retention said "Retention is no figure yet". Lapsed is counted over 12 rolling
  months, so a year said with it now reads Reports > LYBUNT for that year (`?year=&yearMode=`) and says so. LYBUNT and
  SYBUNT name the report's own spans ("Counted in fiscal year 2026–27, July to June: each gave in fiscal year
  2025–26 …"), Lapsed names its window, retention names both years and its two counts (`server/atlas/periodWords.js`,
  `retentionAsk.js`). `assertSurfacesAgree` asks Atlas for LYBUNT, lapsed and a calendar-year total against the key.
- **Whole sentences.** A conversation note was quoted to its 160th character with the quote open, and Atlas's activity
  log cut every line at 400 characters ("Counted in fiscal years, one ro"). `server/donors/briefWhole.js` checks every
  line of Atlas's brief and every Brief me section (starts as a sentence, names what it refers to, closes its quotes,
  ends with a full stop, doesn't end on a leading word); a failing line takes its template sentence, a failing Brief me
  section the template's section. Lines are stored up to 1,200 characters, cut after a whole sentence.
- **One next move.** The brief read the tasks table for its "Next step" (a second rule): a next-step task the profile
  rail folds into its thread showed in Atlas and nowhere else. `nextMoveOf({ withStep })` now returns the rail's first
  open item (the `/threads` composer), and the brief reads only that.
- **Totals for a period.** "How much did we raise in 2026?" was read by the campaign reader as a name ("2026" matched
  Annual Fund 2026). `server/atlas/orgTotal.js` reads a calendar year, a fiscal year, since a date, a month, a quarter or
  a range before any campaign; the figure is the `gifts` figure source (the rows it opens are the same computation).
  "This year" alone stays with Ask (fiscal), one reading of those words.
- **Staging's AI.** Staging has no Anthropic key; its Atlas header now says "AI is off on staging, so these answers are
  the template ones". The key is Jonathan's step (`docs/needs-jonathan/ATLAS-13.md`).
- **The conversation and the goal.** "list them" walks the conversation back to the latest answer with people
  (`listBack.js`). "What's left for Annual Fund", "how much do we have left for the year-end goal", "how much more do we
  need for year-end" are one shape (`goalWords.js`); of two matching goals a "left" question takes the running one. A
  "who gave in January 2026" list shows each person's money in January 2026, never a last gift dated after it.
- **Top 100 on prod.** Prod had POLISH-15's fix; the difference was the surface. The fleet asked in the Ask box
  (Home's question box, Reports' Ask: `POST /ask`), which never read the Top 100 switch. It now says the same off line.
