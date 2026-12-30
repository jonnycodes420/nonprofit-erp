// insights.js · INSIGHTS-1. WHO TO CALL, WHY, AND EXACTLY WHAT TO SAY.
//
// PURE MODULE: every input, `asOf` included, is a parameter. No clock, no
// query. insightsData.js reads the org's rows and calls computeInsights; the
// tests call it with the same rows and asOf = 2026-10-27.
//
// Three layers, each computed from the one before:
//   1. SIGNALS   read off what is already there: a gift's memo, category and
//                method (honor, memorial, program, sponsor level, a relation,
//                a gift type, "this row looks like a purchase"), and each
//                giver's rhythm.
//   2. THE LADDER every giving unit (a household, or a person on their own)
//                sits on one rung: new, second gift, retain, upgrade, major;
//                with a status (steady, slipping, moving up) and a planned flag
//                beside it.
//   3. CARDS     the insight library. Each card is What (the facts and the
//                people), Why (one sentence, the org's own numbers when it
//                can), How (who, when, channel, what to say, the ask and its
//                rule) and what Steward can do, each needing her click.
//
// The words on a card are written HERE from the facts (the template). Atlas
// may rewrite a sentence, and numbersOk() refuses any rewrite that carries a
// number the facts do not.
//
// Money is in cents everywhere inside. A gift with no date counts toward
// lifetime and gift counts, never toward a time window, and a giver whose
// gifts include an undated one is never called slipping on time.
"use strict";
const CT = require("../money/creditTypes");

const RUNGS = ["new", "second", "retain", "upgrade", "major"];
const RUNG_LABEL = { new: "New", second: "Second gift", retain: "Retain", upgrade: "Upgrade", major: "Major", planned: "Planned" };
const RUNG_SENTENCE = {
  new: "No gift yet.",
  second: "One gift so far. The next step is a second gift.",
  retain: "Two or more gifts: the regular base to keep.",
  upgrade: "A regular donor whose giving grew: last 12 months at least 1.5 times the 12 before, a move into a family foundation, or a gift designated to a program.",
  major: "Last 12 months, or any single gift, at or above your major-gift line.",
  planned: "Signs of legacy capacity: a gift of stock, an IRA or investment distribution, a donor-advised fund or family foundation gift, a memorial or honor gift, or 5 or more years in a row of giving. " + require("./legacy").SENTENCE,
};
const STATUS_LABEL = { steady: "Steady", slipping: "Slipping", up: "Moving up" };
// Cards rank by rung first, in this order, then by dollars at stake.
const RANK_ORDER = ["retain", "second", "upgrade", "major", "planned"];
const TAGS = require("../../shared/numbers/tags");   // NUMBERS-4: one major rule
const RHY = require("../../shared/numbers/rhythm");   // STATUS-1: the one rhythm
const LIFE = require("../../shared/numbers/lifetime");   // MOPUP-2: what counts after a stated total
const { scheduledOn } = require("../../shared/numbers/scheduled");   // HONEST-11: a gift dated after today is scheduled
const SECOND_MAX_DAYS = 365;
const CHECK = require("../../shared/numbers/giftCheck");   // HONEST-16
const MAY_ASK = require("../../shared/numbers/mayAsk");   // HONEST-15: who may be asked today
const CHANNEL = require("./channel");   // FIX-85: a call needs a number, a note somewhere to go
const PW = require("../core/propertyWords");   // FIX-301
const THANK = require("./thankFirst"), LEGACY = require("./legacy");   // HONEST-15
const { yearsOf, behindOf } = require("./years");   // FIX-300: which year a card means
const OUTCOME_DAYS = 60;
const LAPSING_MAX_DAYS = 548;   // 18 months

// ── dates (civil YYYY-MM-DD strings) ───────────────────────────────────────
// a stored day is its own day: a Date from the driver goes through the civil helper
const ymd = d => (d ? String(d instanceof Date ? require("../../shared/numbers/orgTime").civilOf(d) : d).slice(0, 10) : null);
const dayNum = s => Math.floor(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86400000);
const fromDay = n => new Date(n * 86400000).toISOString().slice(0, 10);
const addDays = (s, k) => fromDay(dayNum(s) + k);
const daysBetween = (a, b) => dayNum(b) - dayNum(a);
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MON = MONTHS.map(m => m.slice(0, 3));
const longDate = s => `${MON[+s.slice(5, 7) - 1]} ${+s.slice(8, 10)}, ${s.slice(0, 4)}`;
const dayOf = s => `${MONTHS[+s.slice(5, 7) - 1]} ${+s.slice(8, 10)}`;
const monthYear = s => `${MONTHS[+s.slice(5, 7) - 1]} ${s.slice(0, 4)}`;

// ── money ──────────────────────────────────────────────────────────────────
// LOAD-1: the formatters made once; toLocaleString builds one on every call,
// and this runs for every gift in the org.
const FMT_PLAIN = new Intl.NumberFormat("en-US");
const FMT_CENTS = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = c => {
  const neg = c < 0, v = Math.abs(c);
  const s = v % 100 ? FMT_CENTS.format(v / 100) : FMT_PLAIN.format(v / 100);
  return (neg ? "-$" : "$") + s;
};
// POLISH-5: a total inside a sentence reads in whole dollars; `money` keeps
// the cents for one gift and for the facts the number check reads.
const wholeMoney = c => money(Math.round(c / 100) * 100);
// A natural ask ($24,000, not $24,422) is shared/smartAmounts.js's
// naturalAskCents, the one rounding every suggested ask reads (SWEEP-1). It is
// an ES module, loaded with the greeting (`ready`, awaited by insightsData).
let SA = null;
function naturalCents(c) {
  if (!SA) throw new Error("insights: await insights.ready before computeInsights");
  return SA.naturalAskCents(c);
}
// NUMBERS-4: every suggested ask on a card is shared/numbers/ask.js's one
// rule, over the giving unit's gifts, as the profile's Suggested ask is over
// the person's. A sponsorship renewal (the level's price) and a pledge (as
// promised) are not suggested asks and keep their own amounts.
const ASK = require("../../shared/numbers/ask");
const NM = require("../../shared/numbers/nextMove");   // FIX-66 item 4: the ask floor
const STATED = require("../../shared/numbers/statedAsk");   // MOPUP-3: an imported history is the ask's base
const PLEDGES = require("../../shared/numbers/pledges");   // MONEY-3: a pledge's still to come
const NOTGIFT = require("../../shared/numbers/notGiftGroups");   // ASKS-2: rows that may not be gifts, in groups
const TASKS = require("./taskSpread");   // ASKS-2: a card's tasks, from today, never a day gone
function oneAsk(x) {
  // NUMBERS-5: a rising unit steps up only when Room to give is known for one of its people (the profile's rule).
  const own = ASK.askFor((x.dated || []).map(g => ({ date: g.date, amount_cents: g.amount_cents })), { roomKnown: x.roomKnown });
  // MOPUP-3: a file's stated history is the base when it asks more (shared/numbers/statedAsk.js).
  const a0 = x.stated ? STATED.withStated(own, x.stated, naturalCents) : own;
  if (!a0) return null;
  // FIX-66 item 4: an ask is never below the last twelve months of giving (shared/numbers/nextMove.js).
  const floor = NM.floorAsk(a0.askCents, x.L12);
  const a = floor > a0.askCents ? { ...a0, askCents: floor, held: false, sentence: `Their last twelve months gave ${money(x.L12)}, and an ask is never below that: ask ${money(floor)}.` } : a0;
  const m = a.sentence.match(/^(.*): ask \$[\d,.]+(?:, ([^.]*))?\.$/);
  const why = m ? m[1] : a.sentence.replace(/\.$/, "");
  // A held ask says why, as the profile does ("held at their own level, because Room to give is not yet known").
  const held = a.held && m && m[2] ? `; held at ${m[2]}` : "";
  // FLOWS-14 (W-1115-Finance-34X): a household's ask reads every member's gifts, so it says so
  // ("the Okonkwo household's largest gift"); a person's reads only their own.
  const whose = ASK.whoseGifts(x.unit);
  const why1 = whose ? why.replace(/^Their /, "") : why;   // FIX-66: "the Okafor household's last twelve months", never "household's their"
  return { cents: a.askCents, words: `Ask ${money(a.askCents)}: ${whose}${why1.charAt(0).toLowerCase()}${why1.slice(1)}${held}.`, rule: ASK.RULE, held: !!a.held, household: !!whose };
}
// ONE-MOVE-1: "Ask for what they gave last" asks for the last gift, and names it
// (the move opens it: `gift`). It was oneAsk's largest-gift rule ("Ask $50,000")
// under words that said otherwise, for a donor whose last gift was $10,000.
function lastGiftAsk(g) {
  // NUMBERS-11 item 2: a last day of two gifts is named gift by gift ("$50 and $25 on Aug 3, 2025"); the ask is what that day gave.
  const many = ((g && g.gifts) || []).length > 1;
  return { cents: g.amount_cents, words: `Ask ${money(g.amount_cents)}: what they gave last${many ? `, ${g.gifts.map(x => money(x.amount_cents)).join(", ").replace(/, ([^,]*)$/, " and $1")}` : ""}, on ${longDate(g.date)}.`,
    rule: "A lapsing donor is asked for what they gave last.", gift: { date: g.date, cents: g.amount_cents } };
}
// ", rounded" when rounding moved the figure, so the words never claim an exact amount
const roundedWord = (ask, raw) => (ask === raw ? "" : ", rounded");
const plural = (n, one, many) => `${n.toLocaleString("en-US")} ${n === 1 ? one : (many || one + "s")}`;

// ── 1. SIGNALS FROM A GIFT'S OWN WORDS ─────────────────────────────────────
const RELATION = "Mother|Father|Mom|Dad|Sister|Brother|Daughter|Son|Wife|Husband|Friend|Grandmother|Grandfather|Grandson|Granddaughter|Aunt|Uncle|Cousin|Niece|Nephew|Partner|Neighbor|Neighbour";
const SPONSOR_LEVELS = ["table", "logo", "bronze", "silver", "gold", "platinum"];   // low to high
const SPONSOR_WORD = /\b(platinum|gold|silver|bronze|logo|table)\b/i;
const EVENTY = /\b(sponsor|sponsorship|ball|gala|dinner|classic|tournament|luncheon|breakfast|auction|benefit|5k|golf)\b/i;
const GIFT_TYPES = [
  ["stock", "Stock", /\bstock( transfer)?\b|\bshares\b|\bsecurities\b/i],
  ["ira", "Retirement account (IRA) distribution", /retirement dist|\bira\b|\bqcd\b|required minimum/i],
  ["investment", "Investment distribution", /investment (dist|pledge)|\binvestment\b/i],
  ["daf", "Donor-advised fund", /\bdaf\b|donor[- ]advised/i],
  ["foundation", "Family foundation", /\bfoundation\b/i],
];
const GIFT_TYPE_LABEL = Object.fromEntries(GIFT_TYPES.map(([k, l]) => [k, l]));

function giftTypeOf(text) {
  const t = String(text || "");
  for (const [k, , re] of GIFT_TYPES) if (re.test(t)) return k;
  return null;
}

// Not-a-gift words. Each returns its reason; the first that fits wins.
const NOT_GIFT = [
  [/reimburse/i, "reimbursement", "The memo says it is a reimbursement"],
  [/\brefund/i, "refund", "The memo says it is a refund"],
  [/\bpurchase(d)? of\b|\bpurchased?\b/i, "purchase", "The memo says it is a purchase"],
  // HOME-3: a raffle ticket is never a gift, not even in part (it buys a
  // chance to win), so Review never offers Partly a gift on one.
  [/\braffle\b/i, "raffle", "The memo says it paid for raffle tickets. Raffle tickets are never a gift, not even in part"],
  [/\btickets?\b/i, "tickets", "The memo says it paid for tickets"],
  [/\bauction\b/i, "auction", "The memo names an auction"],
  [/\b(basket|table|session|set)\b/i, "auction", "The memo names an item (basket, table, session or set)"],
];
function notAGift(text) {
  const t = String(text || "");
  for (const [re, kind, why] of NOT_GIFT) {
    if (!re.test(t)) continue;
    // "Table sponsor" is a sponsor level, not a table someone bought.
    if (kind === "auction" && /\btable\b/i.test(t) && /\bsponsor/i.test(t) && !/\bauction\b/i.test(t)) continue;
    return { kind, why };
  }
  return null;
}

// HONEST-15: the gift came through a card processor, so its memo is an invoice's or a checkout's words.
const CARD_WORD = /\b(card|credit|debit|visa|mastercard|amex|square|stripe|paypal|venmo|cash ?app|apple pay|google pay)\b/i;
const byCard = g => !!(g.giving_source_id || g.stripe_payment_id) || CARD_WORD.test(String(g.payment_method || ""));

