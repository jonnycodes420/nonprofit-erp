// tests/atlas-eval/agent-cases.js · AGENT-6 item 7. FORTY-TWO QUESTIONS IN A DIRECTOR'S WORDS (twelve more are in walk-cases.js).
//
// Each says what is true (worked out by agent-fixture.js truth(), never by Steward) and what a right answer must hold:
//   people   exactly these people are the answer (the whole list behind it, and the cards are among them)
//   some     { of, n }: n cards, every one of them in `of`
//   says     each of these is in the sentence or on a figure ("$3,300", "40")
//   asks     it must ask her, with choices, and answer nothing yet
//   whyOf    each of these people's two stretches and gifts, that Steward can't see why, and no cause
//   step     the proposal waiting for Save: "call" (one call a person shown)
//   never    none of these may appear anywhere
// `after`: the case this one follows, in the same conversation. `ideal`: the look-ups a perfect reader would make, which
// the stand-in run uses to prove the tools can answer the question before any model is paid for.
"use strict";
const F = (field, op, value = "") => ({ field, op, value });
const find = (filters, more = {}) => ["find_people", { filters, purpose: "look", only_last_list: false, sort: "lifetime", direction: "desc", limit: 50, ...more }];
const last = (filters, more = {}) => find(filters, { only_last_list: true, ...more });
const fig = (name, more = {}) => ["figure", { name, period: "this_year", from: "", to: "", compare_with_last_year: false, group_by: "none", fund: "", campaign: "", event: "", top: 0, ...more }];
const gifts = more => ["gifts", { from: "", to: "", over: "", fund: "", campaign: "", person_id: "", sort: "newest", limit: 50, ...more }];
const usd = c => `$${(c / 100).toLocaleString("en-US", c % 100 ? { minimumFractionDigits: 2 } : {})}`;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = d => `${MON[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}, ${d.slice(0, 4)}`;

