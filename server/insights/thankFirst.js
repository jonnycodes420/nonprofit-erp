// server/insights/thankFirst.js · HONEST-15 items 1 and 2. THE THANK-YOU IS THE MOVE, AND THE NOTE BEFORE THE SECOND ASK.
//
// shared/numbers/mayAsk.js says who may be asked. This file is what a person who may not be asked gets instead:
//   · "thank": one move to thank them for the gift that waits, in place of whatever would have asked;
//   · "wait":  for a first-time donor already thanked, one short note on what the gift did, with no ask in it.
// The worker's build makes both as cards (insights.js), and applyHolds puts the same thank-you on a deck that was
// stored before today's thank-yous and gifts, so Home never shows an ask for somebody it also lists as not thanked.
"use strict";
const MA = require("../../shared/numbers/mayAsk");
const { sumCents } = require("../../shared/numbers/money");
const TW = require("../../shared/numbers/thankWindow");   // FIX-64 item 5: a count of them says since when

const PW = require("../core/propertyWords");   // FIX-301: words for a donor name stock and goods, never their value
// FIX-303: the formatters made once. toLocaleString and toLocaleDateString set one up on every call, and a build calls these
// thousands of times (16% of a busy worker's time).
const USD_PLAIN = new Intl.NumberFormat("en-US"), USD_CENTS = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const DAY_LONG = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const usd = c => { const v = (c || 0) / 100; return "$" + (v % 1 ? USD_CENTS : USD_PLAIN).format(v); };
const dayLong = d => DAY_LONG.format(new Date(`${d}T12:00:00Z`));
const plusDays = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

const THANK_TITLE = "Thank them first", NOTE_TITLE = "Show them what their first gift did";
const { orMarked, NO_ASK } = require("../../shared/numbers/holdWords");
const THANK_WHY = "A gift of theirs isn't thanked yet. A thank-you comes before any new ask, so Steward suggests no ask until it is sent.";
const thankWhy = mark => orMarked(mark, THANK_WHY, "A gift of theirs isn't thanked.");   // FIX-290
const { NOTE_WHY } = MA;
// The two moves that ask for nothing put an ask off too. For somebody marked, none comes after either (FIX-290).
const CAME_WHY = "A guest who came and didn't give already said yes to your cause once by showing up. Thank them for coming first; the ask can wait.";
const WHYS = {
  came_no_gift: [CAME_WHY, "A guest who came and didn't give already said yes to your cause once by showing up. Thank them for coming."],
  impact_note: [NOTE_WHY, `Their first gift is under ${MA.SECOND_ASK_DAYS} days old. One short note on what it did keeps them close.`],
};
// The mark as a move says it: a move about several people says it of the household, never of whoever isn't marked.
const markOver = (ids, mark) => (mark && new Set(ids).size > 1 ? "marked_home" : mark);
// A person's own move ({ kind, why, item }, nextMoveOf.js and personAsk.js), with the mark in its reason.
const markedMove = (m, mark) => (m && mark && WHYS[m.kind] ? { ...m, why: orMarked(markOver((m.item && m.item.ids) || [], mark), ...WHYS[m.kind]) } : m);
// Kinds that ask for nothing, so a held person may still have them.
const NO_ASK_KINDS = new Set(["thank", "impact_note", "came_no_gift", "review", "family"]);
// A pledge already made is collected as promised: it waits for a thank-you, not for the second-gift ninety days.
// FIX-85: nor for the ninety days after an ask. A legacy conversation asks for no money, so it stands after an ask too.
// FIX-92: while a gift is on its way ("coming") nothing collects or asks: the gift coming may be the pledge's own payment.
// FIX-159: marked do not ask for money, a pledge is still collected and nothing else that asks stands.
const allowed = (kind, hold) => !hold || NO_ASK_KINDS.has(kind) || ((hold === "wait" || MA.isMarked(hold)) && kind === "pledges") || (hold === "asked" && (kind === "pledges" || kind === "planned"));

// The words of the thank-you move. gifts: the waiting gifts, newest first, [{ id, donorId, cents, given, date }]; `greet` is
// the opening line ("Hi Ann"); `whose` names the giver when the move is a household's; `since` the day the org started.
function thankWords({ gifts, greet, whose = null, since = null }) {
  const g = gifts[0], total = sumCents(gifts);
  // NUMBERS-11: two gifts on one day are two gifts. Each is named, never one of them and never their sum as one gift.
  const day = gifts.filter(x => x.date === g.date && x.donorId === g.donorId), many = day.length > 1 && day.length <= 4;
  const each = many ? `${day.slice(0, -1).map(x => usd(x.cents)).join(", ")} and ${usd(day[day.length - 1].cents)}` : usd(g.cents);
  const of = whose ? `${whose}'s` : "Their";
  return {
    cents: total,
    what: gifts.length === 1 ? `${of} ${each} gift on ${dayLong(g.date)} isn't thanked yet.`
      : many && day.length === gifts.length ? `${of} gifts of ${each} on ${dayLong(g.date)} aren't thanked yet.`
      : `${TW.countWords(gifts, since)} ${gifts.length === 1 ? "isn't" : "aren't"} thanked yet, ${usd(total)} in all. The newest ${many ? "are" : "is"} ${whose ? `${whose}'s ` : ""}${each} on ${dayLong(g.date)}.`,
    say: `${greet}, thank you for your ${PW.giftOf((many ? day : [g]).map(x => x.given || usd(x.cents)))} on ${dayLong(g.date)}. ${many ? "They are" : "It is"} already at work, and we're grateful you chose us.`,
    facts: [...(many ? day : [g]).map(x => ["waiting gift", `${usd(x.cents)}${x.given ? ` (${x.given})` : ""}`]), ["waiting gift date", dayLong(g.date)], ...(gifts.length > 1 ? [["gifts waiting", TW.countWords(gifts, since)], ["waiting in all", usd(total)]] : [])],
  };
}