// The words of one gift, read once.
function readGift(g, programs) {
  const text = [g.memo, g.notes, g.campaign].filter(Boolean).join(" · ");
  const memoText = [g.memo, g.notes].filter(Boolean).join(" · ");
  const out = { text };
  // honor and memorial, from the tribute columns first, then the words
  if (g.tribute_type && g.tribute_name) out.tribute = { kind: /memor/i.test(g.tribute_type) ? "memorial" : "honor", name: g.tribute_name };
  else {
    const m = memoText.match(/\bin (?:loving )?memory of ([A-Z][\w.'’-]*(?:\s+(?:&|and)?\s*[A-Z][\w.'’-]*){0,4})/i);
    const h = memoText.match(/\b(?:in hono(?:u)?r of|hono(?:u)?r(?:ing)?)\s+([A-Z][\w.'’-]*(?:\s+(?:&|and)?\s*[A-Z][\w.'’-]*){0,4})/i);
    if (m) out.tribute = { kind: "memorial", name: m[1].trim() };
    else if (h) out.tribute = { kind: "honor", name: h[1].trim() };
    else if (/\bin memory\b|\bmemorial\b/i.test(memoText)) out.tribute = { kind: "memorial", name: null };
  }
  // a sponsor level, only where the words are about an event or a sponsorship
  const lv = text.match(SPONSOR_WORD);
  if (lv && EVENTY.test(text) && !(lv[1].toLowerCase() === "table" && !/\bsponsor/i.test(text))) {
    out.sponsor = { level: lv[1].toLowerCase(), half: /\b1\/2\b|\bhalf\b/i.test(text) };
  }
  // a program designation: a program or fund the org has, named in the words
  for (const p of programs || []) {
    if (p && p.length >= 4 && new RegExp(`\\b${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(memoText)) { out.program = p; break; }
  }
  // a relation: "Ulwen Warbury's Mother", "Friend of Falric Warbury"
  const rel = memoText.match(new RegExp(`([A-Z][\\w'-]+(?:\\s+(?:&|and)\\s+[A-Z][\\w'-]+)?(?:\\s+[A-Z][\\w'-]+){1,2})['’]s\\s+(${RELATION})\\b`))
           || memoText.match(new RegExp(`\\b(${RELATION}) of ([A-Z][\\w'-]+(?:\\s+[A-Z][\\w'-]+){1,2})`));
  if (rel) out.relation = rel[0].includes(" of ") && !/['’]s\s/.test(rel[0]) ? { word: rel[1], of: rel[2] } : { word: rel[2], of: rel[1] };
  // gift type: the stored field, else the method and words. HONEST-15 item 3: a card payment is never stock, an IRA,
  // a donor-advised fund or a foundation grant, whatever its memo says: a Square invoice's note ("Invoice 1043 ·
  // Lantern Community Foundation", the org's own name) read as a family foundation gift.
  out.giftType = g.gift_type || (byCard(g) ? null : giftTypeOf([g.payment_method, memoText].filter(Boolean).join(" ")));
  if (g.amount_cents > 0) out.notGift = notAGift(memoText);
  return out;
}

// A program the memos name: a two- or three-word Title Case phrase written as
// a designation. "Stable Moments Donation" names one for that giver; "for
// Stable Moments" must recur in two givers' memos. Never a name or an event.
function memoPrograms(gifts, people) {
  const nameWords = new Set();
  for (const p of people) for (const w of String(p.name || "").split(/[\s,.&]+/)) if (w.length > 2) nameWords.add(w.toLowerCase());
  const seen = new Map();   // "d|phrase" or "f|phrase" -> Set(donor)
  const PH = "([A-Z][a-z]+(?: [A-Z][a-z]+){1,2})";
  const res = [new RegExp(`${PH} (?:Donation|Program|Fund|Scholarship)\\b`, "g"), new RegExp(`\\b(?:for|to|designated(?: to| for)?) (?:the )?${PH}\\b`, "g")];
  for (const g of gifts) {
    const t = [g.memo, g.notes].filter(Boolean).join(" ").replace(/\. Category: .*$/, "");
    res.forEach((re, i) => {
      for (const m of t.matchAll(re)) {
        const ph = m[1];
        if (EVENTY.test(ph) || /\b(Donation|Deposit|Contribution|Family|Foundation|Memory|Memorial|Honor|The|Online|General|Annual|Year|End|Holiday|Christmas|Monthly|Matching|Corporate|Business|Individual)\b/.test(ph)) continue;
        if (ph.split(" ").every(w => nameWords.has(w.toLowerCase()))) continue;
        const k = `${i ? "f" : "d"}|${ph}`;
        (seen.get(k) || seen.set(k, new Set()).get(k)).add(g.donor_id);
      }
    });
  }
  return [...new Set([...seen].filter(([k, ds]) => ds.size >= (k[0] === "d" ? 1 : 2)).map(([k]) => k.slice(2)))];
}

// ── 2. RHYTHM ──────────────────────────────────────────────────────────────
// Usual months (a month given in two or more different years, or every gift
// in Nov/Dec), cadence (median days between giving days), and the expected
// next gift window.
function rhythmOf(dated, asOf) {
  const days = [...new Set(dated.map(g => g.date))].sort();
  if (!days.length) return { kind: "none", words: null, next: null };
  const byMonth = new Map();
  for (const d of days) {
    const m = +d.slice(5, 7);
    if (!byMonth.has(m)) byMonth.set(m, new Set());
    byMonth.get(m).add(d.slice(0, 4));
  }
  const usual = [...byMonth.entries()].filter(([, ys]) => ys.size >= 2).map(([m]) => m).sort((a, b) => a - b);
  const last = days[days.length - 1];
  let cadence = null;
  if (days.length >= 2) {
    const iv = [];
    for (let i = 1; i < days.length; i++) iv.push(daysBetween(days[i - 1], days[i]));
    iv.sort((a, b) => a - b);
    cadence = iv.length % 2 ? iv[(iv.length - 1) / 2] : Math.round((iv[iv.length / 2 - 1] + iv[iv.length / 2]) / 2);
  }
  const yearEnd = days.length >= 2 && days.every(d => +d.slice(5, 7) >= 11);
  let kind = "none", words = null, next = null;
  if (usual.length === 1 || (yearEnd && days.length >= 2)) {
    const m = usual.length === 1 ? usual[0] : +last.slice(5, 7);
    kind = m === 12 || m === 11 ? "year_end" : "yearly";
    words = `Gives in ${MONTHS[m - 1]}`;
    const y = +asOf.slice(0, 4);
    let start = `${y}-${String(m).padStart(2, "0")}-01`;
    // this year's window already passed, or a gift already landed in it
    if (start.slice(0, 7) < asOf.slice(0, 7) || last.slice(0, 7) === start.slice(0, 7)) start = `${y + 1}-${String(m).padStart(2, "0")}-01`;
    next = { from: start, to: addDays(start, 30 + 30) };
  } else if (cadence != null && cadence >= 70 && cadence < 135 && days.length >= 3) {
    kind = "quarterly"; words = "Gives about every three months";
  } else if (cadence != null && cadence < 45 && days.length >= 4) {
    kind = "monthly"; words = "Gives about every month";
  } else if (cadence != null && cadence >= 300 && cadence < 450) {
    kind = "yearly"; words = "Gives about once a year";
  } else if (cadence != null && cadence >= 600 && cadence < 850) {
    kind = "biennial"; words = "Gives about every other year";
  }
  // STATUS-1: the day the window is centred on is the one rhythm's expected
  // next gift (shared/numbers/rhythm.js), the date the profile and Drift say.
  const at = !next && cadence != null && kind !== "none" ? RHY.rhythmFor(days.map(date => ({ date, amount: 1 })), asOf).expectedNext : null;
  if (at) next = { from: addDays(at, -Math.round(cadence * 0.15)), to: addDays(at, Math.max(30, Math.round(cadence * 0.25))) };
  return { kind, words, next, cadence, usual, last };
}

// ── 3. UNITS AND THE LADDER ────────────────────────────────────────────────
// A unit is a household (named for the household) or a person on their own.
function buildUnits(people, households) {
  const hh = new Map((households || []).map(h => [h.id, h]));
  const units = new Map(), unitOf = new Map();
  for (const p of people) {
    const h = p.household_id && hh.get(p.household_id);
    const key = h ? "h:" + h.id : "p:" + p.id;
    if (!units.has(key)) units.set(key, { key, name: h ? h.name : p.name, people: [], householdId: h ? h.id : null });
    const u = units.get(key);
    u.people.push(p);
    unitOf.set(p.id, u);
  }
  // A unit is led by its first-listed member with gifts; the profile link opens them.
  return { units, unitOf };
}

// One giver's dated gifts, one row per day: the day's gifts summed, their words joined.
function giftDays(dated) {
  const m = new Map();
  for (const g of dated) {
    const d = m.get(g.date);
    if (d) { d.amount_cents += g.amount_cents; d.gifts.push(g); d.sig = { ...d.sig, text: `${d.sig.text} · ${g.sig.text}` }; }
    else m.set(g.date, { date: g.date, amount_cents: g.amount_cents, gifts: [g], sig: { ...g.sig } });
  }
  return [...m.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}
// NUMBERS-11 item 2 (W-1127-Finance-01, a repeat): a day of gifts is named gift by gift, never as one
// summed gift. Tidewater's two $7,500 gifts on one day read "Your gift of $15,000", an amount no gift was.
// dayMoney(day) is "$7,500 and $7,500" (or "$7,500" for one); dayGifts(day) is "gift" or "gifts".
const dayMoney = day => {
  const each = ((day && day.gifts) || []).map(g => money(g.amount_cents));
  return each.length <= 1 ? money(day ? day.amount_cents : 0) : `${each.slice(0, -1).join(", ")} and ${each[each.length - 1]}`;
};
// FIX-301: the same day in words for the donor: stock and goods by name (`given`, insightsData.js), never their value.
const dayGiven = day => ((day && day.gifts) || []).map(g => g.given || money(g.amount_cents));
const dayGifts = day => (((day && day.gifts) || []).length > 1 ? "gifts" : "gift");
// A unit of people: not an organisation record, and no member named like a
// foundation, a company or a fund.
const ORG_NAME = /\b(foundation|fund|inc|llc|ltd|corp|corporation|company|co|bank|church|association|club|partners|group|enterprises|motors|farms?)\b\.?/i;
function isPersonUnit(u) {
  return u.people.every(p => !/^organi[sz]ation$|^company$|^foundation$/i.test(String(p.kind || "")) && !ORG_NAME.test(String(p.name || "")));
}

// NUMBERS-4: the major line is the org's own Giving levels cut, the one the
// Major tag reads (shared/numbers/tags.js); it was a second rule here (the
// smaller of $5,000 and the top 5%, or any single gift over it).
function majorLine(cuts) {
  const c = TAGS.cutsOf({ giving_level_major_cents: cuts && cuts.majorCents, giving_level_mid_cents: cuts && cuts.midCents });
  return { cents: c.majorCents, cuts: c, rule: `Your major line: ${money(c.majorCents)} given in the last 12 months (Settings, Giving levels; the Major tag reads it too).` };
}

// ── THE ENTRY POINT ────────────────────────────────────────────────────────
// input: { asOf, org: { name, cuts }, people, households, gifts,
//          pledges, programs, reviewed: { giftId: "keep" }, linksDismissed:
//          Set(networkKey), outcomes: [{ card_key, state, until }],
//          imports: { id: name } }
function computeInsights(input) {
  const asOf = ymd(input.asOf);
  if (!asOf) throw new Error("computeInsights needs asOf");
  const thisYear = +asOf.slice(0, 4);
  const people = (input.people || []).filter(p => !p.deleted_at && !p.is_sample);
  const { units, unitOf } = buildUnits(people, input.households);
  const programs = [...(input.programs || []), ...memoPrograms(input.gifts || [], people)];
  const fundName = new Set((input.fundNames || []).map(n => String(n).toLowerCase()));   // PLEDGES-2
  const reviewed = input.reviewed || {};
  const importName = input.imports || {};

  // gifts, read once
  const gifts = [];
  for (const g of input.gifts || []) {
    const u = unitOf.get(g.donor_id);
    if (!u) continue;
    // a soft or matching credit is nobody's giving (creditTypes.js)
    if (CT.isCredit(g.type)) continue;
    const cents = g.amount_cents != null ? g.amount_cents : Math.round(Number(g.amount || 0) * 100);
    const row = { ...g, amount_cents: cents, date: ymd(g.date), unit: u };
    row.sig = readGift(row, programs);
    gifts.push(row);
  }
  const pledges = [];
  for (const p of input.pledges || []) {
    const u = unitOf.get(p.donor_id);
    if (!u) continue;
    const cents = Math.round(Number(p.amount || 0) * 100);
    const paid = Math.round(Number(p.paid || 0) * 100);
    // MONEY-3: still to come is shared/numbers/pledges.js's, as the profile's and Fundraising's
    pledges.push({ ...p, cents, paid, balance: PLEDGES.balanceCents(p), unit: u,
      giftType: p.gift_type || giftTypeOf(String(p.notes || "").match(/Method in your file: ([^.]+)/)?.[1] || p.notes || ""),
      installments: (p.installments || []).map(i => ({ ...i, due_date: ymd(i.due_date), cents: Math.round(Number(i.amount || 0) * 100) })) });
  }

  // coverage: what the data covers. FIX-232: `lastDated` is the whole file's last gift, when only some people's rows are here
  const datedAll = gifts.filter(g => g.date && g.amount_cents > 0).map(g => g.date).sort();
  const lastDated = input.lastDated || datedAll[datedAll.length - 1] || null, firstDated = datedAll[0] || null;
  const undatedCount = gifts.filter(g => !g.date && g.amount_cents > 0).length;
  const gapDays = lastDated ? daysBetween(lastDated, asOf) : null;
  const dataEnd = lastDated && gapDays > 30 ? lastDated : asOf;
  const coverage = {
    firstDated, lastDated, undatedCount, gapDays, end: dataEnd, stale: gapDays != null && gapDays > 30,
    sentence: !lastDated ? "No dated gifts yet, so nothing here depends on time."
      : (gapDays > 30 ? `Gift history ends ${longDate(lastDated)}, ${plural(gapDays, "day")} before today. Anything after that isn't in Steward yet.`
                      : `Gift history ends ${longDate(lastDated)} (it starts ${longDate(firstDated)}).`)
      + (undatedCount ? ` ${plural(undatedCount, "gift")} ${undatedCount === 1 ? "has" : "have"} no date.` : ""),
  };
  const Y = yearsOf(asOf, dataEnd);
  // time windows run to the end of the data when the data stops early
  const L12from = addDays(dataEnd, -364), P12from = addDays(dataEnd, -729), P12to = addDays(dataEnd, -365);

  // per unit giving
  const U = [];
  const giftsOfUnit = new Map(), pledgesOfUnit = new Map();
  for (const g of gifts) (giftsOfUnit.get(g.unit) || giftsOfUnit.set(g.unit, []).get(g.unit)).push(g);
  for (const p of pledges) (pledgesOfUnit.get(p.unit) || pledgesOfUnit.set(p.unit, []).get(p.unit)).push(p);
  for (const u of units.values()) {
    const all = (giftsOfUnit.get(u) || []).filter(g => g.amount_cents > 0 && reviewed[g.id] !== "not_gift");
    const gs = all.filter(g => !CHECK.isUnconfirmed(g));   // HONEST-16: an amount nobody confirmed is in no ask and at no stake
    const dated = gs.filter(g => g.date).sort((a, b) => (a.date < b.date ? -1 : 1));
    const sum = arr => arr.reduce((n, g) => n + g.amount_cents, 0);
    const inSpan = (a, b) => dated.filter(g => g.date >= a && g.date <= b);
    const byYear = {};
    for (const g of dated) byYear[g.date.slice(0, 4)] = (byYear[g.date.slice(0, 4)] || 0) + g.amount_cents;
    const ps = pledgesOfUnit.get(u) || [];
    const openPledges = ps.filter(p => p.status !== "fulfilled" && p.status !== "cancelled" && p.status !== "written_off" && p.balance > 0)
      .sort((a, b) => String(a.due_date ? ymd(a.due_date) : "9999").localeCompare(String(b.due_date ? ymd(b.due_date) : "9999")) || String(a.id).localeCompare(String(b.id)));   // NUMBERS-11: one order, by due date, so a move names them the same way every read
    const x = {
      // PEOPLE-1: a move names and leads with the living (a widow's household is "Ruth Lee", not "Ruth & Harold").
      unit: u, key: u.key, name: u.people.some(p => p.deceased) && u.people.some(p => !p.deceased) ? u.people.filter(p => !p.deceased).map(p => p.name).join(" & ") : u.name, ids: u.people.map(p => p.id),
      roomKnown: u.people.some(p => input.roomKnown && input.roomKnown.has(p.id)),
      lead: (u.people.find(p => !p.deceased && gs.some(g => g.donor_id === p.id)) || u.people.find(p => !p.deceased) || u.people[0]).id,
      owner: u.people.map(p => p.assigned_to_name).find(Boolean) || null,
      noContact: u.people.every(p => p.deceased || p.do_not_contact),
      noAsk: u.people.some(p => p.do_not_solicit),
      kind: u.people.length === 1 ? u.people[0].kind : "household",
      gifts: gs, dated, undated: gs.filter(g => !g.date), count: gs.length,
      // NUMBERS-4: a unit's lifetime is its people's Lifetime (the stored
      // rollup, shared/numbers/lifetime.js's rule: the old system's total in,
      // refunds off, credit rows out), added up; it summed gifts above zero.
      lifetime: u.people.reduce((n, p) => n + (Number(p.lifetime_cents) || 0), 0), largest: gs.reduce((m, g) => Math.max(m, g.amount_cents), 0),
      L12: sum(inSpan(L12from, dataEnd)), P12: sum(inSpan(P12from, P12to)), byThen: sum(inSpan(Y.behind.from, Y.behind.by)),
      byYear, first: dated[0] || null, last: dated[dated.length - 1] || null,
      pledges: ps, openPledges,
      rhythm: rhythmOf(dated, asOf),
    };
    // HOME-3: gifts from one giver on one day read as one gift in every
    // sentence (BDH gave $5,000 and $20,000 on 2025-12-16: one $25,000 gift).
    x.days = giftDays(dated);
    // NUMBERS-11 item 2 (W-1127-Finance-01): how many times they gave is how many gifts, the profile header's
    // count (shared/numbers/giftCount.js: above $0, not refunded in full, not a credit row), never how many days.
    // Two gifts on one day are two gifts: "First gift, no second yet" beside "gave twice" was the day count.
    x.occasions = x.count;
    x.firstDay = x.days[0] || null;
    x.lastDay = x.days[x.days.length - 1] || null;
    x.isPerson = isPersonUnit(u);
    // MOPUP-2: what a file stated they gave before Steward (FEEL-1: only an import
    // that stated the total, imported_import_id), and the gifts that count after
    // it (shared/numbers/lifetime.js AFTER_IMPORT, the same rule as Lifetime).
    x.statedCents = u.people.reduce((n, p) => n + (Number(p.stated_cents) || 0), 0);
    if (x.statedCents > 0) {
      // MOPUP-3: the stated history, summed over the unit's people, is the ask's base (oneAsk).
      const st = u.people.filter(p => Number(p.stated_cents) > 0);
      const dates = k => st.map(p => p[k]).filter(Boolean).sort();
      x.stated = { cents: x.statedCents, count: st.every(p => Number(p.stated_count) > 0) ? st.reduce((n, p) => n + Number(p.stated_count), 0) : 0,
        lastCents: Math.max(0, ...st.map(p => Number(p.stated_last_cents) || 0)), firstDate: dates("stated_first")[0] || null, lastDate: dates("stated_last").pop() || null };
      const who = new Map(u.people.map(p => [p.id, p]));
      x.sinceCents = LIFE.sinceImportCents(gs, g => who.get(g.donor_id));
    }
    // HONEST-15 items 1 and 2: the living members' gifts that wait for a thank-you, newest first, and whether anyone
    // may ask this person (or household) today. Every asking move below reads `hold`.
    x.waiting = gs.filter(g => g.waiting === true && !(u.people.find(p => p.id === g.donor_id) || {}).deceased).sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.id).localeCompare(String(a.id)));
    x.hold = MAY_ASK.askHold({ unconfirmed: all.length - gs.length, waiting: x.waiting.length, coming: u.people.map(p => input.coming && input.coming.get(p.id)).filter(Boolean).sort()[0] || null, gifts: x.count, firstGift: x.first && x.first.date, stated: x.statedCents > 0, marked: x.noAsk && u.people.length === 1, markedHome: x.noAsk,
      lastAsk: u.people.map(p => input.lastAsks && input.lastAsks.get(p.id)).filter(Boolean).sort().pop() || null }, asOf);   // FIX-85: a couple is asked together
    x.ways = CHANNEL.waysOf(u.people);
    x.monthly = u.people.some(p => input.monthly && input.monthly.has(p.id));
    x.talked = u.people.some(p => input.talked && input.talked.has(p.id));
    U.push(x);
  }
  const line = majorLine(input.org && input.org.cuts);

  // the ladder
  for (const x of U) {
    const sig = { tributes: [], programs: new Set(), sponsor: [], types: new Set(), relations: [] };
    for (const g of x.gifts) {
      if (g.sig.tribute) sig.tributes.push({ ...g.sig.tribute, date: g.date, cents: g.amount_cents });
      if (g.sig.program) sig.programs.add(g.sig.program);
      if (g.sig.sponsor && g.date) sig.sponsor.push({ ...g.sig.sponsor, date: g.date, cents: g.amount_cents, year: +g.date.slice(0, 4), id: g.id });
      if (g.sig.giftType) sig.types.add(g.sig.giftType);
      if (g.sig.relation) sig.relations.push(g.sig.relation);
    }
    for (const p of x.pledges) if (p.giftType) sig.types.add(p.giftType);
    // an organisation called "… Foundation" gives foundation money
    if (x.unit.people.length === 1 && /\bfoundation\b/i.test(x.name)) sig.types.add("foundation");
    x.sig = sig;
    const years = [...new Set(x.dated.map(g => +g.date.slice(0, 4)))].sort();
    let run = 0, best = 0;
    for (let i = 0; i < years.length; i++) { run = i && years[i] === years[i - 1] + 1 ? run + 1 : 1; best = Math.max(best, run); }
    x.yearsInRow = best;
    // moved into a family foundation: the latest 12 months came through one, the ones before did not
    const recentFdn = x.dated.filter(g => g.date >= L12from && !byCard(g) && /\bfoundation\b/i.test(g.sig.text));
    const earlierFdn = x.dated.filter(g => g.date < L12from && !byCard(g) && /\bfoundation\b/i.test(g.sig.text));
    x.movedToFoundation = recentFdn.length > 0 && earlierFdn.length === 0 && x.dated.some(g => g.date < L12from) && !/\bfoundation\b/i.test(x.name);
    // PLEDGES-2: a gift booked to a restricted fund is designated to it (shared/numbers/fundSplit.js's
    // rule); a memo's words may name a program, never a fund the money is not in.
    x.designated = x.dated.filter(g => g.date >= L12from).map(g => g.restricted_fund || (g.sig.program && !fundName.has(String(g.sig.program).toLowerCase()) ? g.sig.program : null)).filter(Boolean);
    x.grew = x.P12 > 0 && x.L12 >= Math.round(x.P12 * 1.5);
    x.shrank = x.P12 > 0 && x.L12 < Math.round(x.P12 * 0.5);

    if (!x.count && !x.openPledges.length) x.rung = "new";
    else if (TAGS.isMajor(x.L12, line.cuts)) x.rung = "major";
    else if (x.occasions >= 2 && (x.grew || x.movedToFoundation || x.designated.length)) x.rung = "upgrade";
    else if (x.occasions >= 2) x.rung = "retain";
    else x.rung = "second";

    const plannedWhy = [];
    for (const t of ["stock", "ira", "investment", "daf", "foundation"]) if (sig.types.has(t)) plannedWhy.push(GIFT_TYPE_LABEL[t]);
    if (sig.tributes.length) plannedWhy.push(sig.tributes[0].kind === "memorial" ? "A memorial gift" : "An honor gift");
    if (x.yearsInRow >= 5) plannedWhy.push(`${x.yearsInRow} years in a row`);
    // HOME-3: Planned is for people. A foundation, a company or a fund never
    // makes a will, so it never gets the flag or a legacy conversation.
    // HONEST-15 item 3: and a signal alone is too soon (legacy.js): a year of giving, a conversation, every gift thanked.
    x.legacyReady = x.isPerson && plannedWhy.length > 0 && x.count + x.openPledges.length > 0
      && LEGACY.known({ firstGift: [x.first && x.first.date, x.stated && x.stated.firstDate].filter(Boolean).sort()[0] || null, years: years.length, talked: x.talked }, asOf);
    x.planned = x.legacyReady && x.hold !== "thank" && x.hold !== "coming" && !MAY_ASK.isMarked(x.hold);
    x.plannedWhy = plannedWhy;

    // status. Undated gifts and open pledges keep a giver off "slipping" on time.
    const r = x.rhythm;
    const sinceLast = x.last ? daysBetween(x.last.date, dataEnd) : null;
    const inWindow = r.next && dataEnd <= r.next.to;   // their usual time hasn't passed
    const lateByRhythm = r.next ? dataEnd > r.next.to : (sinceLast != null && sinceLast >= 274);
    x.timeQuiet = !x.undated.length && !x.openPledges.length && sinceLast != null && lateByRhythm && !inWindow;
    // a major giver far below last calendar year (until October, the same days of it: years.js), unless
    // their usual time (a year-end giver in October) has not come yet
    x.behind = behindOf(x, Y.behind, dataEnd, line.cents);
    x.yearBehind = x.behind.is && r.kind !== "year_end" && !x.undated.length && !x.openPledges.length;
    // FIX-60: a pledge is giving activity (lapseRule.js): an open pledge, or
    // one made in the last 12 months, keeps a giver off "slipping" entirely.
    x.pledgeActive = x.openPledges.length > 0 || x.pledges.some(p => p.status !== "cancelled" && p.status !== "written_off" && p.made_on && ymd(p.made_on) >= L12from);
    x.status = x.grew || x.movedToFoundation ? "up"
      : !x.pledgeActive && (x.timeQuiet || (x.shrank && !x.undated.length && !inWindow) || (x.yearBehind && TAGS.isMajor(x.L12, line.cuts))) && !x.monthly ? "slipping" : "steady";   // FIX-85: a monthly gift still going through is never slipping

    x.signals = [];
    if (r.words) x.signals.push(r.words);
    for (const t of sig.types) x.signals.push(t === "stock" ? "Gave stock" : t === "ira" ? "Gave from an IRA" : t === "investment" ? "Gave an investment distribution" : t === "daf" ? "Gives through a donor-advised fund" : "Gives through a foundation");
    for (const t of sig.tributes.slice(0, 2)) x.signals.push(t.kind === "memorial" ? (t.name ? `Memorial gift for ${t.name}` : "A memorial gift") : (t.name ? `Honor gift for ${t.name}` : "An honor gift"));
    for (const p of sig.programs) x.signals.push(`Designated ${p}`);
    if (sig.sponsor.length) { const s = sig.sponsor[sig.sponsor.length - 1]; x.signals.push(`${s.half ? "Half " : ""}${cap(s.level)} sponsor (${s.year})`); }
    if (x.yearsInRow >= 5) x.signals.push(`${x.yearsInRow} years in a row`);
    if (x.undated.length) x.signals.push("Has an undated gift");
    if (x.openPledges.length) x.signals.push(`Open pledge ${money(x.openPledges.reduce((n, p) => n + p.balance, 0))}`);
  }

  const stats = orgStats(U, gifts, Y, dataEnd, reviewed, lastDated);
  // SWEEP-1: the org's fiscal year began on fyStart (orgTime's month, default July).
  // NUMBERS-3: the boundary is shared/numbers/fiscalYear.js's.
  const { cyFrom: fyStart, cyTo: fyEnd } = require("../../shared/numbers/fiscalYear").thisAndLast(asOf, Number(input.org && input.org.fiscalStartMonth) || 7);
  const ctx = { asOf, dataEnd, thisYear, years: Y, fyStart, fyEnd, line, coverage, stats, importName, reviewed, outcomes: indexOutcomes(input.outcomes, asOf), linksDismissed: input.linksDismissed || new Set(),
    personById: new Map(people.map(p => [p.id, p])) };   // HONEST-6 item 4: what tells two same-named records apart
  const cards = [];
  // SAFE-7 item 5: no move points at an erased person. Their gifts stay in every unit's money (the books keep them);
  // the move leaves them out, and a move that was only about them is not made. Reviewing a row's gift-ness is the books.
  const erasedIds = new Set(people.filter(p => p.erased_at).map(p => p.id));
  // HONEST-15 item 1: ONE GATE, over every move, so a new one is held unless it is named as asking nothing. A move is
  // made from the people it may ask; a person held for a thank-you gets the thank-you instead. FIX-89 item 5: all of them.
  // It was only those another move would have asked, so somebody with two gifts and neither thanked had no move at all.
  const waysByLead = new Map(U.flatMap(x => x.ids.map(id => [id, x.ways])));
  for (const make of [...LIBRARY, impactNote, thankFirst]) {
    const kind = MAKER_KIND[make.name];
    if (!kind) throw new Error(`insights: ${make.name} has no kind in MAKER_KIND`);
    const gated = !THANK.NO_ASK_KINDS.has(kind);
    const c = make(gated ? U.filter(x => THANK.allowed(kind, x.hold)) : U, ctx, { gifts, people, units, unitOf });
    if (c && erasedIds.size && c.kind !== "review") c.items = c.items.map(i => Array.isArray(i.ids) && i.ids.some(id => erasedIds.has(id)) ? { ...i, ids: i.ids.filter(id => !erasedIds.has(id)) } : i).filter(i => !Array.isArray(i.ids) || i.ids.length);
    if (c) for (const it of c.items) fitHow(it, waysByLead.get(it.lead));
    if (c && c.items.length) cards.push(finishCard(c, ctx));
  }
  const live = cards.filter(c => c.items.length);
  live.sort((a, b) => rankOf(a) - rankOf(b) || b.cents - a.cents);

  const ladder = [...RUNGS.slice(1), "planned"].map(rung => {
    const xs = rung === "planned" ? U.filter(x => x.planned) : U.filter(x => x.rung === rung);
    return { rung, label: RUNG_LABEL[rung], sentence: RUNG_SENTENCE[rung], units: xs.length, people: xs.reduce((n, x) => n + x.ids.length, 0),
             cents: xs.reduce((n, x) => n + x.L12, 0), slipping: xs.filter(x => x.status === "slipping").length, up: xs.filter(x => x.status === "up").length,
             ids: xs.flatMap(x => x.ids) };
  });

  const deck = buildDeck(live, input.deckCap);

  return {
    asOf, coverage, majorLine: line, stats, ladder, deck,
    centsSentence: "Dollars on the ladder are each rung's giving in the 12 months to the end of your gift history.",
    units: U.map(x => ({ ...unitView(x), undatedNote: undatedNote(x, importName) })),
    cards: live,
  };
}

