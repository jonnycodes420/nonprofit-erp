# YEAREND-1 · See a statement before anyone gets one (15 Dec 2026)

The year-end button was "Generate & send". It made a tax paper for everybody who gave and emailed each as it went, so the
first statement anybody saw was in a donor's inbox. The brief was one sentence: a director can see a real one first, every
one foots, nothing goes without her click, and anything that blocks the run says what to fill in.

- **What staging and main showed first.** A run went out with no EIN and printed "EIN: Not set". Someone with only soft
  credits was sent a $0 statement, and so was someone refunded in full. A refunded gala seat took the deductible total
  below zero, because the refund took the whole amount off and the dinner had already come off. Forty gifts printed over
  33 pages. Reissue made a new statement for somebody erased. The same suite on main is 47 green, 43 red.
- **There were three ways to make a statement,** each with its own idea of who should have one: the run, the profile and
  Reissue. They share one plan and one issuer now, which is most of the build.
- **A household's paper kept an erased member's name.** Erasing blanked the person's own receipts; the household's sits on
  the primary member's record. It stands down now, PDF included, and `scripts/ops/yearend1-statements.js` finds old ones.
- **Two bugs only the browser walk found.** The only run said a newer one had replaced it: its time went through a
  JavaScript Date, lost its microseconds, and was earlier than itself. And the progress line stuck at "0 of 16" after a
  send that had finished, because the screen stopped asking.
- **The truth check's new leg was wrong before the product was.** It read any gift type with "match" in it as a credit;
  an employer's matching gift is money.
- **Two questions went to Jonathan,** answered the same day: an in-kind gift is described with no value (built as
  YEAREND-1b, `docs/history/YEAREND-1b.md`), and a person whose gifts are marked anonymous still gets their own statement.
