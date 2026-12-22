# THREAD-4 · The morning email tells her who to call today and why

**Why.** The morning email was a backlog: Thread steps, tasks, readouts and a team roll-up, under a header that drew a
hard black band in Outlook (a CSS background it does not paint). It told her what was late, not who to call or why, and
its list could disagree with Home's five.

**What changed.**
- `server/mail/morningToday.js` is the one builder: the tick (`runMorningBriefForOrg`), Settings' preview and the test send
  all render from it. The five and the meetings are Home's own routes (`/home/five`, `/home/cards`) read in-process as the
  person, so the email cannot rank differently from Home. The notice picks the larger in dollars of two computed facts
  (her calls last month against the people not called; the season against last year by this date), each only when its
  rows are enough. No cause is stated: the mockup's "Your calls are working" was left out.
- The photo is an `<img>` on top with the greeting on an ink band below, every band naming its own `bgcolor`. The mail cut
  of a landscape is a 1200x560 JPEG (`?mail=1`, 28 to 81 KB); WebP stays for the app.
- Never-send is Kind only (ORG-1: no org id in app code). Staging's walk org is now Kind Fixture
  (`scripts/ops/thread4-walk-kind.js` once, and `staging-seed.js` on every rebuild). An inferred kind never silences an org.
- The old suites that pinned the backlog (tidy1, flows7 §5, flows9 §1, top100 §6, fix34/e §3) now pin the new shape: the
  task count is in the quiet line by Tasks' own rule, and no team row exists to disagree with Tasks.
- Settings → My email keeps one section tick (Your day); the other four are stored and ignored.
- The setup list's photo step, Skip included, and two deep links the email's buttons need.

**What was learned.**
- `?` in SQL text is the query helper's placeholder, so the JSONB `?` operator breaks a query (`meta ? 'five'`): use
  `meta->'five' IS NOT NULL`.
- An email that renders the same five as Home is easiest when it does not compute them: read the route as the person.