const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;
function rankOf(c) {
  if (c.kind === "review") return -2;      // the totals are not right until these are settled
  if (c.kind === "pace") return -1;
  const i = RANK_ORDER.indexOf(c.rung);
  return i < 0 ? RANK_ORDER.length : i;
}
function unitView(x) {
  return { key: x.key, name: x.name, ids: x.ids, lead: x.lead, rung: x.rung, rungLabel: RUNG_LABEL[x.rung], status: x.status, statusLabel: STATUS_LABEL[x.status],
           planned: x.planned, plannedWhy: x.plannedWhy, signals: x.signals, lifetimeCents: x.lifetime, l12Cents: x.L12, p12Cents: x.P12, gifts: x.count,
           rhythm: x.rhythm.words, nextWindow: x.rhythm.next, owner: x.owner };
}
function indexOutcomes(rows, asOf) {
  const m = new Map();
  for (const r of rows || []) {
    if (r.state === "snoozed" && r.until && ymd(r.until) <= asOf) continue;   // the snooze ran out
    m.set(r.item_key, r);
  }
  return m;
}

// Facts the brief asks the org to see about itself (the first-look numbers).
function orgStats(U, gifts, years, dataEnd, reviewed, lastDated) {
  const pos = gifts.filter(g => g.amount_cents > 0 && reviewed[g.id] !== "not_gift" && !CHECK.isUnconfirmed(g));   // FIX-70: the one counts rule's half a loaded row can answer
  const givers = U.filter(x => x.count > 0);
  const yearSet = y => new Set(givers.filter(x => x.byYear[y] > 0).map(x => x.key));
  const y0 = +dataEnd.slice(0, 4), y1 = y0 - 1, y2 = y0 - 2;
  const S0 = yearSet(y0), S1 = yearSet(y1), S2 = yearSet(y2);
  const firstIn = y => givers.filter(x => x.first && +x.first.date.slice(0, 4) === y);
  const again = years.again, ft = firstIn(again.first);
  const lybunt = givers.filter(x => S1.has(x.key) && !S0.has(x.key));
  const big = lybunt.filter(x => x.byYear[y1] >= 100000);
  const decSpan = [`${years.december}-12-01`, `${years.december}-12-31`];   // FIX-300: the year-end card's own December
  const dec = givers.filter(x => x.dated.some(g => g.date >= decSpan[0] && g.date <= decSpan[1]));
  const decCents = pos.filter(g => g.date && g.date >= decSpan[0] && g.date <= decSpan[1]).reduce((n, g) => n + g.amount_cents, 0);
  const totals = givers.map(x => x.lifetime).sort((a, b) => b - a);
  const all = totals.reduce((n, c) => n + c, 0);
  const top10 = totals.slice(0, 10).reduce((n, c) => n + c, 0);
  // pace runs to the last dated gift: a file that ends Sep 30 is compared to Sep 30 last year
  const paceEnd = lastDated && lastDated < dataEnd ? lastDated : dataEnd;
  const md = paceEnd.slice(5);
  const paceThis = pos.filter(g => g.date && g.date >= `${y0}-01-01` && g.date <= paceEnd).reduce((n, g) => n + g.amount_cents, 0);
  const lastEnd = `${y1}-${md === "02-29" ? "02-28" : md}`;
  const paceLast = pos.filter(g => g.date && g.date >= `${y1}-01-01` && g.date <= lastEnd).reduce((n, g) => n + g.amount_cents, 0);
  return {
    givers: givers.length,
    byYear: { [y2]: S2.size, [y1]: S1.size, [y0]: S0.size },
    retainedFromPrior: [...S2].filter(k => S1.has(k)).length, retainedYears: [y2, y1],
    firstTime: { year: again.first, count: ft.length, gaveAgain: ft.filter(x => x.byYear[again.next] > 0).length, soFar: again.soFar },
    lybunt: { year: y1, count: lybunt.length, cents: lybunt.reduce((n, x) => n + x.byYear[y1], 0), big: big.length, bigCents: big.reduce((n, x) => n + x.byYear[y1], 0) },
    december: { year: years.december, count: dec.length, cents: decCents },
    top10Share: all ? Math.round((top10 / all) * 10000) / 100 : 0,
    once: givers.filter(x => x.count === 1).length,
    pace: { end: paceEnd, lastEnd, thisCents: paceThis, lastCents: paceLast },
  };
}

