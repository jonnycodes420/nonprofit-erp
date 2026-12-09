# HONEST-10 · every family on /status stores a check on schedule and says why a percentage dropped; every number that differs from a neighbour's says what it counts; the legal pages name the services Steward actually uses

**Why.** The fleet's nights of 6 to 8 Dec found /status reading "Something is affected" while nothing was, five counts
that disagreed with a neighbour and said nothing about it, erased people still on two volunteer lists, and Terms that
named the wrong database host. Each item was reproduced first: staging as the walker in org_stagewalk, staging data read
by SELECT only, and a local build on a fixture shaped like the fleet's description. Every test below was run against
origin/main (a detached worktree on its own database) and was red there.

1. **Stripe gift sync's collapse was the guard misreading a deliberate removal.** The two "charges without a gift" were
   the walker's own $10 monthly test gifts (Dec 7 06:48, Dec 8 14:39 UTC). The webhook recorded both gifts. Minutes
   later the walker cancelled the plan and deleted the gift (`DELETE /gifts/:id`, snapshot in `write_effects`, never
   undone). The charge stayed succeeded in Stripe, so the hourly reconciliation counted it missing for its 72-hour
   window, and every minute's status check stored "degraded": Dec 7 29.4%, Dec 8 0%. The guard text glued "found no
   charge without a gift" to "A charge reached Stripe without a gift".
   *Now:* the guard looks for a removal still on file (`gift_delete`, not undone, naming the PaymentIntent) before
   counting a charge as missing. Such a charge is named (`removedByHand`) and kept out of the count. Undo the delete and
   it is simply a gift again. `server/admin/statusDips.js` builds the status line, one sentence either way. Each /status
   card now carries its own "why it dipped" lines (`dipsOf`), read from what the failing checks stored. Each "says"
   sentence now says what is measured and what working means.
   *The Nov 29 to Dec 6 gap:* checks were stored every minute, as "unknown" ("No live giving-source connection to
   measure yet."), while `processGivingSources` ran and passed four times a day. HONEST-9's quiet state applies from
   Dec 7. The gap sentence now tells "no checks were stored" apart from "checks were stored but none measured anything".
   `scripts/ops/honest10-repair.js` restates the old rows from the sync's own run log (dry run by default; Jonathan's to
   apply).
2. **Billing's order** says the rule: "$249 a month, or $2,490 a year (ten months' price for twelve months, about
   $207.50 a month)" (`shared/pricing.js` `ANNUAL_WORDS`). The price is unchanged. HONEST-9's record count still holds:
   the paragraph and the band read the same count.
3. **Each count names its population.**
   - *Live giving pages:* the tile counted active pages and the list drew Live on any page that wasn't a Draft, archived
     pages included. Both now read `server/give/pageLive.js` `isLivePage`, and the tile says what it counts.
   - *The ladder's "middle gift of the last 337":* it counted gifts of people since deleted and gifts dated after today
     (staging: 63 and 3). It now reads `GIFT` and `LIVE`, and its sentence names the 24 months and what is left out.
   - *Recurring "Change this month":* the offline half left deleted people out and the card half did not. Both read
     `households.PERSON` now, as the monthly total does, and the card has a "?" with its sentence. A plan started and
     stopped in one month is in both New and Canceled, and the sentence says so.
   - *Bookkeeper fund rows 253 vs 249:* this is legitimate. A split gift is counted once in each fund it went to. The
     list says so, with the numbers.
4. **Erased people stay erased.** The volunteer ask list and the Hours report left out deleted people but not erased
   ones (an erased person is not deleted). Both now leave them out. The Hours report keeps their hours in every total, as
   one line, "From people since erased", with no name, email or link.
5. **The legal pages agree with the stack.** Production's `DATABASE_URL` host is Supabase's pooler, read as a host name
   only; staging's database is Railway's Postgres. The decisions file says so now. Terms and Privacy are in a separate
   PR held for Jonathan's approval (`docs/needs-jonathan/HONEST-10.md`). Five help articles named the old "Gifts &
   pledges" tab, and the donor-profile article listed ten tabs from before PROFILE-2. They now name the Giving tab and
   the profile's own tabs. Rebuilding the support index showed that `faqs.js`'s extensionless import (#696) could not
   load in Node, so it can't have been rebuilt since; that import is fixed.
6. **Small misreads.**
   - Gift History has Type (what was given) and How often (one-time, recurring, pledge payment). `shared/giftWords.js`
     has `giftKindLabel` and `giftFrequencyLabel`.
   - "Meetings by staff member" sits below the dashboard or report that is open.
   - A mailing draft started by staff could only be deleted by an admin. Any user who can write can now delete a draft,
     into the trash with Undo; anything past draft stays admin-only.

**HONEST-10b, found by the post-merge staging walk.** The Live giving pages tile's sentence reached the API but not the
screen: `StatTile` drew a definition only inside its rows panel, and this tile has no rows source. The tile now draws a
"?" with the sentence whenever it has no panel to hold it. The fleet test renders the real `StatTile` (esbuild, as
devboard1 does), because an API check could not see the drawn shape; with `StatTile` exported but no "?", it is red.