// ── A DECK STORED BEFORE TODAY'S THANK-YOUS ────────────────────────────────
// owed: donorId -> { hold, mark, gifts } (askHolds.owedFor). Every move that asks a held person becomes their one thank-you,
// or leaves the deck (held by the ninety days, or by a gift on its way: the next build makes the note). A thank-you move for someone thanked
// since leaves too. Each tab's count and dollars follow the moves that left or came.
// `gone(giftId)`: a thank-you move for that gift was marked done or set aside, so it is not made again.
function applyHolds(deck, owed, { asOf, gone = () => false } = {}) {
  if (!deck || !Array.isArray(deck.tabs) || !owed) return deck;
  const about = m => [...new Set([m.lead, ...(m.ids || [])].filter(Boolean))];
  const holdOf = m => { const ids = about(m); const t = ids.find(id => owed.get(id) && owed.get(id).hold === "thank"); return t ? { id: t, ...owed.get(t) } : (ids.map(id => owed.get(id)).find(Boolean) || null); };
  const thanked = new Set(), made = [];
  let changed = false;
  for (const t of deck.tabs) for (const m of t.moves || []) if (m.kind === "thank" && (holdOf(m) || {}).hold === "thank") about(m).forEach(id => thanked.add(id));
  const tabs = deck.tabs.map(t => {
    const out = [];
    let off = 0, offCents = 0;
    for (const m of t.moves || []) {
      const h = holdOf(m);
      const keep = m.kind === "thank" ? !!h && h.hold === "thank" : allowed(m.kind, h && h.hold);
      // an "also" line may ask too; Drift's is a reason with no ask in it, so it stays
      const says = a => a.kind === "drift" || allowed(a.kind, h && h.hold);
      if (keep) {
        let k = (m.also || []).every(says) ? m : { ...m, also: m.also.filter(says) };
        if (m.kind === "thank") k = markedThank(k, h.gifts[0].mark);
        else if (WHYS[m.kind]) k = markedNote(k, markOver(about(m), about(m).map(id => (owed.get(id) || {}).mark).find(Boolean)));
        if (k !== m) changed = true;
        out.push(k); continue;
      }
      changed = true; off++; offCents += m.kind === "planned" ? 0 : m.cents || 0;
      if (h && h.hold === "thank" && !gone(h.gifts[0].id) && !about(m).some(id => thanked.has(id))) { about(m).forEach(id => thanked.add(id)); made.push(thankMove(m, h, asOf)); }
    }
    return off ? { ...t, moves: out, count: Math.max(0, (Number(t.count) || 0) - off), cents: t.cents == null ? t.cents : Math.max(0, t.cents - offCents) } : { ...t, moves: out };
  });
  if (!changed) return deck;
  const keep = tabs.find(t => t.key === "keep");
  if (keep && made.length) {
    keep.moves = [...keep.moves, ...made].sort((a, b) => b.cents - a.cents);
    keep.count = (Number(keep.count) || 0) + made.length;
    keep.cents = (keep.cents || 0) + sumCents(made.map(m => ({ cents: m.cents })));
  }
  for (const t of tabs) {
    if (t.key === "planned") { t.people = t.count; t.atStake = `${t.count.toLocaleString("en-US")} ${t.count === 1 ? "person" : "people"}`; }
    else t.atStake = usd(t.cents);
  }
  const grow = tabs.find(t => t.key === "grow"), was = deck.tabs.find(t => t.key === "grow");
  if (grow && grow.split) {
    const left = (was.moves || []).filter(m => m.kind === "second_gift").length - grow.moves.filter(m => m.kind === "second_gift").length;
    const second = Math.max(0, grow.split.secondGifts - left), more = Math.max(0, grow.count - second);
    grow.split = { ...grow.split, secondGifts: second, more, words: `${second.toLocaleString("en-US")} ${second === 1 ? "second gift" : "second gifts"} · ${more.toLocaleString("en-US")} more` };
  }
  const open = tabs.find(t => t.key === deck.open);
  return { ...deck, tabs, open: open && open.count ? deck.open : ((tabs.find(t => t.count) || tabs[0]).key) };
}
// FIX-290: a stored thank-you says what anybody's says. The mark is read with the hold, now, and said on it here, so one put
// on or taken off a minute ago shows at once. `noAsk` is for This week's five, which shows no
// Why (weekFive.js). A line about how to reach them (channel.js) stays.
function markedThank(m, mark) {
  if (!mark) return m;
  const A = require("./actionWhy").actionWhy, a = m.action;
  return { ...m, what: String(m.what || "").replace(/ thanked yet\b/, " thanked"), noAsk: NO_ASK[mark], why: thankWhy(mark), ...(a && (!a.why || a.why === A("thank", a.key, {})) ? { action: { ...a, why: A("thank", a.key, {}, mark) } } : {}) };
}
function markedNote(m, mark) {
  if (!mark) return m;
  const a = m.action;
  return { ...m, noAsk: NO_ASK[mark], why: orMarked(mark, ...WHYS[m.kind]), ...(a && a.why ? { action: { ...a, why: a.why.replace(/: a thank-you comes before any ask\.$/, ".") } } : {}) };
}
// The Insights page's thank-you card is about several people: it says how many of them are marked. `marks`: id -> mark, now.
function markedCard(c, marks) {
  const of = (c.items || []).map(it => [it.lead, ...(it.ids || [])].map(id => marks.get(id)).find(Boolean)).filter(Boolean), n = of.length;
  if (!["thank", "impact_note"].includes(c.kind) || !n) return c;
  const all = n === c.items.length, who = n === 1 ? "One of them is marked do not ask for money, or lives with someone who is" : `${n.toLocaleString("en-US")} of them are marked do not ask for money, or live with someone who is`;
  if (c.kind === "impact_note") return { ...c, words: { ...c.words, why: all && n === 1 ? orMarked(of[0], ...WHYS.impact_note) : `${c.words.why} ${who}: no ask comes after it for ${n === 1 ? "that person" : "those"}.` } };
  if (!all) return { ...c, words: { ...c.words, why: `${c.words.why} ${who}: no ask comes after it for ${n === 1 ? "that person" : "those"}.` } };
  const many = n > 1;
  return { ...c, words: { ...c.words, what: `${many ? `${n.toLocaleString("en-US")} givers have` : "1 giver has"} a gift that isn't thanked. ${many ? "Thank each of them." : "Thank them."}`,
    why: many ? "No ask: each of them is marked do not ask for money, or lives with someone who is." : thankWhy(of[0]) } };
}
// The thank-you move that stands where `m` asked: the same person, the waiting gift, and no ask.
function thankMove(m, h, asOf) {
  const first = String(h.gifts[0].greet || "").trim() || "Hello";
  const w = thankWords({ gifts: h.gifts, since: h.since, greet: first, whose: (m.ids || []).length > 1 ? h.gifts[0].giver : null });
  const mark = h.gifts[0].mark || null;   // FIX-290: of whoever gave, the person the words name
  const until = plusDays(asOf, 2), when = `between ${dayLong(asOf)} and ${dayLong(until)}`;
  return { id: `thank:${m.lead}:${h.gifts[0].id}`, kind: "thank", itemKey: `${m.lead}:${h.gifts[0].id}`, tab: "keep", label: "Keep · Thank first",
    name: m.name, lead: h.gifts[0].donorId || m.lead, ids: m.ids, cents: w.cents, what: w.what, why: thankWhy(mark), ...(mark ? { noAsk: NO_ASK[mark] } : {}), say: w.say, who: m.who || null, channel: "Note",
    when, whenFrom: asOf, ask: null,
    also: m.kind === "drift" ? [{ kind: "drift", label: /Early/.test(m.label || "") ? "An early sign" : "Drifting", line: m.what }] : (m.also || []).filter(a => a.kind === "drift"),
    action: { key: "draft", label: "Draft the thank-you", taskKind: "write", why: require("./actionWhy").actionWhy("thank", "draft", {}, mark) },
    group: { kind: "thank", title: THANK_TITLE, count: 1, cents: w.cents }, facts: [...w.facts, ["when", when], ...(m.facts || []).filter(([k]) => k === "usual gift" || k === "pattern" || k === "last gift date")] };
}

// The cards of a stored answer that is being rebuilt: an item that asks somebody held leaves its card.
function cardsWithout(cards, held) {
  return (cards || []).map(c => {
    const items = (c.items || []).filter(it => [it.lead, ...(it.ids || [])].every(id => allowed(c.kind, held.get(id))));
    return items.length === (c.items || []).length ? c : { ...c, items, people: items.length, cents: sumCents(items.map(it => ({ cents: it.cents || 0 }))), ids: [...new Set(items.flatMap(it => it.ids || []))] };
  }).filter(c => c.items.length);
}

module.exports = { usd, dayLong, markedCard, markedMove, CAME_WHY, cardsWithout, thankWhy, THANK_TITLE, NOTE_TITLE, THANK_WHY, NOTE_WHY, NO_ASK_KINDS, allowed, thankWords, thankMove, applyHolds };