// ── THE CARD ───────────────────────────────────────────────────────────────
// make() returns { kind, rung, title, items: [item], why, facts, does }.
// An item is one giving unit: { key, name, ids, lead, facts:[[label,value]],
// how: { who, when, channel, say, ask }, cents }.
// HONEST-6 item 4 (fleet: "Lapsing donors dialog lists Osric Ravensmere twice ($1,500 and $1,200)"). Two records
// with one name are two rows of a card, and read as one person listed twice. Each now carries what tells it apart
// (its city, else its email) and says that another record has the same name, so a merge is one click away in
// Data health rather than a guess.
// Each org's records by name, built once per people map (a 25,000-person org has many cards to finish).
const NAME_INDEX = new WeakMap();
function namesOf(personById) {
  if (!NAME_INDEX.has(personById)) {
    const m = new Map();
    // SAFE-7: an erased (or trashed) record is not one of "the records with this name": it can't be merged or named.
    for (const p of personById.values()) { if (p.erased_at || p.deleted_at) continue; const k = String(p.name || "").trim().toLowerCase(); if (k) m.set(k, [...(m.get(k) || []), p.id]); }
    NAME_INDEX.set(personById, m);
  }
  return NAME_INDEX.get(personById);
}
function sameNamesApart(items, personById) {
  const byName = new Map();
  for (const it of items) { const k = String(it.name || "").trim().toLowerCase(); if (k) byName.set(k, [...(byName.get(k) || []), it]); }
  for (const group of byName.values()) {
    // A card can list one record more than once (Review is a row per gift): only distinct records are "same name".
    // HONEST-12 item 6: and the count is every record of that name in the org, not only the ones on this card
    // (four records at $2,686.20 read "record 1 of 2" when two of them were on the card).
    const onCard = [...new Set(group.map(it => it.lead))];
    const named = String(group[0].name || "").trim().toLowerCase();
    const inOrg = (personById && namesOf(personById).get(named)) || [];
    const leads = [...inOrg, ...onCard.filter(l => !inOrg.includes(l))];
    if (leads.length < 2) continue;
    const tag = lead => { const p = personById && personById.get(lead); return p ? String(p.city || p.email || "").trim() : ""; };
    const tags = leads.map(tag);
    const apart = new Set(tags.filter(Boolean)).size === leads.length;
    group.forEach(it => {
      const i = leads.indexOf(it.lead);
      it.name = `${it.name} (${apart ? tags[i] : `record ${i + 1} of ${leads.length}`})`;
      it.sameName = `${leads.length === 2 ? "Another record has" : `${leads.length - 1} other records have`} this name. If they are one person, merge them in Data health.`;
    });
  }
}
function finishCard(c, ctx) {
  // an item done, snoozed or dismissed stays off until its snooze runs out
  c.items = c.items.filter(it => !ctx.outcomes.has(`${c.kind}:${it.key}`));
  c.items.sort((a, b) => b.cents - a.cents);
  sameNamesApart(c.items, ctx.personById);
  c.cents = c.items.reduce((n, it) => n + it.cents, 0);
  c.ids = [...new Set(c.items.flatMap(it => it.ids))];
  c.people = c.items.length;
  const lead = c.items[0];
  c.how = lead ? lead.how : null;
  c.words = {
    what: c.what ? c.what(c) : `${plural(c.items.length, "giver")}.`,
    why: c.why,
    how: lead && lead.how ? howWords(lead.how, lead) : "",
  };
  delete c.what;
  // the card's own counts and dollars are facts too, so its words may say them
  c.cardFacts = [...(c.cardFacts || []), ["givers", String(c.items.length)], ["dollars", money(c.cents)], ...(c.more ? c.more(c) : [])];
  delete c.more;
  c.facts = factsOf(c);
  c.rungLabel = RUNG_LABEL[c.rung] || null;
  return c;
}
function howWords(h, it) {
  const bits = [];
  if (h.who) bits.push(`${h.who} ${h.channel ? h.channel.toLowerCase() : "reaches out"}`);
  if (h.when) bits.push(h.when.words);
  let s = bits.length ? `${bits.join(", ")}.` : "";
  if (h.ask) s += ` ${h.ask.words}`;
  return s.trim();
}
// Every number a card's words may use: its facts, its items' facts and asks.
function factsOf(c) {
  const out = [];
  for (const [k, v] of c.cardFacts || []) out.push([k, v]);
  for (const it of c.items) {
    for (const [k, v] of it.facts) out.push([`${it.name}: ${k}`, v]);
    if (it.how && it.how.ask) out.push([`${it.name}: ask`, it.how.ask.words]);
    if (it.how && it.how.when) out.push([`${it.name}: when`, it.how.when.words]);
    if (it.how && it.how.say) out.push([`${it.name}: say`, it.how.say]);
  }
  return out;
}
// The number check: every number in the words appears in the facts.
const NUM_RE = /\$?\d[\d,]*(?:\.\d+)?%?/g;
const normNum = s => s.replace(/[$,%]/g, "").replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1");
function numbersIn(text) { return (String(text || "").match(NUM_RE) || []).map(normNum).filter(Boolean); }
function numbersOk(words, facts) {
  const have = new Set(numbersIn(facts.map(([k, v]) => `${k} ${v}`).join(" ")));
  const bad = numbersIn(words).filter(n => !have.has(n));
  return { ok: bad.length === 0, bad };
}

const whoFor = (x, rung) => (rung === "major" ? "The director" : x.owner || "You");
// SWEEP-1 · WHAT A MOVE'S NOTE CALLS SOMEBODY is shared/greeting.js, the
// one rule every other draft reads (FIX-45, FIX-56): the salutation, an
// organisation's named contact or "friends at" it, both people of a couple.
// This file had its own, which said "Hello" to every foundation and "Hi &" to
// "Mr & Mrs. Dunwell". greeting.js is an ES module; insightsData awaits
// `ready` before it runs the engine.
let GREET = null;
const ready = Promise.all([import("../../shared/greeting.js"), import("../../shared/smartAmounts.js"), ASK.ready]).then(([g, a]) => { GREET = g; SA = a; });
const hello = x => {
  const u = x.unit || { people: [] };
  const solo = u.people.length === 1 ? u.people[0] : null;
  const org = u.people.length > 0 && !isPersonUnit(u);
  const name = String(x.name || "").trim();
  // POLISH-4: the one opening line (greeting.js greetingLine): never "Dear Dr.", "Hi &" or "Hi K".
  return GREET ? GREET.greetingLine({ name, kind: org ? "organisation" : (solo && solo.kind), salutation: solo && solo.salutation,
    contactName: solo && solo.contact_name, spouseName: solo && solo.spouse_name,
    ...(org || (solo && /^organi[sz]ation$/.test(solo.kind || "")) ? { to: (solo && solo.email) || "" } : {}) }, { word: "Hi", punct: "" }) : `Dear ${name}`;   // POLISH-7: the note goes to the record's address
};
const yearsLine = x => Object.keys(x.byYear).sort().map(y => `${money(x.byYear[y])} (${y})`).join(", ");
// FLOWS-1 item 9: a window runs forward. One whose end is already behind its
// start ("between Nov 3, 2026 and Nov 29, 2024") is "now", starting today.
const windowWords = (from, to) => (from && to && to < from) ? { from, to: from, words: "now" }
  : ({ from, to, words: from === to ? `on ${longDate(from)}` : `between ${longDate(from)} and ${longDate(to)}` });
const reachable = x => !x.noContact;
// FIX-85: "thanked" is said of a gift with a thank-you on record. One from before the org started with Steward waits for
// none and may have none, so it is said the way it is. (Rows that carry no `thanked` column say what they always did.)
const thankedDay = d => !d || ((d.gifts || [d]).every(g => g.thanked !== false));
const thankedWord = d => (thankedDay(d) ? ", thanked" : "");
const thankedAll = xs => (xs.every(x => thankedDay(x.firstDay)) ? "These are thanked" : "None of them waits for a thank-you");

