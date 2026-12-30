// server/insights/years.js · FIX-300. WHICH YEAR A CARD MEANS, ANSWERED ONCE.
//
// Every card in insights.js that compares two years, or names a December, reads this. Each had worked it out for itself,
// some from today and some from the last gift on file, so on January 1 a donor who gives every June was "slipping", a
// December two weeks old was a year-end missed, and one card could count two different Decembers.
//
//   december  the December the year-end card is about: last year's, by today's date
//   yearEnd   open: the card shows, September to December. begun: November 1 on, when "yet this year-end" is fair
//   behind    the two years a major donor is compared over, by the last day the gifts reach (`dataEnd`). Until October,
//             the same days of the year before (February 29 against February 28); from October, all of it
//   again     the first-time donors whose return is counted. From July, last year's, "so far this year"; before that, or
//             when the gifts on file stop early, the newest group whose next year is over and on file to its December
"use strict";

function yearsOf(asOf, dataEnd) {
  const today = +asOf.slice(0, 4), now = +dataEnd.slice(0, 4), md = dataEnd.slice(5), last = now - 1;
  const early = md < "10-01", soFar = now === today && md >= "07-01";
  const over = now < today && md >= "12-01" ? now : last;
  return {
    december: today - 1,
    yearEnd: { open: asOf.slice(5) >= "09-01", begun: asOf.slice(5) >= "11-01" },
    behind: { now, last, early, current: now === today, from: `${last}-01-01`, by: early ? `${last}-${md === "02-29" ? "02-28" : md}` : `${last}-12-31` },
    again: soFar ? { first: last, next: now, soFar } : { first: over - 1, next: over, soFar },
  };
}

// A major donor's two amounts over those years, and whether it is fair to call them behind: under half of what they had
// given by then, when that was a major amount itself (last January's $50 makes nobody late), and not while the one month
// they give in is still to come or not yet over. `line` is the major line in cents;
// x.byThen is what they had given from `from` to `by`, added up where every other span of theirs is (insights.js).
function behindOf(x, y, dataEnd, line) {
  const due = x.byThen, now = x.byYear[y.now] || 0, r = x.rhythm;
  const theirTime = (r.usual || []).length === 1 && !!r.next && r.next.from.startsWith(`${y.now}-`) && dataEnd <= r.next.to;
  return { due, now, is: due > 0 && now < due * 0.5 && !(y.early && due < line) && !theirTime };
}

module.exports = { yearsOf, behindOf };
