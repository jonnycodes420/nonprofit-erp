# HONEST-10 · For the fleet

**Surfaces changed:**
- /status: each card's sentence says what is measured and what "working" means. Under a card that dipped in the last
  14 days, up to four lines say why: "Dec 8: 0% of 1,456 checks found it working; 1,456 said: …", or "Nov 29 to Dec 6:
  checks were stored every day and none measured anything; they said: …". Stripe gift sync's line is one sentence. A
  gift a person deleted is named ("… gift was removed by a person in Steward; the money is still in Stripe, so it is named
  here and not counted as missing"), never counted as an unrecorded charge.
- Settings → Billing (the signed order): "$249 a month, or $2,490 a year (ten months' price for twelve months, about
  $207.50 a month)".
- Fundraising → Overview: "Live giving pages" has a "?" saying what it counts. Campaigns & pages: Live only on a published
  giving page. An archived page reads "Archived · closed".
- A giving page with Suggest amounts on: "…the middle of the N gifts given in the last 24 months was $X. Credits, refunds,
  gifts dated after today and gifts from people since deleted are left out."
- Recurring: "Change this month" has a "?" with its sentence. A deleted person's plan moves neither New nor Canceled.
- Reports → Bookkeeper (and Finance → Monthly close): under Totals by fund, when a gift is split, "A gift split across
  funds is counted in each fund it went to, so these counts add to N for M gifts (K split gifts). …"
- Volunteers: "Which volunteers should we ask to give?" never names an erased record. Hours report: "From people since
  erased" is one line; the header reads "X hours between … : Y from N people and Z from people since erased."
- Donor profile → Giving → Gift History: **Type** and **How often** are two columns.
- Reports: "Meetings by staff member" sits below the open dashboard or report, never above it.
- Email → Campaigns → More → **Delete** shows on a draft for anyone who can write (not only an admin), with Undo.
- Help: the articles say "Giving" for the profile tab.

**Clicks to try for the next three nights:**
1. **(Read only.)** /status: Stripe gift sync's lines under the card name Dec 7 and Dec 8 and what the checks said.
   Other connection syncs names Nov 29 to Dec 6 as stored but measuring nothing. The sentence is one statement.
2. **(Needs a write: org_stagewalk.)** Give $10 monthly on the walk page with Stripe's test card, then cancel the plan
   and delete the gift. Within the hour /health's reconciliation shows `removedByHand: 1` and `unrecordedCharges: 0`,
   and /status's Stripe gift sync stays Working, naming the removal. **Off the path:** undo the delete (the toast, or the
   gift's trash). The removal line goes and the gift is simply a gift again.
3. **(Read only.)** Fundraising → Overview's Live giving pages equals the number of cards marked Live on Campaigns &
   pages. Hover its "?". (HONEST-10b drew that "?"; before it, the sentence was in the API only.)
4. **(Read only.)** Recurring → "Change this month" → hover "?". New and Canceled count only plans whose person is still
   on file.
5. **(Needs a write: org_stagewalk.)** Volunteers: log 1 hour for a made-up volunteer, erase them (profile → Erase,
   type ERASE). Hours report: their hour is under "From people since erased" and the total is unchanged. "Which
   volunteers should we ask to give?" doesn't list them.
6. **(Needs a write: org_stagewalk, as the officer if a login exists, else admin.)** Reports → LYBUNT → Do something →
   Start a mailing draft. Let the Undo toast pass. Email → Campaigns → the draft → More → Delete → confirm → Undo. It
   comes back as a draft.
7. **(Read only.)** A donor's Giving tab: Gift History shows Type and How often. A monthly gift reads "Recurring".

**What could break nearby:**
- DELETE /campaigns/:id now lets anyone who can write delete a draft. A fundraising goal (status active/planned) and a
  sent or scheduled email are still admin-only.
- The by-person Hours report row for erased hours has no person id; its rows open with no profile link.
- The smart-amount ladder now needs eight gifts from people still on file; a form whose history was mostly deleted
  people goes back to the amounts she typed.
- The status page's per-card "dips" read 14 days of non-up checks; a family that was down for days shows its last four.

**Which checks need a write:** 2, 5 and 6 (org_stagewalk only). The rest are read only.

**The legal half** (Terms and Privacy naming Supabase as the database host) is #702, approved by Jonathan on 9 Dec and
merged with this build. Click: /terms and /privacy, the subprocessor table names Supabase for the database and Railway for
the app and uploaded files.