// ── THE INSIGHT LIBRARY ────────────────────────────────────────────────────
const LIBRARY = [
  // 9. Rows that may not be gifts
  function review(U, ctx, { gifts }) {
    const rows = gifts.filter(g => g.amount_cents > 0 && g.sig.notGift && !ctx.reviewed[g.id]);
    if (!rows.length) return null;
    const items = rows.map(g => ({
      key: "g:" + g.id, giftId: g.id, name: g.unit.name, ids: g.unit.people.map(p => p.id), lead: g.donor_id, cents: g.amount_cents,
      reason: g.sig.notGift.why, memo: [g.memo, g.notes].filter(Boolean).join(" · "), date: g.date,
      facts: [["amount", money(g.amount_cents)], ["date", g.date ? longDate(g.date) : "no date"], ["memo", [g.memo, g.notes].filter(Boolean).join(" · ")], ["reason", g.sig.notGift.why]],
      how: null,
      // HOME-3: Partly a gift (a sponsorship with tickets, an item bought
      // above its value) is offered on every row but a raffle.
      partly: g.sig.notGift.kind !== "raffle",
      // ASKS-2: the reason and the memo's pattern (the person's name, years and seasons out) group the rows
      kind: g.sig.notGift.kind || "other",
      pattern: NOTGIFT.patternOf([g.memo, g.notes].filter(Boolean).join(" · "), [(g.unit.people.find(p => p.id === g.donor_id) || {}).name]),
    }));
    return {
      kind: "review", rung: null, title: "Rows that may not be gifts",
      groups: NOTGIFT.groupsOf(items),
      what: c => `${plural(c.items.length, "row")} (${money(c.items.reduce((n, i) => n + i.cents, 0))}) look like purchases, tickets or reimbursements, not gifts.`,
      why: "A purchase or a reimbursement counted as a gift makes every total and every ask built on it wrong. Nothing changes until you decide each one.",
      cardFacts: [["rows", String(items.length)], ["dollars", money(items.reduce((n, i) => n + i.cents, 0))]],
      items, does: [{ action: "keep", label: "Keep as gift" }, { action: "partly", label: "Partly a gift" }, { action: "not_gift", label: "Not a gift" }],
    };
  },
  // 10. Pace left the cards (HOME-3): it is the greeting's sentence, read
  // from numbers.vsLastYear so Home, Fundraising and the Board say one number.
  // 2. Year-end givers due
  function yearEnd(U, ctx) {
    if (!ctx.years.yearEnd.open) return null;   // FIX-300: nobody missed a year-end that hasn't come
    // "yet" once it is year-end, and never as if the gifts on file reached today when they stop before it
    const yet = ctx.years.yearEnd.begun, ends = ctx.coverage.stale ? ` Your gifts on file end ${longDate(ctx.coverage.lastDated)}, so check before you ask.` : "";
    const y1 = ctx.years.december, from = `${y1}-12-01`, to = `${y1}-12-31`, season = `${ctx.thisYear}-11-01`;
    const xs = U.filter(x => reachable(x) && x.dated.some(g => g.date >= from && g.date <= to) && !x.dated.some(g => g.date >= season));
    if (!xs.length) return null;
    // SWEEP-1: what they already gave this fiscal year is said, and the ask is
    // last December's gift less it. A foundation that gave $25,000 in September
    // was asked for last December's $50,000 on top. Given as much already: no move.
    const items = xs.map(x => {
      const dec = x.dated.filter(g => g.date >= from && g.date <= to).reduce((n, g) => n + g.amount_cents, 0);
      const fy = x.dated.filter(g => g.date >= ctx.fyStart && g.date <= ctx.asOf).reduce((n, g) => n + g.amount_cents, 0);
      if (fy >= dec) return null;
      // NUMBERS-4: the one rule's ask (shared/numbers/ask.js), less what they
      // have already given this fiscal year (SWEEP-1), rounded the one way.
      const one = oneAsk(x), ask = one ? (fy > 0 ? naturalCents(one.cents - fy) : one.cents) : null;
      const since = longDate(ctx.fyStart).replace(/, \d{4}$/, "");
      const when = ctx.asOf <= `${ctx.thisYear}-11-15` ? windowWords(ctx.asOf > season ? ctx.asOf : season, `${ctx.thisYear}-11-15`) : windowWords(ctx.asOf, `${ctx.thisYear}-12-15`);
      return { key: x.key, name: x.name, ids: x.ids, lead: x.lead, cents: dec - fy,
        what: `Gave ${money(dec)} in December ${y1}${fy > 0 ? `, and ${money(fy)} since ${since}` : ""}.${yet ? " Nothing yet this year-end." : ""}${ends}`,
        facts: [[`December ${y1}`, money(dec)], ...(ends ? [["gifts on file end", longDate(ctx.coverage.lastDated)]] : []), ...(fy > 0 ? [[`since ${since}`, money(fy)]] : []), ...(ask ? [["ask", money(ask)]] : [])],
        how: { who: whoFor(x, x.rung), channel: dec >= 100000 ? "Call" : "Note", when,
          say: `${hello(x)}, thank you for your gift last December. It mattered. We're planning this year's year-end and hoped we could count on you again.`,
          ask: x.noAsk || !one ? null : fy > 0
            ? { cents: ask, words: `Ask ${money(ask)}: the suggested ${money(one.cents)} (${one.words.replace(/^Ask \$[\d,.]+: /, "").replace(/\.$/, "")}), less the ${wholeMoney(fy)} given since ${since}${roundedWord(ask, one.cents - fy)}.`, rule: `${ASK.RULE} Retain takes off what they have given this fiscal year.` }
            : one } };
    }).filter(Boolean);
    if (!items.length) return null;
    // ASKS-2: the button never names a day gone. On or before Nov 1 every
    // task is due on it; after it they are due from today, spread as ATLAS-7
    // spreads first calls, the largest givers first (server/insights/taskSpread.js).
    const leads = [...new Set([...items].sort((a, b) => b.cents - a.cents).map(i => i.lead).filter(Boolean))].slice(0, 50);
    const plan = TASKS.cardTasks(leads.length, ctx.asOf, season);
    const dueOf = new Map(leads.map((l, i) => [l, plan.dues[i]]));
    for (const it of items) if (dueOf.has(it.lead)) it.taskDue = dueOf.get(it.lead);
    return {
      kind: "year_end", rung: "retain", title: "Year-end givers due",
      what: c => `${plural(c.items.length, "giver")} gave ${money(c.items.reduce((n, i) => n + i.cents, 0))} in December ${y1}${yet ? " and haven't given this year-end yet" : ""}.${ends}`,
      why: `In your own data, ${plural(ctx.stats.december.count, "donor")} gave ${wholeMoney(ctx.stats.december.cents)} in December ${y1}. December givers do best when asked in early November.`,
      cardFacts: [["December givers", String(ctx.stats.december.count)], ["December dollars", money(ctx.stats.december.cents)], ["December dollars, rounded", wholeMoney(ctx.stats.december.cents)], ["year", String(y1)]],
      items, does: [{ action: "call_list", label: "Make a call list" }, { action: "task", label: plan.label, says: plan.sentence }, { action: "group", label: "Make a group" }],
    };
  },
  // 3. Sponsors not renewed, or downgraded. HOME-3: a downgrade is the last
  // level against the one before it, whatever years they fall in (two sponsors
  // went Platinum and Gold to Silver from 2024 to 2025 and the card said "0 at
  // a lower level"); a sponsor already at the top level is offered nothing above it.
  function sponsors(U, ctx) {
    const y = ctx.thisYear, items = [];
    const rank = lv => SPONSOR_LEVELS.indexOf(lv);
    const top = arr => arr.reduce((b, v) => (rank(v.level) > rank(b.level) ? v : b), arr[0]);
    for (const x of U.filter(reachable)) {
      const s = x.sig.sponsor;
      if (!s.length) continue;
      const years = [...new Set(s.map(v => v.year))].sort((a, b) => b - a);
      const Ly = years[0], Py = years[1];
      const L = top(s.filter(v => v.year === Ly)), P = Py ? top(s.filter(v => v.year === Py)) : null;
      const down = !!P && rank(L.level) < rank(P.level);
      let state = null;
      if (Ly === y - 1) state = "not_renewed";
      else if (Ly === y && down) state = "downgraded";
      if (!state) continue;
      const offer = down ? P.level : (rank(L.level) < SPONSOR_LEVELS.length - 1 ? SPONSOR_LEVELS[rank(L.level) + 1] : null);
      const lvl = v => `${v.half ? "half " : ""}${cap(v.level)}`;
      const anniv = `${y}${L.date.slice(4)}`;
      const from = addDays(anniv, -42) > ctx.asOf ? addDays(anniv, -42) : ctx.asOf;
      const facts = [[`${Ly} level`, lvl(L)], [`${Ly} amount`, money(L.cents)], [`${Ly} date`, longDate(L.date)]];
      if (P) facts.push([`${Py} level`, lvl(P)], [`${Py} amount`, money(P.cents)]);
      items.push({ key: x.key, name: x.name, ids: x.ids, lead: x.lead, cents: L.cents, state, down,
        what: state === "not_renewed" ? `${cap(lvl(L))} sponsor in ${Ly} at ${money(L.cents)}${P ? `, ${lvl(P)} in ${Py}` : ""}. No renewal yet this year.`
                                      : `${cap(lvl(P))} sponsor in ${Py}, ${lvl(L)} in ${Ly}.`,
        levels: { last: { year: Ly, level: lvl(L), cents: L.cents }, prev: P ? { year: Py, level: lvl(P), cents: P.cents } : null },
        facts,
        how: { who: whoFor(x, x.rung), channel: "Call", when: state === "not_renewed" && anniv >= ctx.asOf ? windowWords(from, anniv) : windowWords(ctx.asOf, addDays(ctx.asOf, 14)),
          say: `${hello(x)}, your ${lvl(L)} sponsorship ${Ly === y ? "this year" : "last year"} made the night. ${state === "not_renewed" ? "We'd love to have you back" : "Thank you for staying with us"}${offer ? (down ? `, and we'd love to see you at ${cap(offer)} again, as in ${Py}` : `, and there's a ${cap(offer)} level this year if you'd like to go further`) : ""}.`,
          ask: x.noAsk ? null : { cents: L.cents,
            words: state === "not_renewed" ? `Ask to renew at ${cap(L.level)} (${money(L.cents)})${offer ? `, and offer ${cap(offer)}` : ""}.` : `Ask to return to ${cap(offer)} (${money(P.cents)}), their ${Py} level.`,
            rule: !offer ? "Sponsor renewal asks last year's level. At the top level there is no higher one to offer."
              : down ? "Sponsor renewal asks the last level and offers the level they gave at before it."
              : "Sponsor renewal asks last year's level and offers the next one up." } } });
    }
    if (!items.length) return null;
    return {
      kind: "sponsors", rung: "retain", title: "Sponsors to renew",
      what: c => `${plural(c.items.filter(i => i.state === "not_renewed").length, "sponsor")} from ${y - 1} not renewed yet, ${plural(c.items.filter(i => i.down).length, "sponsor")} at a lower level than the year before.`,
      why: "A sponsor asked before last year's date usually renews. One asked after it often has already spent that budget.",
      cardFacts: [["year", String(y - 1)], ["this year", String(y)]], items,
      more: c => [["not renewed", String(c.items.filter(i => i.state === "not_renewed").length)], ["lower level", String(c.items.filter(i => i.down).length)]],
      does: [{ action: "call_list", label: "Make a call list" }, { action: "task", label: "Create tasks" }],
    };
  },
  // 11. Lapsing (HOME-3, Keep): a regular giver gone quiet past their usual
  // time. Majors have their own card; one person is one move either way.
  function lapsing(U, ctx) {
    // lapsing, not lapsed: the last gift is within 18 months of the end of the data
    const xs = U.filter(x => reachable(x) && x.status === "slipping" && x.timeQuiet && x.rung !== "major" && x.lastDay && daysBetween(x.lastDay.date, ctx.dataEnd) <= LAPSING_MAX_DAYS);
    if (!xs.length) return null;
    const items = xs.map(x => {
      const g = x.lastDay, yr = g.date.slice(0, 4), yearCents = x.byYear[yr] || g.amount_cents;
      return { key: x.key, name: x.name, ids: x.ids, lead: x.lead, cents: yearCents,
        what: `Last gave ${dayMoney(g)} on ${longDate(g.date)}${x.rhythm.words ? ` (${x.rhythm.words.toLowerCase()})` : ""}. Nothing since.`,
        facts: [[`last ${dayGifts(g)}`, dayMoney(g)], ["last gift date", longDate(g.date)], [`${yr} giving`, money(yearCents)]],
        how: { who: whoFor(x, x.rung), channel: g.amount_cents >= 100000 ? "Call" : "Note", when: windowWords(ctx.asOf, addDays(ctx.asOf, 14)),
          say: `${hello(x)}, thank you for your gift in ${monthYear(g.date)}. It did real good, and we'd love to have you with us again this year.`,
          ask: x.noAsk ? null : lastGiftAsk(g) } };
    });
    return {
      kind: "lapsing", rung: "retain", title: "Lapsing donors",
      what: c => `${plural(c.items.length, "regular donor")} gave before and ${c.items.length === 1 ? "has" : "have"} gone quiet past their usual time.`,
      why: "A donor who misses their usual time is easiest to keep in the first months after it. Ask for what they gave last, and thank them first.",
      cardFacts: [], items,
      does: [{ action: "call_list", label: "Make a call list" }, { action: "task", label: "Create tasks" }],
    };
  },
  // 4. First gift, no second yet
  function secondGift(U, ctx) {
    const from = addDays(ctx.dataEnd, -SECOND_MAX_DAYS + 1);
    // MOPUP-2: someone whose file stated what they gave before Steward is never a first-time giver (gaveBefore).
    const xs = U.filter(x => reachable(x) && x.occasions === 1 && x.firstDay && x.firstDay.date >= from && !(x.statedCents > 0));
    if (!xs.length) return null;
    const ft = ctx.stats.firstTime;
    const items = xs.map(x => {
      // HONEST-15 item 2: only someone thanked, whose first gift is 90 days old or more, gets here (impactNote before that).
      const g = x.firstDay, last = addDays(g.date, SECOND_MAX_DAYS), month = addDays(ctx.asOf, 30);
      const when = windowWords(ctx.asOf, last < month ? last : month);
      return { key: x.key, name: x.name, ids: x.ids, lead: x.lead, cents: g.amount_cents,
        what: `First gift of ${money(g.amount_cents)} on ${longDate(g.date)}${thankedWord(g)}. Nothing since.`,
        facts: [["first gift", money(g.amount_cents)], ["first gift date", longDate(g.date)]],
        how: { who: whoFor(x, x.rung), channel: g.amount_cents >= 25000 ? "Call" : "Note", when,
          say: `${hello(x)}, your first gift in ${monthYear(g.date)} is already at work. Here's one thing it did. Would you give again?`,
          ask: x.noAsk ? null : oneAsk(x) } };
    });
    return {
      kind: "second_gift", rung: "second", title: "First gift, no second yet",
      what: c => `${plural(c.items.length, "donor")} made a first gift in the last 12 months, ${MAY_ASK.SECOND_ASK_DAYS} days ago or more, and no second.`,
      why: ft.count ? `In your own data, ${ft.gaveAgain} of ${ft.count} first-time donors from ${ft.year} ${ft.soFar ? "have given again so far this year" : "gave again the next year"}. ${thankedAll(xs)}, and their first gift is ${MAY_ASK.SECOND_ASK_DAYS} days old or more, so a second ask is welcome now.`
                    : `${thankedAll(xs)}, and their first gift is ${MAY_ASK.SECOND_ASK_DAYS} days old or more, so a second ask is welcome now.`,
      cardFacts: [["gave again", String(ft.gaveAgain)], ["first-time donors", String(ft.count)], ["year", String(ft.year)], ["days", "90"], ["months", "12"]],
      items, does: [{ action: "draft", label: "Draft a note" }, { action: "task", label: "Create tasks" }, { action: "group", label: "Make a group" }],
    };
  },
  // 4b. MOPUP-2 · Gave before Steward, once since. An imported organization
  // whose file stated $37,206 read "First gift of $244 on Oct 7, 2026. Nothing
  // since." The stated lifetime is their history; one gift in Steward is not a first.
  function gaveBefore(U, ctx) {
    const from = addDays(ctx.dataEnd, -SECOND_MAX_DAYS + 1);
    const xs = U.filter(x => reachable(x) && x.statedCents > 0 && x.occasions === 1 && x.firstDay && x.firstDay.date >= from);
    if (!xs.length) return null;
    const items = xs.map(x => {
      const g = x.firstDay;
      const what = x.sinceCents > 0
        ? `Gave ${money(x.statedCents)} before Steward; ${money(x.sinceCents)} since.`
        : `Gave ${money(x.statedCents)} before Steward, the latest ${dayMoney(g)} on ${longDate(g.date)}.`;
      return { key: x.key, name: x.name, ids: x.ids, lead: x.lead, cents: g.amount_cents, what,
        facts: [["given before Steward", money(x.statedCents)], ...(x.sinceCents > 0 ? [["since", money(x.sinceCents)]] : []),
                [`latest ${dayGifts(g)}`, dayMoney(g)], ["latest gift date", longDate(g.date)]],   // NUMBERS-11: each gift of the day
        how: { who: whoFor(x, x.rung), channel: g.amount_cents >= 25000 || x.statedCents >= 1000000 ? "Call" : "Note",
          when: windowWords(ctx.asOf, addDays(ctx.asOf, 14)),
          say: `${hello(x)}, thank you for your gift in ${monthYear(g.date)}, and for everything you gave before it. Would you give again before the year is out?`,
          ask: x.noAsk ? null : oneAsk(x) } };
    });
    return {
      kind: "gave_before", rung: "second", title: "Gave before Steward, once since",
      what: c => `${plural(c.items.length, "donor")} gave before Steward (your file stated it) and once since.`,
      why: "Their history is in the total your file stated, not in gifts Steward can date, so they are not new. Thank them for all of it.",
      cardFacts: [], items,
      does: [{ action: "draft", label: "Draft a note" }, { action: "task", label: "Create tasks" }],
    };
  },
  // 5. Upgraded on their own
  function upgraded(U, ctx) {
    const xs = U.filter(x => reachable(x) && x.occasions >= 2 && x.status === "up" || (reachable(x) && x.occasions >= 2 && x.designated.length && x.status !== "slipping"));
    if (!xs.length) return null;
    const items = xs.map(x => {
      const fdn = x.dated.find(g => g.date >= addDays(ctx.dataEnd, -364) && !byCard(g) && /\bfoundation\b/i.test(g.sig.text));
      const fdnName = fdn ? (String(fdn.sig.text).match(/((?:The\s+)?[A-Z][\w'&]*(?:\s+[A-Z][\w'&]*)*\s+Family Foundation|(?:The\s+)?[A-Z][\w'&]*(?:\s+[A-Z][\w'&]*)*\s+Foundation)/) || [])[1] : null;
      const before = x.days.filter(g => g.date < addDays(ctx.dataEnd, -364)).slice(-1)[0];
      const after = x.days.filter(g => g.date >= addDays(ctx.dataEnd, -364)).sort((a, b) => b.amount_cents - a.amount_cents)[0];
      const facts = [["12 months before", money(x.P12)], ["last 12 months", money(x.L12)]];
      if (before) facts.push([`earlier ${dayGifts(before)}`, `${dayMoney(before)} (${monthYear(before.date)})`]);   // NUMBERS-11: each gift of the day
      if (after) facts.push([`recent ${dayGifts(after)}`, `${dayMoney(after)} (${monthYear(after.date)})`]);
      // POLISH-5: the thank-you names the gift the profile's header shows as Last
      // gift (the newest one), not the biggest day of the year, which the header never shows.
      const lastOne = (x.days || []).slice(-1)[0] || null;   // a day's gifts are one gift (INSIGHTS §9)
      // FLOWS-3 (W-1108-Volunteers-03X): a gift is named with ITS OWN fund. A
      // $100 gift to General Operating never reads "for Endowment" because an
      // earlier gift was designated there.
      const fundOf = day => { const fs = [...new Set(((day && day.gifts) || []).map(g => g.own_fund).filter(Boolean))]; return fs.length === 1 ? fs[0] : null; };
      const lastFund = fundOf(lastOne), afterFund = fundOf(after);
      if (lastOne) facts.push([`last ${dayGifts(lastOne)}`, `${dayMoney(lastOne)} (${monthYear(lastOne.date)})`]);
      if (lastOne && lastOne.gifts.some(g => g.given)) facts.push(["given", dayGiven(lastOne).join(", ")]);
      if (fdnName) facts.push(["through", fdnName]);
      if (x.designated.length) facts.push(["designated", x.designated[0]]);
      return { key: x.key, name: x.name, ids: x.ids, lead: x.lead, cents: x.L12,
        what: `${money(x.P12)} in the 12 months before, then ${money(x.L12)} in the last 12 months${after ? `, including ${dayMoney(after)} in ${monthYear(after.date)}` : ""}${fdnName ? ` through ${fdnName}` : ""}${afterFund ? ` for ${afterFund}` : ""}.`,
        facts,
        how: { who: whoFor(x, "upgrade"), channel: "Visit", when: windowWords(ctx.asOf, addDays(ctx.asOf, 30)),
          say: `${hello(x)}, thank you. Your ${lastOne ? PW.giftOf(dayGiven(lastOne)) : "gift"}${fdnName ? ` through ${fdnName}` : ""}${lastOne && lastFund ? ` for ${lastFund}` : ""} went further than you might know. Could we show you what it did, in person?`,
          ask: x.noAsk ? null : oneAsk(x) } };
    });
    return {
      kind: "upgraded", rung: "upgrade", title: "Upgraded on their own",
      what: c => `${plural(c.items.length, "donor")} gave much more in the last 12 months than the 12 before, moved into a family foundation, or designated a program.`,
      why: "A donor who raises their own gift is telling you they want to be closer. Thank them first, then invite them in.",
      cardFacts: [["months", "12"]], items,
      does: [{ action: "brief", label: "Build a visit briefing" }, { action: "task", label: "Create a task" }, { action: "draft", label: "Draft a thank-you" }],
    };
  },
  // 1. Major donor slipping
  function majorSlipping(U, ctx) {
    // FIX-300: the years the status compared (years.js), so the card and the profile never disagree
    const y = ctx.years.behind, y0 = y.now, y1 = y.last;
    const xs = U.filter(x => reachable(x) && x.rung === "major" && x.status === "slipping" && x.yearBehind && (x.byYear[y1] || 0) >= ctx.line.cents);
    if (!xs.length) return null;
    const items = xs.map(x => {
      const last = x.byYear[y1] || 0, { due, now } = x.behind, gap = due - now;
      // NUMBERS-4: the range runs from half the one rule's ask to the ask.
      const one = oneAsk(x), hi = one ? one.cents : naturalCents(last), lo = naturalCents(Math.round(hi * 0.5));
      const decGiver = x.rhythm.kind === "year_end";
      return { key: x.key, name: x.name, ids: x.ids, lead: x.lead, cents: gap,
        what: y.early ? (y.current ? `${money(due)} by ${dayOf(y.by)} last year, ${money(now)} so far in ${y0}.` : `${money(due)} by ${dayOf(y.by)}, ${y1}, ${money(now)} by ${dayOf(ctx.dataEnd)}, ${y0}.`)
          : `${money(due)} in ${y1}, ${money(now)} ${y.current ? "so far " : ""}in ${y0}: ${money(gap)} to match ${y.current ? "last year" : y1}.`,
        facts: [["giving by year", yearsLine(x)], [y.early ? `by ${longDate(y.by)}` : `${y1}`, money(due)], [y.current ? `${y0} so far` : `by ${longDate(ctx.dataEnd)}`, money(now)], [`to match ${y.early ? "it" : y.current ? "last year" : y1}`, money(gap)]],
        how: { who: "The director", channel: "Visit", when: decGiver ? windowWords(ctx.asOf <= `${ctx.thisYear}-11-01` ? `${ctx.thisYear}-11-01` : ctx.asOf, `${ctx.thisYear}-11-15`) : windowWords(ctx.asOf, addDays(ctx.asOf, 21)),
          say: `${hello(x)}, your support has carried this work${Object.keys(x.byYear).length > 1 ? " year after year" : ""}. Before we plan next year, I'd like to sit down and hear what matters most to you now.`,
          ask: x.noAsk ? null : { range: [lo, hi], words: `History: ${yearsLine(x)}. A range to talk about: ${money(lo)} to ${money(hi)}.`, rule: `Major shows their history and suggests a range, never a single number: half the suggested ask to the ask. ${ASK.RULE}` } } };
    });
    return {
      kind: "major_slipping", rung: "major", title: "Major donor slipping",
      what: c => `${plural(c.items.length, "major donor")} ${c.items.length === 1 ? "is" : "are"} far below ${!y.current ? "the year before" : y.early ? "this time last year" : "last year"}: ${money(c.items.reduce((n, i) => n + i.cents, 0))} to match it.`,
      why: `A major donor who slips is the largest single risk on the ladder. ${ctx.line.rule}`,
      cardFacts: [["line", money(ctx.line.cents)], ["line rule", ctx.line.rule]], items,
      does: [{ action: "brief", label: "Build a visit briefing" }, { action: "task", label: "Create a task" }],
    };
  },
  // 6. Open pledges to collect
  function pledges(U, ctx) {
    const y = ctx.thisYear, items = [];
    // NUMBERS-11 item 4 (W-1128-Settings-01): a move about one pledge of several names them all, so "a $310 pledge"
    // never stands alone beside "Open pledge $920" (three open pledges) on the same profile.
    const openOf = x => (x.openPledges.length > 1
      ? ` One of ${x.openPledges.length} open pledges (${x.openPledges.map(o => money(o.balance)).join(", ")}), ${money(x.openPledges.reduce((n, o) => n + o.balance, 0))} still to come in all.` : "");
    for (const x of U) {
      if (x.unit.people.every(p => p.deceased)) continue;   // PEOPLE-1: no one collects a pledge from someone marked deceased
      for (const p of x.openPledges) {
        const inst = p.installments.slice().sort((a, b) => (a.due_date < b.due_date ? -1 : 1));
        const multi = inst.length > 1;
        // PLEDGES-2 (W-1107-Finance-20X): what is due this fiscal year is shared/numbers/pledges.js's
        // dueOf, every payment applied oldest first, as the profile's pledge says it. It counted
        // the installments not flagged paid, so $150 paid on a $100 installment still read $100 due.
        const plIn = { amount: p.cents / 100, paid: p.paid / 100, dueDate: p.due_date ? ymd(p.due_date) : "",
          installments: inst.map(i => ({ dueDate: i.due_date, amount: i.cents / 100, paid: !!i.paid_gift_id })) };
        const leftOf = PLEDGES.installmentsLeft(plIn);
        const dueNow = inst.filter((i, k) => leftOf[k].left > 0 && i.due_date && i.due_date <= ctx.fyEnd);
        const nowCents = multi ? Math.round(PLEDGES.dueOf(plIn, ctx.fyEnd) * 100) : p.balance;
        const facts = [["pledged", money(p.cents)], ["paid", money(p.paid)], ["still to come", money(p.balance)]];
        if (multi) for (const [k, i] of inst.entries()) facts.push([`${i.due_date ? i.due_date.slice(0, 4) : "Undated"} installment`, `${money(i.cents)}${leftOf[k].left <= 0 ? " (paid)" : leftOf[k].left * 100 < i.cents ? ` (${money(Math.round(leftOf[k].left * 100))} left)` : ""}`]);
        const due = (dueNow[0] && dueNow[0].due_date) || p.due_date && ymd(p.due_date);
        // HONEST-12 item 5: the letter asks for the NEXT installment, the one shared/numbers/pledges.js's summaryOf
        // names (what is left on the earliest one the payments have not covered). It said "This year's part is $500"
        // of a $500 pledge paid $125 a month: every installment due this fiscal year, summed, as if one were due.
        const nextK = multi ? inst.findIndex((i, k) => leftOf[k].left > 0) : -1;
        const next = nextK >= 0 ? { cents: Math.min(Math.round(leftOf[nextK].left * 100), p.balance), face: inst[nextK].cents, due: inst[nextK].due_date } : null;
        const nextWords = !next ? "" : next.cents < next.face
          ? `${money(next.cents)} is left on your next installment of ${money(next.face)}${next.due ? `, due ${longDate(next.due)}` : ""}.`
          : `Your next installment is ${money(next.cents)}${next.due ? `, due ${longDate(next.due)}` : ""}.`;
        items.push({ key: x.key + ":" + p.id, unit: x.key, pledgeId: p.id, still: p.balance, name: x.name, ids: x.ids, lead: x.lead, cents: nowCents || p.balance, multi,
          what: `Pledged ${money(p.cents)}: ${money(p.paid)} received, ${money(p.balance)} still to come.${multi && nowCents ? ` ${money(nowCents)} is due this year.` : ""}${openOf(x)}`,
          installments: inst.map((i, k) => ({ year: i.due_date ? i.due_date.slice(0, 4) : null, due: i.due_date, cents: i.cents, paid: leftOf[k].left <= 0 })),
          facts,
          how: { who: whoFor(x, x.rung), channel: p.balance >= 100000 ? "Call" : "Letter",
            when: due && due > ctx.asOf ? windowWords(addDays(due, -14) > ctx.asOf ? addDays(due, -14) : ctx.asOf, due) : windowWords(ctx.asOf, addDays(ctx.asOf, 14)),
            say: `${hello(x)}, thank you again for your pledge of ${money(p.cents)}. ${nextWords} Is there a way of giving that's easiest for you?`.replace(/\s+/g, " "),
            ask: { cents: next ? next.cents : p.balance, words: `Collect ${money(next ? next.cents : p.balance)}${next ? `: the next installment of the ${money(p.cents)} pledge` : ": the pledge as promised"}.`, rule: "A pledge is collected as promised; nothing new is asked." } } });
      }
    }
    if (!items.length) return null;
    const multiN = items.filter(i => i.multi).length;
    return {
      kind: "pledges", rung: "retain", title: "Open pledges to collect",
      what: c => `${plural(c.items.length, "open pledge")}, ${money(c.items.reduce((n, i) => n + i.cents, 0))} to collect now${multiN ? `; ${plural(multiN, "multi-year pledge")} with installments ahead` : ""}.`,
      why: "Money already promised is the easiest money to lose by not asking. A short, warm reminder is a service to the donor.",
      cardFacts: [["multi-year", String(multiN)]], items,
      does: [{ action: "call_list", label: "Make a call list" }, { action: "task", label: "Create tasks" }],
    };
  },
  // 7. Planned-gift signals
  function planned(U, ctx) {
    const xs = U.filter(x => reachable(x) && x.legacyReady);
    if (!xs.length) return null;
    const items = xs.map(x => ({ key: x.key, name: x.name, ids: x.ids, lead: x.lead, cents: x.lifetime + x.openPledges.reduce((n, p) => n + p.balance, 0),
      what: `Signals: ${x.plannedWhy.join(", ")}. ${money(x.lifetime)} given in all.`,
      facts: [["signals", x.plannedWhy.join(", ")], ["lifetime", money(x.lifetime)]],
      how: { who: whoFor(x, "major"), channel: "Visit", when: windowWords(ctx.asOf, addDays(ctx.asOf, 60)),
        say: `${hello(x)}, you've given in a way that tells us this work matters to you for the long run. I'd love to hear what you hope it looks like years from now.`,
        ask: { cents: null, words: "No money ask. Start a conversation about legacy and impact.", rule: "Planned never asks for money: it suggests a conversation about legacy and impact." } } }));
    return {
      kind: "planned", rung: "planned", title: "Planned-gift signals",
      what: c => `${plural(c.items.length, "donor")} show signs of legacy capacity: assets, IRA or investment gifts, a foundation, a memorial or honor gift, or long loyalty.`,
      why: "People who give from assets or in someone's memory are the likeliest to remember you in a will. The first step is a conversation, never an ask. " + LEGACY.SENTENCE,
      cardFacts: [["years", "5"], ["months of giving", "12"], ["years of giving", "3"]], items,
      does: [{ action: "brief", label: "Build a visit briefing" }, { action: "group", label: "Make a group" }],
    };
  },
  // 8. Family or network to link
  function family(U, ctx, { people }) {
    // a name in another unit's memo, a foundation memo naming people, or the same surname at the same address
    const named = [];
    const nameKeys = [];
    for (const x of U) for (const p of x.unit.people) {
      const parts = String(p.name || "").replace(/[.,]/g, " ").split(/\s+/).filter(w => w.length >= 3 && /^[A-Z]/.test(w));
      if (parts.length >= 2 && parts[0] !== parts[parts.length - 1] && !/foundation|farm|club|inc|llc/i.test(p.name)) nameKeys.push({ x, first: parts[0], last: parts[parts.length - 1] });
    }
    const edges = new Map();
    const edge = (a, b, why) => {
      if (a === b) return;
      const k = [a.key, b.key].sort().join("|");
      if (!edges.has(k)) edges.set(k, { a, b, why: [] });
      edges.get(k).why.push(why);
    };
    // A memo names someone when both their first and last name are words in it.
    // Indexed by last name, so this is one pass over each giver's memo words.
    const byLast = new Map();
    for (const n of nameKeys) (byLast.get(n.last) || byLast.set(n.last, []).get(n.last)).push(n);
    const wordsOf = t => new Set(String(t).split(/[^\p{L}\p{N}'’-]+/u).filter(Boolean).flatMap(w => [w, w.replace(/['’]s$/, "")]));
    const { WORK_NOTE_RE } = require("../../shared/giftCredit.js");   // FIX-112: a company and its employee aren't a family
    for (const x of U) {
      const words = wordsOf(x.gifts.map(g => [g.memo, g.notes].filter(Boolean).map(t => String(t).replace(WORK_NOTE_RE, "")).join(" ")).join(" "));
      if (!words.size) continue;
      for (const w of words) {
        for (const n of byLast.get(w) || []) {
          if (n.x === x || !words.has(n.first)) continue;
          const rel = x.sig.relations.find(r => wordsOf(r.of).has(n.last));
          edge(x, n.x, rel ? `${x.name}'s memo says "${rel.of}'s ${rel.word}"` : `${x.name}'s memo names ${n.first} ${n.last}`);
        }
      }
    }
    const byAddr = new Map();
    for (const p of people) {
      const last = String(p.name || "").trim().split(/\s+/).pop();
      if (!p.address || !last) continue;
      const k = `${String(p.address).toLowerCase().replace(/\W+/g, "")}|${last.toLowerCase()}`;
      (byAddr.get(k) || byAddr.set(k, []).get(k)).push(p);
    }
    for (const ps of byAddr.values()) if (ps.length > 1) {
      const xs = [...new Set(ps.map(p => U.find(x => x.ids.includes(p.id))).filter(Boolean))];
      for (let i = 1; i < xs.length; i++) edge(xs[0], xs[i], `Same surname at the same address`);
    }
    // networks: connected groups of units
    const parent = new Map();
    const find = k => { while (parent.get(k) !== k) k = parent.get(k); return k; };
    // Worth showing: a name in a memo, or two GIVING records at one address.
    for (const [k, e] of edges) {
      const memo = e.why.some(w => !/^Same surname/.test(w));
      if (!(memo ? (e.a.count || e.b.count) : (e.a.count && e.b.count))) edges.delete(k);
    }
    for (const { a, b } of edges.values()) { for (const u of [a, b]) if (!parent.has(u.key)) parent.set(u.key, u.key); parent.set(find(a.key), find(b.key)); }
    const nets = new Map();
    for (const k of parent.keys()) { const r = find(k); (nets.get(r) || nets.set(r, []).get(r)).push(k); }
    const items = [];
    for (const keys of nets.values()) {
      const xs = keys.map(k => U.find(x => x.key === k)).sort((a, b) => b.lifetime - a.lifetime);
      const netKey = "n:" + xs.map(x => x.key).sort().join("+");
      if (ctx.linksDismissed.has(netKey)) continue;
      const why = [...edges.values()].filter(e => keys.includes(e.a.key)).flatMap(e => e.why);
      const comb = xs.reduce((n, x) => n + x.lifetime, 0);
      items.push({ key: netKey, name: xs.map(x => x.name).join(", "), ids: xs.flatMap(x => x.ids), lead: xs[0].lead, cents: comb, members: xs.map(x => ({ name: x.name, ids: x.ids, lead: x.lead, cents: x.lifetime })),
        reasons: [...new Set(why)],
        facts: [["records", String(xs.length)], ["combined giving", money(comb)]], how: null });
    }
    if (!items.length) return null;
    return {
      kind: "family", rung: null, title: "Family or network to link",
      what: c => c.items.length === 1 ? `These ${c.items[0].members.length} records look like one family or network.` : `${plural(c.items.length, "group")} of records look like one family or network.`,
      why: "Linked, each profile shows what the family gives together, so nobody is asked as if they were a stranger. Steward links nothing until you say so.",
      cardFacts: [], items, does: [{ action: "link", label: "Link" }, { action: "not_related", label: "Not related" }],
    };
  },
];