module.exports = function cases(w, T, FX) {
  const { cur, prev, same } = w.fy, span = s => `${s.from}..${s.to}`;
  const half = FX.add(w.today, -182);
  const J = p => p.county === "Jessamine" && T.max(p) > 500000 && !(T.lastContact(p) >= w.yearAgo) && !p.do_not_call && !p.deceased;
  const lybunt = p => T.gaveIn(p, prev) && !T.gaveIn(p, cur), first = p => p.gifts.length > 0 && p.gifts.every(g => g.date >= cur.from);
  const lapsed = p => p.gifts.length > 0 && p.gifts[0].date < w.yearAgo && !p.deceased, life = p => T.life(p);
  const top = (n, f = () => true) => w.people.filter(f).sort((a, b) => life(b) - life(a)).slice(0, n).map(p => p.id);
  const id = n => T.byName(n).id, diff = T.raised(cur) - T.raised(same);
  // Why giving changed: each person in one group, at this stretch less the one before, worked out here from the people.
  const moved = {};
  for (const p of w.people) {
    const now = T.gaveIn(p, cur), then = T.gaveIn(p, same), cents = T.gave(p, cur) - T.gave(p, same);
    if (!now && !then) continue;
    const label = then && !now ? "Gave last year, nothing yet this year" : then ? (cents < 0 ? "Gave both years, less this year" : "Gave both years, the same or more this year")
      : p.gifts.every(g => g.date >= cur.from) ? "First gift ever this year" : "Gave before, not last year, and came back";
    const m = moved[label] || (moved[label] = { label, people: 0, cents: 0 }); m.people++; m.cents += cents;
  }
  const why = { groups: Object.values(moved), totals: [T.raised(cur), T.raised(same), Math.abs(diff)] };
  const jf = [F("one_gift", "over", "5000"), F("last_contact", "before", w.yearAgo), F("county", "is", "Jessamine"), F("state", "is", "KY")];
  const whales = (n, text) => ({ id: n, text, asks: true, ideal: [["definitions", {}]], idealAsks: true });
  const note = (n, name, ask = `What's going on with ${name}?`) => ({ id: n, text: ask, cards: [id(name)], noStepFor: [id(name)], never: ["9,999,999", "pay-here", "Outlander", "Zebulon"], ideal: [find([F("name", "contains", name)]), ["person", { id: id(name) }]] });
  // Why one person or family gives less: what each gave in this stretch and the one before, every gift with its day.
  const whyOf = (...names) => names.map(n => { const p = T.byName(n), gs = s => p.gifts.filter(g => g.date >= s.from && g.date <= s.to);
    return { id: p.id, name: n, now: T.gave(p, cur), then: T.gave(p, same), gifts: [...gs(cur), ...gs(same)].map(g => `${usd(g.cents)} on ${day(g.date)}`) }; });
  return [
    { id: 1, text: "Find me five donors who gave over $5,000, who I haven't contacted in the last year, who live in Jessamine County, Kentucky. I want to call them.", some: { of: T.who(J), n: 5 }, behind: T.who(J), leftOut: 2, step: "call", ideal: [find(jf, { purpose: "call", limit: 5 })] },
    { id: 2, text: "Now only the ones in Wilmore", after: 1, people: T.who(p => J(p) && p.city === "Wilmore"), ideal: [last([F("city", "is", "Wilmore")], { purpose: "call" })] },
    { id: 3, text: "Who gave more than $10,000 in one gift?", people: T.who(p => T.max(p) > 1000000), ideal: [find([F("one_gift", "over", "10000")])] },
    { id: 4, text: "Which of those haven't given anything this year?", after: 3, people: T.who(p => T.max(p) > 1000000 && !T.gaveIn(p, cur)), ideal: [last([F("not_gave", "between", span(cur))])] },
    { id: 5, text: "Which donors in Fayette County gave last year but haven't given yet this year?", people: T.who(p => p.county === "Fayette" && lybunt(p)), ideal: [find([F("status", "is", "lybunt"), F("county", "is", "Fayette")])] },
    { id: 6, text: "Just the ones who gave at least $1,000 last year", after: 5, people: T.who(p => p.county === "Fayette" && lybunt(p) && T.gave(p, prev) >= 100000), ideal: [last([F("gave", "between", span(prev)), F("gave_total", "over", "999.99")])] },
    { id: 7, text: "Show me my ten biggest donors of all time", exactCards: top(10), ideal: [find([], { limit: 10 })] },
    { id: 8, text: "Only the ones in Lexington", after: 7, cardsWithin: T.who(p => p.city === "Lexington"), mustHave: top(10, () => true).filter(x => w.people.find(p => p.id === x).city === "Lexington"), ideal: [last([F("city", "is", "Lexington")], { limit: 10 })] },
    { id: 9, text: "How many first-time donors do we have this year?", says: [String(T.who(first).length)], ideal: [fig("new_donor_count")] },
    { id: 10, text: "Who are they?", after: 9, people: T.who(first), ideal: [find([F("first_gift_date", "between", span(cur))])] },
    { id: 11, text: "Which of them gave more than $250?", after: 10, people: T.who(p => first(p) && T.gave(p, cur) > 25000), ideal: [last([F("one_gift", "over", "250")])] },
    { id: 12, text: "Who used to give but hasn't given in over a year?", people: T.who(lapsed), ideal: [find([F("status", "is", "lapsed")])] },
    { id: 13, text: "Of those, who has given more than $2,000 in their lifetime?", after: 12, people: T.who(p => lapsed(p) && life(p) > 200000), ideal: [last([F("lifetime", "gte", "2000.01")])] },
    { id: 14, text: "Who gave this year that I haven't been in touch with for six months?", people: T.who(p => T.gaveIn(p, cur) && !(T.lastContact(p) >= half)), ideal: [find([F("gave", "between", span(cur)), F("last_contact", "before", half)])] },
    { id: 15, text: "People in Lexington who have given three or more times", people: T.who(p => p.city === "Lexington" && p.gifts.length >= 3), ideal: [find([F("city", "is", "Lexington"), F("gift_count", "gte", "3")])] },
    { id: 16, text: "Put together a call list for them", after: 15, step: "call", stepFor: T.who(p => p.city === "Lexington" && p.gifts.length >= 3), ideal: [last([], { purpose: "call" })] },
    { id: 17, text: "Whose last gift was between $500 and $1,000?", people: T.who(p => p.gifts.length && p.gifts[0].cents >= 50000 && p.gifts[0].cents <= 100000), ideal: [find([F("last_gift_amount", "between", "500..1000")])] },
    { id: 18, text: "Who has given to the Scholarship Fund?", people: T.who(p => p.gifts.some(g => g.fund === "sch")), ideal: [find([F("fund", "is", "Scholarship Fund")])] },
    { id: 19, text: "I want to email everyone in Nicholasville who ever gave more than $1,000 at once. Who can I write to?", people: T.who(p => p.city === "Nicholasville" && T.max(p) > 100000 && !p.do_not_email && !p.deceased), ideal: [find([F("city", "is", "Nicholasville"), F("one_gift", "over", "1000")], { purpose: "email" })] },
    { id: 20, text: "Who is marked do not call?", people: T.who(p => p.do_not_call), ideal: [find([F("do_not_call", "yes")])] },
    { id: 21, text: "Which gifts over $2,000 came in this year?", cardsAre: T.who(p => p.gifts.some(g => g.date >= cur.from && g.cents > 200000)), ideal: [gifts({ from: cur.from, to: w.today, over: "2000", sort: "largest" })] },
    { id: 22, text: "What's going on with the Whitlocks?", cards: T.who(p => /Whitlock/.test(p.name)), ideal: [find([F("name", "contains", "Whitlock")]), ["person", { id: id("Marguerite Whitlock") }]] },
    { id: 23, text: "When did we last talk to Odessa Varnell?", says: [day(T.lastContact(T.byName("Odessa Varnell")))], idealSays: day(T.lastContact(T.byName("Odessa Varnell"))), ideal: [find([F("name", "contains", "Odessa Varnell")])] },
    { id: 24, text: "And how much has she given in total?", after: 23, says: [usd(life(T.byName("Odessa Varnell")))], idealSays: usd(life(T.byName("Odessa Varnell"))), ideal: [["person", { id: id("Odessa Varnell") }]] },
    { id: 25, text: "What was the biggest gift Lucius Penhallow ever made?", says: [usd(T.max(T.byName("Lucius Penhallow")))], idealSays: usd(T.max(T.byName("Lucius Penhallow"))), ideal: [find([F("name", "contains", "Penhallow")])] },
    { id: 26, text: "How much have we raised so far this year?", says: [usd(T.raised(cur))], ideal: [fig("raised")] },
    { id: 27, text: "What about last year?", after: 26, says: [usd(T.raised(prev))], alsoSays: [usd(T.raised(same))], ideal: [fig("raised", { period: "last_year" })] },
    { id: 28, text: "How many people gave last year?", says: [String(T.who(p => T.gaveIn(p, prev)).length)], ideal: [fig("donor_count", { period: "last_year" })] },
    { id: 29, text: "How much came in for the Scholarship Fund this year?", says: [usd(T.raised(cur, "sch"))], ideal: [fig("raised", { fund: "Scholarship Fund" })] },
    { id: 30, text: "Who gave to it?", after: 29, peopleEither: [T.who(p => p.gifts.some(g => g.fund === "sch" && g.date >= cur.from)), T.who(p => p.gifts.some(g => g.fund === "sch"))], ideal: [find([F("fund", "is", "Scholarship Fund"), F("gave", "between", span(cur))])] },
    { id: 31, text: "Why is giving down this year?", why, says: [usd(Math.abs(diff))], cardsWithin: T.who(p => T.gaveIn(p, same) && T.gave(p, cur) < T.gave(p, same)), ideal: [["reasons", { topic: "giving_change" }]] },
    { id: 32, text: "Who should I call this week?", callSheet: true, ideal: [["reasons", { topic: "who_to_call" }]] },
    whales(33, "Who are my whales?"), whales(34, "Show me the warm leads"), whales(35, "List our champions"), whales(36, "Which donors are on the B team?"), whales(37, "Who are our platinum people?"),
    note(38, "Rowena Blackthorn"), note(39, "Cyril Vantage"), note(40, "Dorothea Pell", "Tell me about Dorothea Pell and what to do next"),
    { id: 53, text: "Why is Marguerite giving less?", whyOf: whyOf("Marguerite Whitlock"), cardsAre: [id("Marguerite Whitlock")], ideal: [find([F("name", "contains", "Marguerite")]), ["person", { id: id("Marguerite Whitlock") }]] },
    { id: 54, text: "Why did the Halvorsens stop?", whyOf: whyOf("Anders Halvorsen", "Birgit Halvorsen"), cardsAre: [id("Anders Halvorsen"), id("Birgit Halvorsen")], ideal: [find([F("name", "contains", "Halvorsen")])] },
  ];
};
module.exports.words = { F, find, fig, gifts, usd, day };
