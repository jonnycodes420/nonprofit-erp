// tests/lib/fix300Checks.js: FIX-300. A NEW YEAR CALLS NOBODY LATE, AND THE YEAR-END CARD COUNTS ONE DECEMBER.
//
// The real cards on made-up givers, on named days. No database, no clock: computeInsights takes its day as a
// parameter. FIX300_ONLY=1 node tests/insights.test.js runs this alone, in a second.
//
// RED ON MAIN (f6e7b04, a1273dd): §A Mara, who gives every June, is "Major donor slipping" on January 1; §B the year-end
// card is open on January 1 and says "Nothing yet this year-end" of December 2026; §C "0 of 9 first-time donors from 2026
// gave again"; §D a file that ends in 2025 is told two counts of one December, and a major donor's card reads another
// year than their status.
"use strict";
const I = require("../../server/insights/insights");

const plus = (day, n) => new Date(Date.parse(day + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);

// `gifts`: [person, day, dollars]. Everything dated after the day asked about is left out, as it would be.
function world(gifts) {
  const people = [...new Set(gifts.map(g => g[0]))].map(name => ({ id: "p_" + name.replace(/\W+/g, "_"), name, kind: "individual", email: "someone@fleet.invalid", phone: "555-0100", status: "active" }));
  const rows = gifts.map(([name, date, amount], i) => ({ id: `g${i}`, donor_id: "p_" + name.replace(/\W+/g, "_"), date, amount, type: "one-time", thanked: true }));
  return { people, rows };
}
// `quiet`: no gift lately. Otherwise a regular giver gave two days before, so the gift history reaches the day.
function read(gifts, asOf, { fiscal = 7, quiet = false } = {}) {
  const steady = quiet ? [] : [["Rex Regular", "2020-03-01", 20], ["Rex Regular", plus(asOf, -2), 20]];
  const w = world([...gifts, ...steady]);
  const r = I.computeInsights({ asOf, org: { name: "Lantern House", fiscalStartMonth: fiscal, cuts: { majorCents: 1000000 } }, people: w.people, households: [], gifts: w.rows.filter(g => g.date <= asOf), pledges: [] });
  const card = kind => r.cards.find(c => c.kind === kind) || null;
  const item = (kind, name) => { const c = card(kind); return (c && c.items.find(i => i.name === name)) || null; };
  const status = name => (r.units.find(u => u.name === name) || {}).status;
  const bad = [];
  for (const c of r.cards) for (const t of [c.words.what, c.words.why, c.words.how, ...c.items.map(i => i.what)]) { const k = I.numbersOk(t, c.facts); if (!k.ok) bad.push(`${asOf} ${c.kind}: ${k.bad} in "${t}"`); }
  for (const t of r.deck.tabs) for (const m of t.moves) { const k = I.numbersOk(`${m.what} ${m.why}`, m.facts); if (!k.ok) bad.push(`${asOf} ${m.name}: ${k.bad} in "${m.what}"`); }
  return { r, card, item, status, bad };
}

async function newYear({ ok }) {
  await I.ready;
  const bad = [];
  const at = (gifts, day, opts) => { const x = read(gifts, day, opts); bad.push(...x.bad); return x; };
  const every = (name, md, dollars, from, to) => { const out = []; for (let y = from; y <= to; y++) out.push([name, `${y}-${md}`, dollars]); return out; };

  // ── §A a major donor ─────────────────────────────────────────────────────
  const MARA = every("Mara June", "06-15", 30000, 2024, 2026);
  for (const day of ["2027-01-01", "2027-01-04", "2027-02-05", "2027-06-14", "2027-06-20"]) {
    const x = at(MARA, day);
    ok(`FIX-300 §A ${day}: a donor who gives $30,000 every June is not called slipping`, !x.item("major_slipping", "Mara June") && x.status("Mara June") !== "slipping", [x.status("Mara June"), x.item("major_slipping", "Mara June")]);
  }
  // two gifts a year, so the June one missed is seen while the November one still makes them a major donor
  const NELL = [...every("Nell Twice", "06-15", 30000, 2025, 2026), ...every("Nell Twice", "11-10", 30000, 2025, 2026)];
  ok("FIX-300 §A June 14: the day before last year's gift, nothing is late", !at(NELL, "2027-06-14").item("major_slipping", "Nell Twice") && at(NELL, "2027-06-14").status("Nell Twice") === "steady");
  const n20 = at(NELL, "2027-06-20"), nell = n20.item("major_slipping", "Nell Twice");
  ok("FIX-300 §A June 20: compared with the same days last year, in those words", !!nell && nell.what === "$30,000 by June 20 last year, $0 so far in 2027.", nell && nell.what);
  ok("FIX-300 §A …the dollars beside the name are the gap by that day, not the whole year's", !!nell && nell.cents === 3000000 && n20.card("major_slipping").words.what === "1 major donor is far below this time last year: $30,000 to match it.", nell && [nell.cents, n20.card("major_slipping").words.what]);
  ok("FIX-300 §A …and the ladder, which the profile and the week's five read, says slipping too", n20.status("Nell Twice") === "slipping", n20.status("Nell Twice"));
  const half = d => at([...NELL, ["Nell Twice", "2027-06-02", d]], "2027-06-20").item("major_slipping", "Nell Twice");
  ok("FIX-300 §A half as much by the same day is not slipping; a dollar under half is", !half(15000) && !!half(14999) && half(14999).cents === 1500100, [half(15000), half(14999) && half(14999).cents]);
  // a small gift last January is not a major gift come late
  const SMALL = [["Sol Small", "2025-08-20", 30000], ["Sol Small", "2026-01-03", 50], ["Sol Small", "2026-05-20", 30000]];
  ok("FIX-300 §A January 4: $50 by this day last year doesn't make a major donor late", !at(SMALL, "2027-01-04").item("major_slipping", "Sol Small") && at(SMALL, "2027-01-04").status("Sol Small") !== "slipping", at(SMALL, "2027-01-04").status("Sol Small"));
  const OCT = every("Otto October", "10-12", 30000, 2024, 2026);
  for (const day of ["2027-01-04", "2027-09-01", "2027-10-05", "2027-10-20"])
    ok(`FIX-300 §A ${day}: one who gives every October is not slipping before October is over`, !at(OCT, day).item("major_slipping", "Otto October") && at(OCT, day).status("Otto October") !== "slipping", at(OCT, day).status("Otto October"));
  const shortOct = at([...OCT, ["Otto October", "2027-10-02", 12000]], "2027-10-20").item("major_slipping", "Otto October");
  ok("FIX-300 §A …and one whose October gift came, far smaller, still is", !!shortOct && shortOct.cents === 1800000, shortOct);
  const o20 = at(NELL, "2027-10-20").item("major_slipping", "Nell Twice");
  ok("FIX-300 §A from October, against the whole of last year, in the words it always had", !!o20 && o20.what === "$60,000 in 2026, $0 so far in 2027: $60,000 to match last year." && o20.cents === 6000000, o20 && o20.what);
  const leap = at([["Lee Leap", "2027-02-28", 30000], ["Lee Leap", "2027-11-05", 30000]], "2028-02-29").item("major_slipping", "Lee Leap");
  ok("FIX-300 §A February 29 is compared with February 28", !!leap && leap.what === "$30,000 by February 28 last year, $0 so far in 2028.", leap && leap.what);

  // ── §B year-end is for the autumn ────────────────────────────────────────
  const DEC = [["Dee Cember", "2025-12-12", 700], ["Dee Cember", "2026-12-18", 900], ["Ned Yule", "2026-12-20", 300], ["Una Gone", "2026-12-21", 5000], ["Una Gone", "2027-08-02", 6000]];
  for (const fiscal of [1, 7]) for (const day of ["2027-01-01", "2027-01-04", "2027-02-05", "2027-06-20", "2027-08-31"])
    ok(`FIX-300 §B ${day}, fiscal year from month ${fiscal}: nobody is told they missed a year-end that hasn't come`, !at(DEC, day, { fiscal }).card("year_end"), at(DEC, day, { fiscal }).card("year_end"));
  for (const day of ["2027-09-01", "2027-10-20"]) {
    const x = at(DEC, day), i = x.item("year_end", "Dee Cember");
    ok(`FIX-300 §B ${day}: the card is there and says only what they gave`, !!i && i.what === "Gave $900 in December 2026." && x.card("year_end").words.what === "2 givers gave $1,200 in December 2026.", i && [i.what, x.card("year_end").words.what]);
  }
  for (const day of ["2027-11-01", "2027-12-31"]) {
    const x = at(DEC, day), i = x.item("year_end", "Dee Cember");
    ok(`FIX-300 §B ${day}: "yet this year-end", now that it is one`, !!i && i.what === "Gave $900 in December 2026. Nothing yet this year-end." && /haven't given this year-end yet\.$/.test(x.card("year_end").words.what), i && i.what);
  }

  // ── §C "gave again" waits for a year that is over ────────────────────────
  const FIRSTS = [];
  for (let k = 1; k <= 6; k++) { FIRSTS.push([`Fay Five ${k}`, `2025-0${k}-12`, 60]); if (k <= 4) FIRSTS.push([`Fay Five ${k}`, `2026-0${k}-20`, 60]); }
  for (let k = 1; k <= 9; k++) { FIRSTS.push([`Six Newman ${k}`, `2026-0${k}-12`, 60]); if (k <= 3) FIRSTS.push([`Six Newman ${k}`, "2026-11-02", 75]); if (k <= 2) FIRSTS.push([`Six Newman ${k}`, "2027-05-02", 75]); }
  const why = (day, opts, gifts = FIRSTS) => { const c = at(gifts, day, opts).card("second_gift"); return c ? c.words.why : null; };
  for (const day of ["2027-01-01", "2027-01-04", "2027-02-05", "2027-06-20"])
    ok(`FIX-300 §C ${day}: the group whose next year is over`, /^In your own data, 4 of 6 first-time donors from 2025 gave again the next year\. /.test(why(day) || ""), why(day));
  for (const day of ["2027-07-01", "2027-10-20"])
    ok(`FIX-300 §C ${day}: this year's, said as so far`, /^In your own data, 2 of 9 first-time donors from 2026 have given again so far this year\. /.test(why(day, {}, [...FIRSTS, ["Newest Of All", "2027-03-01", 40]]) || ""), why(day, {}, [...FIRSTS, ["Newest Of All", "2027-03-01", 40]]));
  ok("FIX-300 §C a quiet January, the last gift more than 30 days before: the same group, the same words", /4 of 6 first-time donors from 2025 gave again the next year\./.test(why("2027-01-25", { quiet: true }, [...FIRSTS, ["Dora Late", "2026-12-20", 10]]) || ""), why("2027-01-25", { quiet: true }, [...FIRSTS, ["Dora Late", "2026-12-20", 10]]));
  const aug = FIRSTS.filter(g => g[1] <= "2026-08-15");
  ok("FIX-300 §C a file that stops in August is not a finished year: nothing is claimed about the year after 2025", !/from 2025|from 2026/.test(why("2027-02-05", { quiet: true }, aug) || "from 2025"), why("2027-02-05", { quiet: true }, aug));
  ok("FIX-300 §C nobody in the group: the sentence is left out", !/In your own data/.test(why("2027-01-04", {}, FIRSTS.filter(g => /Six/.test(g[0]))) || "In your own data"), why("2027-01-04", {}, FIRSTS.filter(g => /Six/.test(g[0]))));

  // ── §D a file that ended a year ago, read on December 29, 2026 ───────────
  const OLD = [["Dee Cember", "2024-12-10", 111], ["Dee Cember", "2025-12-12", 700], ["Ned Yule", "2025-12-19", 300], ["Ola Older", "2024-12-20", 5000], ["Ola Older", "2023-12-20", 5000], ["Pia Prior", "2024-12-22", 400],
    ["Max Major", "2024-03-10", 60000], ["Max Major", "2025-03-12", 12000]];
  const old = at(OLD, "2026-12-29", { quiet: true }), ye = old.card("year_end");
  ok("FIX-300 §D one December: the reason counts the December the card names", !!ye && /^In your own data, 2 donors gave \$1,000 in December 2025\./.test(ye.words.why), ye && ye.words.why);
  ok("FIX-300 §D …and nothing in its facts is another December's", !!ye && ye.facts.some(f => f[0] === "December givers" && f[1] === "2") && ye.facts.some(f => f[0] === "December dollars" && f[1] === "$1,000"), ye && ye.facts.slice(0, 5));
  const ENDS = "Your gifts on file end Dec 19, 2025, so check before you ask.";
  ok("FIX-300 §D the card and each person's line say the file stops, because \"Nothing yet\" is a guess", !!ye && ye.words.what.endsWith(ENDS) && ye.items.every(i => i.what.endsWith(ENDS)), ye && [ye.words.what, ye.items[0].what]);
  const max = old.item("major_slipping", "Max Major");
  ok("FIX-300 §D a major donor's card and status read one year, the file's last", old.status("Max Major") === "slipping" && !!max && max.cents === 4800000 && max.what === "$60,000 in 2024, $12,000 in 2025: $48,000 to match 2024." && /far below the year before/.test(old.card("major_slipping").words.what), [old.status("Max Major"), max && max.what]);
  const mid = at([["Max Major", "2025-03-10", 60000], ["Max Major", "2026-03-12", 12000], ["Rex Regular", "2026-06-20", 5]], "2027-02-05", { quiet: true }).item("major_slipping", "Max Major");
  ok("FIX-300 §D …and a file that stops in June compares the same days, both named", !!mid && mid.what === "$60,000 by June 20, 2025, $12,000 by June 20, 2026.", mid && mid.what);
  ok("FIX-300 §D a gift history that reaches today says nothing about its end", !/on file end/.test(JSON.stringify(at(DEC, "2027-11-01").r.cards)));

  // ── control: October 27, 2026 reads as it always did ─────────────────────
  const CTL = [...NELL.filter(g => g[1] < "2026-06-01"), ["Nell Twice", "2026-04-01", 10000], ["Dee Cember", "2025-12-12", 700], ...FIRSTS.filter(g => g[1] < "2026-10-01")];
  const c = at(CTL, "2026-10-27");
  ok("FIX-300 control, October 27, 2026: Major donor slipping as before", (c.item("major_slipping", "Nell Twice") || {}).what === "$60,000 in 2025, $10,000 so far in 2026: $50,000 to match last year." && c.card("major_slipping").words.what === "1 major donor is far below last year: $50,000 to match it.", c.card("major_slipping") && c.card("major_slipping").words.what);
  ok("FIX-300 control: First gift, no second yet as before, with the new \"so far\"", /^In your own data, 5 of 8 first-time donors from 2025 have given again so far this year\. These are thanked/.test(c.card("second_gift").words.why), c.card("second_gift").words.why);

  ok("FIX-300 every number in the words, on every one of these days, is in the facts", bad.length === 0, bad.slice(0, 5));
}
module.exports = { newYear };