// ── HONEST-15 · THE TWO MOVES THAT ASK FOR NOTHING ─────────────────────────
// A first-time donor, thanked, inside the ninety days: one short note on what the gift did.
function impactNote(U, ctx) {
  const items = U.filter(x => reachable(x) && x.firstDay && (x.hold === "wait"
      // FIX-92: a first gift that is itself the one on its way is thanked ahead. The note asks for nothing.
      || (x.hold === "coming" && x.count === 1 && !(x.statedCents > 0) && scheduledOn(x.firstDay.date, ctx.asOf)))).map(x => {
    const g = x.firstDay, until = addDays(g.date, MAY_ASK.SECOND_ASK_DAYS - 1);
    // HONEST-11 item 6: a first gift dated after today (a scheduled gift) has not come in, so nothing says it is at work.
    const ahead = !!scheduledOn(g.date, ctx.asOf);
    return { key: x.key, name: x.name, ids: x.ids, lead: x.lead, cents: g.amount_cents,
      what: ahead ? `First gift of ${money(g.amount_cents)} set for ${longDate(g.date)}. It hasn't come in yet.` : `First gift of ${money(g.amount_cents)} on ${longDate(g.date)}${thankedWord(g)}.`,
      facts: [["first gift", money(g.amount_cents)], ["first gift date", longDate(g.date)]],
      how: { who: whoFor(x, x.rung), channel: "Note", when: windowWords(ctx.asOf, ahead ? g.date : until),
        say: ahead ? `${hello(x)}, thank you for your first gift, set for ${monthYear(g.date)}. When it comes in, we'll write to show you one thing it does.`
                   : `${hello(x)}, your first gift in ${monthYear(g.date)} is already at work. Here's one thing it did. Thank you for being part of it.`,
        ask: null } };
  });
  return { kind: "impact_note", rung: "second", title: THANK.NOTE_TITLE,
    what: c => `${plural(c.items.length, "first-time donor")} gave under ${MAY_ASK.SECOND_ASK_DAYS} days ago and ${c.items.length === 1 ? "waits" : "wait"} for no thank-you.`,
    why: THANK.NOTE_WHY, cardFacts: [["days", String(MAY_ASK.SECOND_ASK_DAYS)]], items,
    does: [{ action: "draft", label: "Draft a note" }, { action: "task", label: "Create tasks" }, { action: "group", label: "Make a group" }] };
}
// The thank-you: everyone the gate holds for one (hold "thank"), whether or not another move would have asked them today.
function thankFirst(U, ctx) {
  const items = U.filter(x => reachable(x) && x.hold === "thank" && x.waiting.length).map(x => {
    const g = x.waiting[0], giver = x.unit.people.find(p => p.id === g.donor_id);
    const w = THANK.thankWords({ since: g.waiting_since || null, greet: hello({ name: giver.name, unit: { people: [giver] } }), whose: x.unit.people.length > 1 ? giver.name : null,
      gifts: x.waiting.map(v => ({ id: v.id, donorId: v.donor_id, cents: v.waiting_cents ?? v.amount_cents, given: v.given, date: v.date })) });
    return { key: `${x.key}:${g.id}`, unit: x.key, name: x.name, ids: x.ids, lead: giver.id, cents: w.cents, what: w.what, facts: w.facts,
      how: { who: whoFor(x, x.rung), channel: g.amount_cents >= 25000 ? "Call" : "Note", when: windowWords(ctx.asOf, addDays(ctx.asOf, 2)), say: w.say, ask: null } };
  });
  return { kind: "thank", rung: "retain", title: THANK.THANK_TITLE,
    what: c => `${plural(c.items.length, "giver")} ${c.items.length === 1 ? "has" : "have"} a gift that isn't thanked yet. Steward suggests no ask for them until it is.`,
    why: THANK.THANK_WHY, cardFacts: [], items, does: [{ action: "draft", label: "Draft the thank-yous" }, { action: "task", label: "Create tasks" }, { action: "group", label: "Make a group" }] };
}
// The kind each maker makes, read by the gate above (a move is held by its kind before it is made).
const MAKER_KIND = { review: "review", yearEnd: "year_end", sponsors: "sponsors", lapsing: "lapsing", secondGift: "second_gift", gaveBefore: "gave_before", upgraded: "upgraded",
  majorSlipping: "major_slipping", pledges: "pledges", planned: "planned", family: "family", impactNote: "impact_note", thankFirst: "thank" };

