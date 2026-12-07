# HONEST-9 · For the fleet

**Surfaces changed:**
- Fundraising → Campaigns & pages: a published page taking gifts reads **Live**. Saved edits not yet published read
  "Edits not published yet" (never "Draft waiting").
- The giving page's thank-you after Stripe Checkout: "Your gift of $X to <org> has been received." and "Your reference:
  G-XXXXXXXX" (or "Receipt number: …" once a receipt exists). For the first few seconds it says the gift is going through.
- Finance → Transactions: a gift that names no fund reads **No fund** (hover for the sentence: booked to the default
  fund). Finance's "Gifts with no fund" counts the same gift.
- /status: a sync that ran and passed with nothing to measure reads **Working, quiet**, with its sentence, never Silent.
- Connections (and the Stripe card on Finance's setup): "Needs attention · not checked since <day>" is followed by
  "Stripe history hasn't been checked since <day>. Check it now".
- Settings → Billing: the signed order's paragraph and the band count the same records.
- Donors: Last gift is usable at once. "No meeting in 90 days" and "Warm but not asked this year" show their people in
  place of the list. Import & tools closes on Esc. An exact name is the first search row.
- A profile's Next step for a thank-you names the newest gift waiting, and the banner names the same gift.

**Clicks to try for the next three nights:**
1. **(Read only.)** Fundraising → Campaigns & pages: the walk page reads Live (and "Edits not published yet" if its draft
   still differs).
2. **(Needs a write: org_stagewalk.)** Give $5 on the walk page with Stripe's test card. The thank-you shows "$5.00", the
   org's name and a reference. Wait on it: "going through" turns into "has been received" within a few seconds.
   **Off the path:** reload the thank-you page a minute later. It still finds the same gift and the same reference.
   Then change the `s=` in the address to anything else. It says it can't find that gift and points to the email receipt.
3. **(Read only.)** Finance → Transactions: the $75 gift of Dec 6 reads "No fund". Finance → "Gifts with no fund" lists
   it.
4. **(Read only.)** /status: Other connection syncs reads Working, quiet (with its sentence), never Silent.
5. **(Needs a write: org_stagewalk, admin.)** Connections: on a "not checked since" tag, press Check it now. The tag
   turns Connected (or names the failure). As the officer, the sentence shows and the button does not.
6. **(Read only.)** Donors: open Last gift at once; all five choices can be picked. Press No meeting in 90 days: a
   number, and the people in place of the list. Press Esc on Import & tools. Search "Fenwick Holdings, Inc.": it is
   the first row. **Off the path:** turn on "Show households together" and search again. The exact name still leads.
7. **(Read only.)** Fenwick Holdings, Inc.'s profile: the Next step and the banner name the Sep 15, 2026 gift, and say
   older gifts wait. Never "Sep 15, 2016" alone.

**What could break nearby:**
- Transactions' fund filter still filters by the books' fund, so a "No fund" gift appears under General Operating's
  filter. Its sentence says why.
- The thank-you task's own line (tasks with a gift) is unchanged. Only the thread's step moved to the newest gift.
- The status page's percentage now counts quiet checks as working.
- The search order for a typed name changes on Donors when the sort is the default.

**Still OPEN:** "clearing the search box leaves the URL filter applied until Clear filters". Not reproduced on staging
(typed or deep-linked, ?q= cleared both times). Please give the exact path if it comes back.
