# MAIN-FIX-PAIR-ORDER-AND-DEC-31

Three reds, the tests' own: two seen on main, one that was due on January 1. Nothing in Steward changed and nothing is checked less.

- **`clean1-duplicates`, "the suggestion names both".** The organization has two pairs Steward is equally
  sure of, the two Sam Reeds and the two Ned Ashes. Pairs of equal sureness are ordered by their ids, which
  are random, and the check took whichever came first and expected Ned Ash. It now looks up Ned Ash's row.
- **`surfaces-agree` C, "last year's Jan 1 in the same days last year".** Red on December 31 only (both
  full runs early that day). By then "the same days last year" hold last year's December 31 gift of $50 too,
  and every surface rightly counted it. The check expected the sum without it on every day of the year.
- **`real-shaped` §F112, FIX-212's cases "books", "late" and "twins".** Found by running every suite with the
  clock on January 1, 2027. Their days were counted from last year, so that day one gift was dated tomorrow,
  one four days ahead, and two were a day old. The days now sit a year further back, as they did until
  December 31. Red 3 of 60 before with that clock, 62 of 62 after, and 62 of 62 on December 31.
  "twins" also showed a real fault, not repaired here: editing one of two gifts that share a waiting
  thank-you writes the saved letter again for that one gift. It has its own pull request.
- **`smoke-walk` §scroll, "webkit 1440 /app/fundraising, Page Down moves the page".** Red now and then since
  December 29, and on both tries on December 31, with the numbers it now prints: the key was heard, the page
  was never short, and the browser drew no frame in the two seconds after it. The key now waits for a page that
  draws, ten seconds at most, and its own two seconds are unchanged. Not known: why it is always this page. The
  wait is printed, and a page that stops drawing after the key is still red.