// The undated note, for a profile or a card about one giver.
function undatedNote(x, importName) {
  const g = x.undated[0];
  if (!g) return null;
  const from = g.event_name || (g.import_id && importName[g.import_id]) || "an import";
  return `Has an undated gift from ${from}; set its date.`;
}

// ── THE DECK (HOME-3) ──────────────────────────────────────────────────────
// Home shows one move at a time: one person or organisation per card, never a
// group of twenty. Each card's people become moves under four tabs, in rung
// order; a person appears once, under their highest-value move, and their
// other moves ride on that card as "also" lines. Planned counts people, not
// dollars, and never outranks a move with money in it.
const DECK_TABS = [["keep", "Keep"], ["grow", "Grow"], ["major", "Major"], ["planned", "Planned"]];
const TAB_OF = { thank: "keep", impact_note: "grow", year_end: "keep", pledges: "keep", sponsors: "keep", lapsing: "keep", second_gift: "grow", gave_before: "grow", upgraded: "grow", major_slipping: "major", planned: "planned" };
const MOVE_LABEL = { thank: "Thank first", impact_note: "Show what it did", year_end: "Year-end giver", pledges: "Pledge to collect", sponsors: "Sponsor to renew", lapsing: "Lapsing",
  second_gift: "Second gift", gave_before: "Gave before Steward", upgraded: "Moving up", major_slipping: "Slipping", planned: "Legacy signal" };
// The card's one button, and the task it makes (nothing on Home sends).
const MOVE_ACTION = {
  draft: { label: "Draft the note", taskKind: "write" }, calls: { label: "Add to calls", taskKind: "call" },
  visit: { label: "Book a visit", taskKind: "meeting" }, brief: { label: "Build a briefing", taskKind: "meeting" },
  coffee: { label: "Invite to coffee", taskKind: "meeting" }, collect: { label: "Collect", taskKind: "call" },
  find: { label: "Find how to reach them", taskKind: "other" },   // FIX-85: nothing on file to call or write to
};
// FIX-85: the channel gives way to what is on file (channel.js): on a card's item, and on a move made at the request.
function fitHow(it, ways) {
  if (!it || !it.how) return;
  const f = CHANNEL.fit(it.how.channel, ways);
  if (f.channel !== it.how.channel) it.how = { ...it.how, channel: f.channel, fitted: f.fitted };
}
function fitMove(m, ways) {
  const f = CHANNEL.fit(m.channel, ways);
  if (f.channel === m.channel) return m;
  m.channel = f.channel;
  if (f.fitted && m.action && /^(calls|draft|collect)$/.test(m.action.key) && (f.fitted === "no_way" || m.action.key !== "collect")) {
    const key = f.fitted === "no_way" ? "find" : f.fitted === "no_phone" ? "draft" : "calls";
    m.action = { ...m.action, key, label: m.kind === "thank" && key === "draft" ? "Draft the thank-you" : MOVE_ACTION[key].label, taskKind: MOVE_ACTION[key].taskKind, why: ACTION_WHY.actionWhy(m.kind, key, { how: { fitted: f.fitted } }) };
  }
  return m;
}
const ACTION_WHY = require("./actionWhy");   // FLOWS-6
const DECK_CAP = 150;
// FIX-59 · GROW LEADS WITH SECOND GIFTS. A contacts import put 112 people who
// never gave beside the 85 first-time donors who need a second gift, and the
// first-time donors were lost among them. Inside Grow: second gifts first,
// then the guests who came and didn't give, then the rest; by dollars inside
// each. The tab says the split ("85 second gifts · 112 more").
const GROW_RANK = { second_gift: 0, gave_before: 0, impact_note: 1, came_no_gift: 2 };
const growRank = m => (m.kind in GROW_RANK ? GROW_RANK[m.kind] : 3);
const byGrow = (a, b) => growRank(a) - growRank(b) || b.cents - a.cents || (a.n || 0) - (b.n || 0);
function growSplit(second, count) {
  const more = Math.max(0, count - second);
  return { secondGifts: second, more, words: `${plural(second, "second gift")} · ${more.toLocaleString("en-US")} more` };
}
function actionFor(kind, how) {
  if (how && how.channel === CHANNEL.FIND) return "find";
  if (kind === "pledges") return "collect";
  if (kind === "upgraded") return "visit";
  if (kind === "major_slipping") return "brief";
  if (kind === "planned") return "coffee";
  return how && how.channel === "Call" ? "calls" : "draft";
}
const personsIn = moves => moves.reduce((n, m) => n + (m.ids || [m.lead]).length, 0);   // FIX-89: people, where a tab's count is moves
function buildDeck(cards, cap = DECK_CAP) {
  const byUnit = new Map();
  let order = 0;
  for (const c of cards) {
    const tab = TAB_OF[c.kind];
    if (!tab) continue;
    for (const it of c.items) {
      const unit = it.unit || it.key;
      const how = it.how || {};
      const act = actionFor(c.kind, how);
      const m = {
        id: `${c.kind}:${it.key}`, kind: c.kind, itemKey: it.key, tab, ...(it.pledgeId ? { pledgeId: it.pledgeId, still: it.still } : {}), label: `${tab === "keep" ? "Keep" : tab === "grow" ? "Grow" : tab === "major" ? "Major" : "Planned"} · ${MOVE_LABEL[c.kind]}`,
        name: it.name, lead: it.lead, ids: it.ids, cents: it.cents, value: c.kind === "planned" ? -1 : it.cents, n: order++,
        what: it.what || "", why: c.words.why, say: how.say || null, who: how.who || null, channel: how.channel || null,
        when: how.when ? how.when.words : null, whenFrom: how.when ? how.when.from : null,
        // HOME-7: the ask in cents (a range's top), so the week's five can rank a major move by its ask
        ask: how.ask ? { words: how.ask.words, rule: how.ask.rule, cents: how.ask.cents != null ? how.ask.cents : (Array.isArray(how.ask.range) ? how.ask.range[1] : null) } : null,
        // FLOWS-6 (W-1110-Donors-03X): the button's one-line why (server/insights/actionWhy.js)
        action: { key: act, label: c.kind === "thank" && act === "draft" ? "Draft the thank-you" : MOVE_ACTION[act].label, taskKind: MOVE_ACTION[act].taskKind, why: ACTION_WHY.actionWhy(c.kind, act, it) },
        group: { kind: c.kind, title: c.title, count: c.items.length, cents: c.cents },
        // the card's facts, and its ask and when (the card's own number check counts them too)
        facts: [...it.facts, ...(c.cardFacts || []), ...(how.ask ? [["ask", how.ask.words]] : []), ...(how.when ? [["when", how.when.words]] : [])],
      };
      (byUnit.get(unit) || byUnit.set(unit, []).get(unit)).push(m);
    }
  }
  const tabs = new Map(DECK_TABS.map(([key, label]) => [key, { key, label, moves: [] }]));
  for (const ms of byUnit.values()) {
    ms.sort((a, b) => b.value - a.value || a.n - b.n);
    const [m, ...rest] = ms;
    // MONEY-3: a unit's other moves ride under its lead, each with its own
    // pledge and still to come, and their facts say they are the other move's.
    // (A couple's two pledges read as one $20,400 "still to come" for the
    // $20,000 pledge: fundraising2-screens, run 42110734392.)
    m.also = rest.map(r => ({ kind: r.kind, label: MOVE_LABEL[r.kind], line: r.what, ...(r.pledgeId ? { pledgeId: r.pledgeId, still: r.still } : {}) }));
    for (const r of rest) m.facts.push(...r.facts.map(([k, v]) => [`also, ${MOVE_LABEL[r.kind].toLowerCase()}: ${k}`, v]));
    tabs.get(m.tab).moves.push(m);
  }
  // SWEEP-1: how many of each group lead with this move; the rest are under a
  // bigger one, and the card says so ("one of 86" under "74 second gifts").
  const leads = {};
  for (const t of tabs.values()) for (const m of t.moves) leads[m.kind] = (leads[m.kind] || 0) + 1;
  for (const t of tabs.values()) for (const m of t.moves) m.group.elsewhere = Math.max(0, m.group.count - (leads[m.kind] || 0));
  const out = [];
  for (const t of tabs.values()) {
    t.moves.sort(t.key === "grow" ? byGrow : (a, b) => b.cents - a.cents || a.n - b.n);
    const count = t.moves.length;
    const cents = t.moves.reduce((n, m) => n + (m.cents || 0), 0);
    out.push({ key: t.key, label: t.label, count, persons: personsIn(t.moves), cents: t.key === "planned" ? null : cents, people: t.key === "planned" ? count : null,
      atStake: t.key === "planned" ? plural(count, "person", "people") : money(cents),
      ...(t.key === "grow" ? { split: growSplit(t.moves.filter(m => m.kind === "second_gift").length, count) } : {}),
      moves: t.moves.slice(0, cap).map(({ value, n, ...m }) => m) });
  }
  const keep = out.find(t => t.key === "keep");
  const open = keep && keep.count ? "keep" : ((out.find(t => t.count) || out[0]).key);
  const review = cards.find(c => c.kind === "review");
  const family = cards.find(c => c.kind === "family");
  return { tabs: out, open,
    review: review ? { count: review.items.length, cents: review.cents } : null,
    family: family ? { count: family.items.length } : null,
    sentence: "Each move is one person or organisation, under their highest-value move. Dollars at stake are what each move is about: last December's gift, a pledge's balance, last year's sponsorship, a donor's last 12 months. Planned counts people." };
}

// HOME-4: Drift's people join the deck. Home no longer draws Drift's list, so
// every person it would have flagged (GET /drift, not handled: past their own
// pattern, and the early signs) is a move: under Keep as "Drifting" (or "Early
// sign", never presented as sure) when the deck has no move for them, or
// an "also" line on the move they already lead. `gone` is the drift item keys
// done, set aside or snoozed past today (insight_outcomes, kind 'drift').
const DRIFT_WHY = "A donor past their own giving rhythm is easiest to keep before the next gift is missed. Thank them first, then ask for what they usually give.";
function withDrift(deck, rows, { asOf, gone = new Set(), cap = DECK_CAP } = {}) {
  if (!deck || !Array.isArray(rows) || !rows.length) return deck;
  const tabs = deck.tabs.map(t => ({ ...t, moves: t.moves.map(m => ({ ...m })) }));
  const byId = new Map();
  for (const t of tabs) for (const m of t.moves) for (const id of m.ids || []) byId.set(id, m);
  const keep = tabs.find(t => t.key === "keep");
  const fresh = rows.filter(r => r && r.donorId && !gone.has(r.donorId));
  const added = [];
  for (const r of fresh) {
    const cents = Math.round((Number(r.usualGift) || 0) * 100);
    const facts = [["usual gift", money(cents)], ["pattern", r.reason || ""], ...(r.lastGiftDate ? [["last gift date", longDate(String(r.lastGiftDate).slice(0, 10))]] : [])];
    const led = byId.get(r.donorId);
    if (led) {
      led.also = [...(led.also || []), { kind: "drift", label: r.confidence === "medium" ? "An early sign" : "Drifting", line: r.reason || "Past their own giving rhythm." }];
      led.facts = [...(led.facts || []), ...facts];
      continue;
    }
    const call = cents >= 100000;
    const when = windowWords(asOf, addDays(asOf, 14));
    // FIX-85: the one rule's ask for that person (requestMoves.js withAsks), never an amount of Drift's own
    const ask = r.ask ? { cents: r.ask.cents, words: r.ask.words, rule: r.ask.rule } : null;
    const act = call ? "calls" : "draft";
    added.push({
      id: `drift:${r.donorId}`, kind: "drift", itemKey: r.donorId, tab: "keep", label: r.confidence === "medium" ? "Keep · Early sign" : "Keep · Drifting",
      name: r.donorName, lead: r.donorId, ids: [r.donorId], cents,
      what: r.reason || "Past their own giving rhythm.", why: DRIFT_WHY, say: null, who: r.assignedToName || null, channel: call ? "Call" : "Note",
      when: when.words, whenFrom: when.from, ask,
      action: { key: act, label: MOVE_ACTION[act].label, taskKind: MOVE_ACTION[act].taskKind,
        why: ACTION_WHY.actionWhy("drift", act, { facts: cents > 0 ? [["usual gift", money(cents)]] : [], what: r.reason || "Past their own giving rhythm." }) },
      group: { kind: "drift", title: "Drifting donors", count: 0, cents: null },
      facts: [...facts, ...(ask ? [["ask", ask.words]] : []), ["when", when.words]],
    });
  }
  for (const m of added) m.group.count = added.length;
  if (added.length) {
    keep.moves = [...keep.moves, ...added].sort((a, b) => b.cents - a.cents).slice(0, cap);
    keep.count += added.length;
    keep.persons = (keep.persons || 0) + personsIn(added);
    keep.cents = (keep.cents || 0) + added.reduce((n, m) => n + m.cents, 0);
    keep.atStake = money(keep.cents);
  }
  return { ...deck, tabs, open: keep.count ? "keep" : deck.open };
}

// IMPORT-5 · CAME, DIDN'T GIVE. Everyone marked as attending a recent event
// with no gift or pledge tied to it (shared/numbers/events.js, the one answer) is a
// Grow move: a thank-you for coming, with no ask on the first touch. One
// person, one move: someone who already leads a move gets an "also" line.
// `gone` is the item keys done, set aside or snoozed past today.
const CAME_WHY = "A guest who came and didn't give already said yes to your cause once by showing up. Thank them for coming first; the ask can wait.";
const CAME_DAYS = 120;
function withEventGuests(deck, events, { asOf, gone = new Set(), cap = DECK_CAP } = {}) {
  if (!deck || !Array.isArray(events) || !events.length) return deck;
  const from = addDays(asOf, -CAME_DAYS);
  const recent = events.filter(e => e.cameNoGift.length && (!e.date || (e.date >= from && e.date <= asOf)));
  if (!recent.length) return deck;
  const tabs = deck.tabs.map(t => ({ ...t, moves: t.moves.map(m => ({ ...m })) }));
  const byId = new Map();
  for (const t of tabs) for (const m of t.moves) for (const id of m.ids || []) byId.set(id, m);
  const grow = tabs.find(t => t.key === "grow");
  const added = [], seen = new Set();
  // EVENTS-3: one move per PARTY (a household who came together is one note),
  // its people on the move; the count is parties, as the event page's is.
  for (const ev of recent) {
    const total = ev.cameNoGift.length;
    for (const p of ev.cameNoGift) {
      const people = (p.people || [p]).filter(x => !x.noRecord);
      const key = `${ev.id}:${p.id}`;
      // FIX-59: a walk-in with no person record has no profile to open. A
      // move set aside for one of the party (before EVENTS-3) stays set aside.
      if (!people.length || gone.has(key) || people.some(x => gone.has(`${ev.id}:${x.id}`)) || seen.has(p.id)) continue;
      seen.add(p.id);
      const what = `Came to the ${ev.name}${ev.date ? ` on ${longDate(ev.date)}` : ""} and didn't give. Thank them for coming.`;
      const facts = [["event", ev.name], ...(ev.date ? [["event date", longDate(ev.date)]] : []), ["came, didn't give", String(total)]];
      const led = people.map(x => byId.get(x.id)).find(Boolean);
      if (led) {
        led.also = [...(led.also || []), { kind: "came_no_gift", label: "Came, didn't give", line: what }];
        led.facts = [...(led.facts || []), ...facts];
        continue;
      }
      const when = windowWords(asOf, addDays(asOf, 14));
      added.push({
        id: `came_no_gift:${key}`, kind: "came_no_gift", itemKey: key, tab: "grow", label: "Grow · Came, didn't give",
        name: p.name, lead: people[0].id, ids: people.map(x => x.id), cents: 0, eventId: ev.id,
        what, why: CAME_WHY, who: null, channel: "Note", when: when.words, whenFrom: when.from,
        say: `${hello({ name: p.name })}, thank you for coming to the ${ev.name}. It meant a great deal to have you in the room.`,
        ask: null,
        action: { key: "draft", label: "Draft a thank-you for coming", taskKind: "write", why: `Drafting a thank-you because they came to the ${ev.name} and haven't given: a thank-you comes before any ask.` },
        group: { kind: "came_no_gift", title: `Came to the ${ev.name}, didn't give`, count: total, people: ev.counts ? ev.counts.cameNoGift.people : null,
                 cents: null, eventId: ev.id, seeAll: `See all ${total}` },
        facts: [...facts, ["when", when.words]],
      });
    }
  }
  if (!added.length) return { ...deck, tabs };
  grow.moves = [...grow.moves, ...added].sort(byGrow).slice(0, cap);
  grow.count += added.length;
    grow.persons = (grow.persons || 0) + personsIn(added);
  grow.split = growSplit(grow.split ? grow.split.secondGifts : grow.moves.filter(m => m.kind === "second_gift").length, grow.count);
  return { ...deck, tabs, open: deck.open };
}

// ONE-MOVE-1 · THE LEAD MOVE, ONE RULE. Home's deck leads each unit with its
// largest move (a planned signal ranks last: it never asks), then the earlier
// card (buildDeck); the profile took the first card by rank, so Home said
// "Ask $50,000" while the profile said "No money ask" for the same person.
const leadValue = (kind, it) => (kind === "planned" ? -1 : Number(it.cents) || 0);
// One unit's next move: the same lead Home's deck shows for them.
function nextMoveFor(result, donorId) {
  const found = [];
  result.cards.forEach((c, n) => {
    if (c.homeOnly || c.kind === "review") return;
    const it = c.items.find(i => i.ids.includes(donorId));
    if (it) found.push({ c, it, n, onDeck: onDeck(c.kind) });
  });
  return pickMove(found);
}
// Whether a kind of card is a move on Home's deck. One that isn't (records to link) is a person's step only when nothing on it is.
const onDeck = kind => !!TAB_OF[kind];
// The one move among a person's card items (nextMoveFor's rule).
function pickMove(found) {
  if (!found.length) return null;
  const pool = found.some(f => f.onDeck) ? found.filter(f => f.onDeck) : found;
  pool.sort((a, b) => leadValue(b.c.kind, b.it) - leadValue(a.c.kind, a.it) || a.n - b.n);
  const { c, it } = pool[0];
  return { kind: c.kind, title: c.title, rung: c.rung, rungLabel: c.rungLabel, why: c.words.why, item: it, words: { how: it.how ? howWords(it.how, it) : "" } };
}

// LOAD-2: nextMoveFor for everyone at once, in one read of the cards (donorId -> the move), for the build to store.
function movesByPerson(result) {
  const found = new Map();
  result.cards.forEach((c, n) => {
    if (c.homeOnly || c.kind === "review") return;
    for (const it of c.items) for (const id of it.ids) {
      const l = found.get(id) || found.set(id, []).get(id);
      if (!l.length || l[l.length - 1].n !== n) l.push({ c, it, n, onDeck: onDeck(c.kind) });   // the first item of a card that names them
    }
  });
  return new Map([...found].map(([id, l]) => [id, pickMove(l)]));
}

module.exports = { movesByPerson, sameNamesApart,
  RUNG_LABEL, RUNG_SENTENCE, STATUS_LABEL, RANK_ORDER, OUTCOME_DAYS, GIFT_TYPES, GIFT_TYPE_LABEL,
  computeInsights, ready, buildDeck, oneAsk, fitMove, CAME_DAYS, withDrift, withEventGuests, DECK_TABS, nextMoveFor, onDeck, undatedNote, giftTypeOf, notAGift, readGift, rhythmOf, naturalCents, numbersIn, numbersOk, money, longDate,
};
