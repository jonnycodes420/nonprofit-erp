// server/connections/custom/fields.js · FIX-111. WHICH FIELD IS WHICH: STEWARD'S FIRST GUESS, WHAT A PERSON CHOSE, AND ONE GIFT READ BY IT.
//
// A mapping is what a person saved (source_mappings.mapping). Paths are lists (message.js):
//   { list, amount, units: { [path as JSON]: "dollars"|"cents" }, date, dateOrder: "mdy"|"dmy"|null, paymentId, noPaymentId, donorName: [path, ...], email,
//     fee, net, fund, funds: { value: fundId|"none" }, repeats, status, statuses: { value: "paid"|"not_yet"|"given_back"|"never" },
//     words: { [path as JSON]: { value: answer } }, refund, campaign, notes: [path], instead: { field: [path, ...] } }
//   list      each entry of this list is a gift ([] is a message that is itself a list). null: the message is one gift.
//   units     dollars or cents, for one amount field. Never for another: a field that moved is asked about again.
//   words     what "donation.updated" in a field nobody matched means, once she said so, or once it was in the message she set up on.
//   instead   where a field moved to, once she said so ("Use total.value"). The first place is still read first.
//
// NEVER A GUESS. An amount with no decimal point is asked about (75 could be 75 cents), a day that reads two ways is asked
// about, and a status, a fund or a currency nobody has answered for waits. `readGift` says which; nothing here writes.
// Pure: the organization's day, time zone and funds are handed in.
"use strict";
const { readAmount } = require("../../../shared/numbers/amount");
const { toCivilDate } = require("../../../sources/field");
const { addDays } = require("../../../shared/numbers/orgTime.js");
const { orgToday } = require("../../../shared/numbers/orgTime.js");
const { HIDDEN, ERASED, words, pathText, at, leavesOf } = require("./message");

const FIELDS = ["amount", "date", "paymentId", "email", "fee", "net", "fund", "repeats", "status", "refund", "campaign"];
const STATUS_ANSWERS = ["paid", "not_yet", "given_back", "never"];
const BLANK = { list: null, amount: null, units: {}, date: null, dateOrder: null, paymentId: null, noPaymentId: false, donorName: [], email: null, fee: null, net: null,
  fund: null, funds: {}, repeats: null, status: null, statuses: {}, words: {}, refund: null, campaign: null, notes: [], instead: {} };

let shape = null;
const words2 = async () => (shape = shape || (await require("../../core/importWords").importWords()));

// ── WHAT A VALUE LOOKS LIKE ────────────────────────────────────────────────
const has = v => v !== undefined && v !== null && typeof v !== "object" && String(v).trim() !== "" && v !== HIDDEN && v !== ERASED;
const COINS = new Set(Intl.supportedValuesOf("currency"));
const own = (o, k) => (o && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);   // "constructor" is a word like any other
const pathKey = p => JSON.stringify(p);
const FOREIGN = /[€£¥₹₩₽₺]|\b(?!USD\b)[A-Z]{3}\b|\b(?!US\$)[A-Z]{1,2}\$/;
// "75.00 cad" too, and not "60 per month".
const isForeign = s => FOREIGN.test(s) || /\b(?!us\$)[a-z]{1,2}\$/i.test(s) || (s.match(/\b[a-z]{3}\b/gi) || []).some(w => w.toLowerCase() !== "usd" && COINS.has(w.toUpperCase()));
const decimals = s => /[.,]\d{1,2}\D*$/.test(String(s).trim());
// { cents } | { ask: "unit" } | { reason }
function moneyOf(value, unit) {
  const s = String(value).trim();
  if (isForeign(s) && /\d/.test(s)) return { reason: "currency" };
  const r = readAmount(s);
  if (r.cents == null || !Number.isSafeInteger(r.cents)) return { reason: "bad_amount" };
  if (r.cents === 0) return { cents: 0 };
  if (unit === "cents") return decimals(s) || r.cents % 100 ? { reason: "bad_amount" } : { cents: r.cents / 100 };
  if (unit === "dollars" || decimals(s) || /\$/.test(s)) return { cents: r.cents };
  return { ask: "unit", cents: r.cents };
}
// What an amount field says about itself: a decimal point or a $ is dollars, a name with "cents" in it is cents. null: ask her.
const saysUnit = (path, value) => (/\bcents\b/.test(nameOf(path)) ? "cents" : decimals(value) || /\$/.test(value) ? "dollars" : null);

const SLASH = /^(\d{1,2})[/\-](\d{1,2})[/\-](\d{2}|\d{4})(?=$|[T ,])/;
const real = day => { const t = Date.parse(`${day}T00:00:00Z`); return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === day; };   // there is no February 30
// A zone somebody wrote: minutes from UTC, or a place whose clocks change. undefined: a word nobody can read.
const MINUTES = { z: 0, utc: 0, gmt: 0, est: -300, edt: -240, cst: -360, cdt: -300, mst: -420, mdt: -360, pst: -480, pdt: -420, akst: -540, akdt: -480, hst: -600 };
const PLACES = { et: "America/New_York", ct: "America/Chicago", mt: "America/Denver", pt: "America/Los_Angeles", eastern: "America/New_York", central: "America/Chicago", mountain: "America/Denver", pacific: "America/Los_Angeles" };
function zoneMinutes(zone, wall) {
  const z = zone.toLowerCase().replace(/ (standard |daylight )?time$/, ""), m = /^(?:utc|gmt)?\s*([+-])(\d{1,2}):?(\d{2})?$/.exec(z);
  if (m) return (m[1] === "-" ? -1 : 1) * (+m[2] * 60 + +(m[3] || 0));
  if (own(MINUTES, z) !== undefined) return MINUTES[z];
  const place = own(PLACES, z);
  if (!place) return undefined;
  const off = at => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: place, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(new Date(at)).map(x => [x.type, +x.value])); return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - at) / 60000); };
  return off(wall - off(wall) * 60000);
}
// "1/1/2027 4:30:00 AM UTC", "Fri, 01 Jan 2027 04:30:00 GMT", "20:12:59 Jan 13, 2027 PST": { date, time (ms of the day), zone }.
function partsOf(s) {
  const t = s.replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+/i, "").replace(/^(\d{1,2}:\d{2}(?::\d{2})?)\s+(.*\d{4})(?=$|\s)/, "$2 $1");
  const m = /^(.*?)(?:,|\s+at|T(?=\d))?\s*(?<=[\sT,])(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*([ap]\.?m\.?)?\s*(.*)$/i.exec(t);
  if (!m) return { date: t, time: null, zone: "" };
  const inside = /^\(([^)]*)\)$/.exec(m[6].trim()), zone = inside ? inside[1].trim() : m[6].replace(/\([^)]*\)\s*$/, "").trim();
  const hour = m[5] ? (+m[2] % 12) + (/^p/i.test(m[5]) ? 12 : 0) : +m[2];
  return { date: m[1].trim(), time: hour > 24 || +m[3] > 59 ? NaN : (hour * 60 + +m[3]) * 60000, zone };
}
// { day } | { ask: "order", a, b } | { reason }
function dayOf(value, order, { timezone, today }) {
  let s = String(value).trim();
  const bad = { reason: "bad_date" }, iso = /^\d{4}-\d{2}-\d{2}/.exec(s);
  if (/^\d{12,13}$/.test(s)) s = String(Math.floor(Number(s) / 1000));                  // milliseconds
  if (iso && !real(iso[0])) return bad;
  const p = partsOf(s), named = !!p.zone && !/^(z|utc|gmt|[+-]\d{2}:?(\d{2})?)$/i.test(p.zone);
  let day = /^\d{9,11}$/.test(s) || (iso && !named) ? toCivilDate(s, timezone, { midnightIsDay: true }) : null;
  if (!day) {
    const m = SLASH.exec(p.date);
    // The day it says, and with a zone beside its time the organization's own day at that moment.
    const read = dayFirst => {
      const said = shape.normalizeDate(p.date, { dayFirst, currentYear: Number(today.slice(0, 4)) }).value;
      if (!said || !real(said) || !p.zone) return Number.isNaN(p.time) ? null : said;
      const wall = Date.parse(`${said}T00:00:00Z`) + p.time, off = zoneMinutes(p.zone, wall);
      if (off === undefined || Number.isNaN(wall)) return null;
      return !off && !p.time ? said : orgToday({ timezone }, new Date(wall - off * 60000));   // ORG_TZ_SEAM_OK
    };
    if (m) {
      const [a, b] = [+m[1], +m[2]];
      if (a <= 12 && b <= 12 && a !== b) { if (!order) { const x = read(false), y = read(true); return x && y ? { ask: "order", a: x, b: y } : bad; } day = read(order === "dmy"); }
      else day = read(a > 12);
    } else day = read(false);
  }
  if (!day || day < "1900-01-01" || day > addDays(today, 1) || !real(day)) return bad;
  return { day };
}
const isDay = v => { const d = dayOf(v, "mdy", { timezone: "UTC", today: "2099-12-31" }); return !!d.day && !/^\d{1,8}$/.test(String(v).trim()); };
const isMoney = v => { const m = moneyOf(v, null); return m.cents !== undefined && m.cents > 0; };
const isEmail = v => !!shape.emailIdentity(v);

// ── THE FIRST GUESS ────────────────────────────────────────────────────────
// The file import's own header words first (shared/importShape), then what a message calls the same thing.
const NOT_A_GIFT_AMOUNT = /\b(net|fee|fees|tax|refund|refunded|goal|raised|tip|match|minimum|balance|payout|covered|shipping|discount|quantity|count|id|number|ytd|lifetime|eligible|deductible)\b/;
const NAMES = {
  amount: [/^(donation |gift |payment |transaction |charge |order |contribution )?(amount|amt)( (cents|in cents|usd|paid|donated|value|total|gross|charged))?$/, /^((payment |donation |gift |mc )?gross|total|gross amount|total amount|amount total|total value|donation total|grand total|total price|donated amount|value)$/],
  date: [/^(donation|gift|payment|transaction|paid|charge|charged|completed|processed|received|donated|contribution|order)( (date|at|on|time))+$/, /^(date|timestamp|datetime|date time|date created|created date|created at|created on|created|occurred at|occurred on|time)$/],
  paymentId: [/^(charge|payment|transaction|txn|donation|gift|order|contribution|receipt)( (id|uuid|number|ref|reference|token))$/, /^(reference|reference number|confirmation( (number|code))?|uuid|id)$/],
  email: [/^((donor|contact|supporter|customer|billing|payer|purchaser|buyer|from|user) )?e ?mail( address)?$/],
  first: [/^((donor|contact|supporter|customer|billing|payer|buyer) )?(first|given)( name)?$/, /^(firstname|fname)$/],
  last: [/^((donor|contact|supporter|customer|billing|payer|buyer) )?(last|family|sur)( ?name)?$/, /^(lastname|lname|surname)$/],
  name: [/^(donor|supporter|contact|customer|billing|payer|buyer|full|display|from|donated by)( full)?( name)?$/, /^(fullname|name)$/],
  fee: [/^((processing|platform|transaction|payment|processor|stripe|service|total) )?fees?( amount| total| cents| paid)?$/],
  net: [/^(net|net amount|amount net|net total|payout amount|amount after fees|net donation)$/],
  fund: [/^(fund|designation|program|allocation|restriction|purpose)( (name|title))?$/],
  repeats: [/^(subscription|recurring( (donation|plan|gift|payment))?|plan|schedule)( (id|uuid|ref))$/, /^(frequency|interval|recurring|is recurring|recurrence|donation type|recurring interval|recurring frequency)$/],
  status: [/^((payment|donation|transaction|charge|gift|order) )?(status|state)$/, /^(event|event type|type|action|topic)$/],
  refund: [/^(refund|refunded)( (amount|total|value))+$/, /^amount refunded$/],
  campaign: [/^(campaign|appeal|fundraiser|form)( (name|title))?$/],
};
const nameOf = p => words(p[p.length - 1]).join(" ");
const longName = p => p.filter(x => typeof x === "string" && x !== "^").flatMap(words).join(" ");

function detect(leaves) {
  const spare = leaves.filter(l => has(l.value)), used = new Set(), out = {};
  const label = l => { const long = longName(l.path); return { l, short: nameOf(l.path), long, two: long.split(" ").slice(-2).join(" ") }; };
  const all = spare.map(label);
  // By the file import: "Gift Amount", "Donor Email", "Transaction ID", "Designation".
  const byLabel = new Map();
  for (const a of all) for (const t of [a.short, a.long]) if (t && !byLabel.has(t)) byLabel.set(t, a.l);
  const file = shape.autoDetectTxMapping([...byLabel.keys()], [Object.fromEntries([...byLabel].map(([k, l]) => [k, l.value]))]);
  const fromFile = { amount: "amount", date: "date", paymentId: "externalId", email: "donorEmail", first: "firstName", last: "lastName", name: "donorName", fund: "fund", campaign: "campaign" };
  const FIT = { amount: l => isMoney(l.value) && !NOT_A_GIFT_AMOUNT.test(longName(l.path)), date: l => isDay(l.value), email: l => isEmail(l.value), fee: l => moneyOf(l.value, null).cents !== undefined, net: l => isMoney(l.value),
    refund: l => moneyOf(l.value, null).cents !== undefined, name: l => /\p{L}/u.test(l.value) && !isEmail(l.value) && !/^(false|true)$/i.test(l.value), first: l => /\p{L}/u.test(l.value), last: l => /\p{L}/u.test(l.value) };
  const pick = f => {
    const fits = a => !used.has(a.l) && (!FIT[f] || FIT[f](a.l));
    const ranked = [];
    NAMES[f].forEach((re, i) => all.forEach((a, n) => { if (fits(a)) { const how = re.test(a.short) ? 0 : re.test(a.two) || re.test(a.long) ? 1 : 9; if (how < 9) ranked.push({ a, rank: i * 100 + how * 20 + a.l.path.length + n / 1000 + (a.l.path.some(p => typeof p === "number") ? 300 : 0) }); } }));
    const best = ranked.sort((x, y) => x.rank - y.rank)[0], viaFile = fromFile[f] && byLabel.get(file[fromFile[f]]);
    // A bare "id" is the message's before it is the payment's: only a nearer name wins over it.
    const l = (best && best.rank < 100 && best.a.l) || (viaFile && fits({ l: viaFile }) && viaFile) || (best && best.a.l) || null;
    if (l) used.add(l);
    return l && l.path;
  };
  for (const f of ["amount", "email", "date", "paymentId", "net", "refund", "fee", "first", "last", "name", "fund", "repeats", "status", "campaign"]) out[f] = pick(f);
  return out;
}

// The one list in a message whose entries are gifts, when the message holds no amount of its own.
function listIn(body) {
  if (Array.isArray(body)) return [];
  const own = leavesOf(body).filter(l => !l.path.some(p => typeof p === "number") && has(l.value) && isMoney(l.value) && NAMES.amount.some(re => re.test(nameOf(l.path))) && !NOT_A_GIFT_AMOUNT.test(longName(l.path)));
  const found = [];
  const go = (v, path) => {
    if (!v || typeof v !== "object" || path.length > 6) return;
    if (Array.isArray(v)) { if (v.length && v.every(x => x && typeof x === "object" && !Array.isArray(x)) && detect(leavesOf(v[0])).amount) found.push(path); return; }
    for (const k of Object.keys(v)) go(v[k], [...path, k]);
  };
  go(body, []);
  if (!found.length) return null;
  const inside = detect(leavesOf(at(body, found[0])[0]));
  return found.length === 1 && (!own.length ? true : !!(inside.date && (inside.email || inside.name || inside.first))) && (inside.date || inside.email || inside.paymentId || inside.name) ? found[0] : null;
}

// The gifts in a message: [{ entry, root }]. null when the list she chose isn't there.
function entriesOf(body, list) {
  if (Array.isArray(body) && !(list && list.length)) return body.map(entry => ({ entry, root: body }));
  if (!list || !list.length) return [{ entry: body, root: body }];
  const v = at(body, list);
  return Array.isArray(v) ? v.map(entry => ({ entry, root: body })) : null;
}
// What can be chosen: a gift's own fields, then what the message says around the list.
function choicesOf(body, list) {
  const e = entriesOf(body, list);
  if (!e || !e.length) return [];
  const own = leavesOf(e[0].entry);
  if (e[0].entry === body || Array.isArray(body)) return own;
  const inList = p => list.every((k, i) => p[i] === k);
  return [...own, ...leavesOf(body).filter(l => !inList(l.path)).map(l => ({ path: ["^", ...l.path], value: l.value }))];
}
const pull = (e, path) => (path[0] === "^" ? at(e.root, path.slice(1)) : at(e.entry, path));

async function suggest(bodies, { funds = [] } = {}) {
  await words2();
  const body = bodies[bodies.length - 1], list = listIn(body), choices = choicesOf(body, list), d = detect(choices);
  const m = { ...BLANK, units: {}, funds: {}, statuses: {}, instead: {}, list, amount: d.amount, date: d.date, paymentId: d.paymentId, email: d.email, fee: d.fee, net: d.fee ? null : d.net, fund: d.fund, repeats: d.repeats, status: d.status, refund: d.refund, campaign: d.campaign,
    donorName: d.first || d.last ? [d.first, d.last].filter(Boolean) : d.name ? [d.name] : [] };
  // A bare "type" or "event" is a status only when what it says is one.
  if (m.status && !/\b(status|state)$/.test(nameOf(m.status)) && !statusGuess(pull({ entry: (entriesOf(body, list) || [{}])[0].entry, root: body }, m.status))) m.status = null;
  return complete(m, bodies, funds);
}

// Every word of it has to be one of these. "refund_failed", "non-refundable" and "payment not completed" hold a word that isn't, so they are hers to say.
const PAID = /^(paid|succeeded|success|successful|completed|complete|processed|settled|captured|received|approved|confirmed|active|charged|donated)$/;
const ABOUT = /^(donation|payment|charge|gift|transaction|order|contribution|invoice|intent|checkout|session|recurring|subscription|partial|partially|full|fully|is|was|has|been)$/;
const BACK = /^(refund|refunds|refunded|chargeback|reversed)$/;
function statusGuess(v) {
  if (!has(v)) return null;
  const w = words(v), last = w[w.length - 1] || "";
  if (w.some(x => BACK.test(x))) return w.every(x => BACK.test(x) || ABOUT.test(x) || /^(created|issued|succeeded|completed|complete|processed)$/.test(x)) ? "given_back" : null;
  return PAID.test(last) && w.every(x => PAID.test(x) || ABOUT.test(x)) ? "paid" : null;
}
// The questions a sample answers by itself: a decimal point says dollars, a field called amount_cents says cents, 26/12 says the day comes first, a status it
// knows, a fund of the very same name. What it can't tell stays open for her.
function complete(m, bodies, funds) {
  const out = { ...m, units: { ...m.units }, funds: { ...m.funds }, statuses: { ...m.statuses } };
  const name = s => String(s).trim().toLowerCase();
  for (const body of bodies) for (const e of entriesOf(body, m.list) || []) {
    const money = m.amount && pull(e, m.amount);
    if (has(money) && !own(out.units, pathKey(m.amount))) { const u = saysUnit(m.amount, money); if (u && moneyOf(money, u).cents) out.units[pathKey(m.amount)] = u; }
    const day = m.date && pull(e, m.date), s = has(day) && SLASH.exec(String(day).trim());
    if (!out.dateOrder && s) { if (+s[1] > 12 && +s[2] <= 12) out.dateOrder = "dmy"; else if (+s[2] > 12 && +s[1] <= 12) out.dateOrder = "mdy"; }
    const st = m.status && pull(e, m.status), guess = statusGuess(st);
    if (guess && !own(out.statuses, name(st))) out.statuses[name(st)] = guess;
    const f = m.fund && pull(e, m.fund);
    if (has(f) && !own(out.funds, name(f))) { const hit = funds.filter(x => name(x.name) === name(f)); if (hit.length === 1) out.funds[name(f)] = hit[0].id; }
  }
  return out;
}

// What a request may save, and nothing else.
function cleanMapping(raw, funds) {
  const path = p => (Array.isArray(p) && p.length && p.length <= 14 && p.every(x => (typeof x === "string" && x.length <= 200) || (Number.isInteger(x) && x >= 0 && x < 1000)) ? p : null);
  const paths = (v, n) => (Array.isArray(v) ? v.map(path).filter(Boolean).slice(0, n) : []);
  const r = raw && typeof raw === "object" ? raw : {}, m = { ...BLANK, units: {}, funds: {}, statuses: {}, words: {}, instead: {} };
  m.list = Array.isArray(r.list) && !r.list.length ? [] : path(r.list);
  for (const f of FIELDS) m[f] = path(r[f]);
  m.dateOrder = ["mdy", "dmy"].includes(r.dateOrder) ? r.dateOrder : null;
  m.noPaymentId = r.noPaymentId === true && !m.paymentId;
  m.donorName = paths(r.donorName, 3); m.notes = paths(r.notes, 12);
  if (m.fee) m.net = null;
  const live = new Set(funds.map(f => f.id));
  for (const [k, v] of Object.entries(r.funds || {}).slice(0, 500)) if (v === "none" || live.has(v)) m.funds[String(k).trim().toLowerCase().slice(0, 300)] = v;
  for (const [k, v] of Object.entries(r.statuses || {}).slice(0, 200)) if (STATUS_ANSWERS.includes(v)) m.statuses[String(k).trim().toLowerCase().slice(0, 300)] = v;
  for (const [k, said] of Object.entries(r.words || {}).slice(0, 60)) if (k.length <= 1000 && said && typeof said === "object")
    m.words[k] = Object.fromEntries(Object.entries(said).slice(0, 100).filter(([, v]) => STATUS_ANSWERS.includes(v)).map(([w, v]) => [w.slice(0, 120), v]));
  for (const [k, v] of Object.entries(r.instead || {})) if (FIELDS.includes(k)) m.instead[k] = paths(v, 10);
  for (const [k, v] of Object.entries(r.units || {}).slice(0, 30)) if (["dollars", "cents"].includes(v) && [m.amount, ...(m.instead.amount || [])].some(p => p && pathKey(p) === k)) m.units[k] = v;
  return m;
}

// ── ONE GIFT, READ BY A MAPPING ────────────────────────────────────────────
const yes = v => /^(true|1|yes|y|test)$/i.test(String(v).trim()), no = v => /^(false|0|no|n)$/i.test(String(v).trim());
// What a message says around its list of gifts. Read once for a message, however many gifts it holds.
const AROUND = new WeakMap();
function around(e) {
  if (e.root === e.entry || Array.isArray(e.root)) return [];
  if (!AROUND.has(e.root)) AROUND.set(e.root, leavesOf(e.root).filter(l => !l.path.some(p => typeof p === "number")));
  return AROUND.get(e.root);
}
// `test: true`, `isTestDonation: "true"`, `livemode: false`, `payment_mode: "test"`, `event: "test"`, however deep. A question a donor answered isn't one.
const TEST_NAME = /^(is )?(test|sandbox)( ?(mode|donation|gift|payment|transaction|order|charge|event|webhook|message|data))?$/, LIVE_NAME = /^(is )?live( ?mode)?$/;
const isTest = e => [...leavesOf(e.entry), ...around(e)].some(l => {
  if (l.path.some(p => typeof p === "number") || /\b(custom|questions?|answers?|notes?|comments?)\b/.test(longName(l.path))) return false;
  const n = nameOf(l.path), v = String(l.value).trim();
  return (TEST_NAME.test(n) && yes(v)) || (LIVE_NAME.test(n) && no(v)) || (/\b(mode|environment|env)$/.test(n) && /^(test|sandbox)$/i.test(v))
    || (/^((event|webhook) ?)?(event|type|action|topic|kind)$/.test(n) && /^(test|ping|(webhook|event)[ ._-]test|test[ ._-](event|webhook|message|donation|payment|gift))$/i.test(v));
});
// A currency anywhere in it that isn't the dollar: mc_currency, donationCurrency, currency.code, on the gift or around the list.
const DOLLARS = /^(usd|us ?\$|\$|us|840|((us|u\.s\.|united states|american) )?dollars?)$/i;
function otherMoney(e) {
  return [...leavesOf(e.entry), ...around(e)].find(l => {
    const n = longName(l.path), v = String(l.value).trim();
    if (!has(l.value) || !/currency|\bccy\b/.test(n) || /\b(rate|exponent|decimals?|precision|digits|format|position|separator|conversion|fee|amount)$/.test(n)) return false;
    return !DOLLARS.test(v) && !/\busd\b/i.test(v) && !/^(true|false)$/i.test(v) && (/\p{L}|\p{Sc}/u.test(v) || /^\d{3}$/.test(v));
  }) || null;
}
// A word like "refund" in a field she hasn't matched: { label, value }. A gift is never made, or passed over as a repeat, on top of one.
const BACK_WORD = /\b(refund|refunds|refunded|chargeback|chargebacks|reversed|reversal|disputed)\b/, NOTHING = /^(false|\$? ?0+([.,]0+)?( ?(usd|dollars?))?|no|n|none|null|n\/a|never|not\b.*|non\b.*|un\w+)$/i;
function saysBack(e, m) {
  const known = new Set([m.status, m.refund, ...((m.instead || {}).status || []), ...((m.instead || {}).refund || [])].filter(Boolean).map(pathKey));
  const look = (l, path) => {
    const v = String(l.value).trim(), n = longName(l.path);
    if (!has(l.value) || known.has(pathKey(path)) || NOTHING.test(v.replace(/[_-]/g, " "))) return false;
    if (BACK_WORD.test(n)) return !/\b(policy|url|link|href|window|terms|allowed|eligible|enabled|email|object|days)\b/.test(n);
    return v.length <= 80 && /\b(type|event|status|state|action|topic|kind)$/.test(n) && BACK_WORD.test(words(v).join(" "));
  };
  const hits = [...leavesOf(e.entry).filter(x => look(x, x.path)), ...around(e).filter(x => look(x, ["^", ...x.path]))];
  const centsOf = l => { const m = moneyOf(l.value, saysUnit(l.path, l.value)); return BACK_WORD.test(longName(l.path)) && !m.ask && m.cents > 0 ? m.cents : null; }, l = hits.find(centsOf) || hits[0];
  return l ? { field: pathText(l.path), value: String(l.value).trim().slice(0, 60), cents: centsOf(l) } : null;
}
// ── A FIELD NOBODY MATCHED THAT SAYS THIS MAY NOT BE MONEY ──────────────────
// type "donation.failed", payment_status "declined", paid false, canceled_at with a day in it. Such a word waits, whatever she matched. With no status
// matched, a word in an event or status field that isn't plain and wasn't in the message she set up on waits as well.
const NOT_MONEY = /\b(fail|fails|failed|failure|declined|decline|denied|rejected|cancel|canceled|cancelled|canceling|cancellation|pending|void|voided|deleted|removed|expired|unpaid|uncollectible|abandoned|incomplete|processing|unsuccessful|error|dispute|disputed|not|requires|awaiting|scheduled|draft|on hold|held)\b/;
const PLAIN = /^(donation|payment|gift|contribution|charge|recurring|one|time|onetime|single|once|monthly|weekly|quarterly|yearly|annual|annually)$/;
const SOMEBODY = /\b(donor|customer|supporter|contact|user|member|billing|shipping|address|card|bank|method|subscription|plan|campaign|fund|form|account|organization|org|refund|tax|receipt|email|thank)\b/;
const WORD_NAME = /\b(type|event|event name|status|state|action|topic|kind|result|outcome)$/, OF_IT = /^((payment|donation|transaction|charge|gift|order|contribution|webhook) )?(type|event|event type|event name|status|action|topic)$/;
const GOOD_FLAG = /^(is )?((payment|donation|transaction|charge|gift|order) )?(is )?(paid|success|successful|succeeded|captured|approved|settled)$/, BAD_FLAG = /^(is |was )?((payment|donation|transaction|charge|gift|order) )?(is |was )?(failed|canceled|cancelled|voided|declined|deleted|pending|expired|rejected)( (at|on|date))?$|^((payment|donation|transaction|charge) )?(failure|decline|error|cancellation|void)( (reason|message|code|at|date))?$/;
// [{ path, key, value, bad }]
function oddWords(e, m) {
  const known = new Set(FIELDS.flatMap(f => [m[f], ...((m.instead || {})[f] || [])]).filter(Boolean).map(pathKey)), out = [];
  for (const l of [...leavesOf(e.entry), ...around(e).map(x => ({ path: ["^", ...x.path], value: x.value }))]) {
    const v = String(l.value).trim();
    if (!has(v) || v.length > 80 || known.has(pathKey(l.path))) continue;
    const n = nameOf(l.path), parents = longName(l.path.slice(0, -1)), text = words(v).join(" ");
    let bad = false, odd = false;
    if (SOMEBODY.test(parents)) continue;
    if (GOOD_FLAG.test(n)) bad = no(v) || NOT_MONEY.test(text);
    else if (BAD_FLAG.test(n)) bad = !NOTHING.test(v.replace(/[_-]/g, " "));
    else if (WORD_NAME.test(n) && !BACK_WORD.test(text) && !SOMEBODY.test(n)) {
      bad = NOT_MONEY.test(text);
      odd = !bad && !m.status && OF_IT.test(n) && !l.path.some(p => typeof p === "number") && statusGuess(v) !== "paid" && !words(v).every(w => PLAIN.test(w));
    }
    if (bad || odd) out.push({ path: l.path, key: v.toLowerCase(), value: v, bad });
  }
  return out;
}
// The message she looked at before turning it on says what this company's ordinary words are. Never a word like "failed".
function hear(m, body) {
  const said = {};
  for (const e of entriesOf(body, m.list) || []) if (e.entry && typeof e.entry === "object") for (const w of oddWords(e, m)) if (!w.bad) said[pathKey(w.path)] = { ...said[pathKey(w.path)], [w.key]: "paid" };
  return { ...m, words: said };
}

const wait = (reason, problem, detail = {}) => ({ state: "waiting", reason, problem: [reason, problem].filter(x => x != null).join(":").slice(0, 400), detail });

// Where a missing field may have gone: the only spare one that reads as that kind of thing. Two, and nobody is offered either.
function movedTo(e, mapping, field, body) {
  const taken = new Set([...FIELDS.map(f => mapping[f]), ...mapping.donorName, ...mapping.notes, ...Object.values(mapping.instead).flat()].filter(Boolean).map(p => JSON.stringify(p)));
  const fits = { amount: l => isMoney(l.value) && !NOT_A_GIFT_AMOUNT.test(longName(l.path)) && !isDay(l.value) && (NAMES.amount.some(re => re.test(nameOf(l.path))) || decimals(l.value)), date: l => isDay(l.value) && !/\b(updated|birth|expires?|expiry|end|next|start)\b/.test(longName(l.path)), email: l => isEmail(l.value),
    paymentId: l => NAMES.paymentId[0].test(nameOf(l.path)) || NAMES.paymentId[0].test(longName(l.path)) }[field];
  if (!fits) return null;
  const leaves = Array.isArray(body) || e.entry === e.root ? leavesOf(e.entry) : [...leavesOf(e.entry), ...choicesOf(body, mapping.list).filter(l => l.path[0] === "^")];
  const hits = leaves.filter(l => has(l.value) && !taken.has(JSON.stringify(l.path)) && fits(l));
  if (hits.length !== 1) return null;
  const { path, value } = hits[0], money = field === "amount" ? moneyOf(value, saysUnit(path, value)) : null;
  // Somebody's email is read off the message when it is shown, never kept beside it (waits.js listOf).
  return { path, to: pathText(path), ...(field === "email" ? {} : { value: String(value).slice(0, 80) }), ...(money && !money.ask && money.cents ? { cents: money.cents } : {}) };
}

/**
 * One entry of a message by what she chose. env { timezone, today, funds: [{ id, name, retired }], hash (stands in for a payment id) }.
 * { state: "gift"|"refund"|"waiting"|"not_yet"|"never"|"test", paymentId, reason, problem, detail, row, refundCents }
 * The payment id is answered even when the rest can't be read, so a later message about the same payment can settle it.
 */
function readGift(e, m, env, body) {
  const find = f => { for (const p of [m[f], ...((m.instead || {})[f] || [])]) { if (!p) continue; const v = pull(e, p); if (has(v)) return { v, p }; } return {}; };
  const get = f => find(f).v;
  const missing = f => { const to = m[f] ? movedTo(e, m, f, body) : null; return wait("missing", `${f}:${to ? JSON.stringify(to.path) : ""}`, { field: f, was: m[f] ? pathText(m[f]) : null, ...(to || {}) }); };
  if (!e.entry || typeof e.entry !== "object") return wait("missing", "amount:", { field: "amount", was: pathText(m.amount) });
  if (isTest(e)) return { state: "test" };

  let paymentId = m.noPaymentId ? `noid-${env.hash}` : String(get("paymentId") ?? "").trim();
  if (paymentId.length > 200) paymentId = `long-${require("crypto").createHash("sha256").update(paymentId).digest("hex")}`;
  let from = null;   // who it names
  const out = r => ({ ...r, from, paymentId: paymentId || null, saysBack: r.state === "gift" ? r.saysBack : r.state === "waiting" ? saysBack(e, m) : null });

  let status = "paid";
  if (m.status) {
    const v = get("status");
    if (!has(v)) return out(missing("status"));
    status = own(m.statuses, String(v).trim().toLowerCase());
  }
  if (status === "never" || status === "not_yet") return out({ state: status });

  // What else the message says, kept even on one that waits, so the card can name it.
  const { v: raw, p: rawAt } = find("amount"), unit = rawAt ? own(m.units, pathKey(rawAt)) || saysUnit(rawAt, raw) : null, money = has(raw) ? moneyOf(raw, unit) : null;
  // A fee or a refund is in the amount's own unit, unless it says otherwise itself.
  const beside = (v, p) => moneyOf(v, /\bcents\b/.test(nameOf(p)) ? "cents" : unit === "cents" && decimals(v) ? "dollars" : unit);
  const askUnit = () => wait("unit", rawAt ? pathKey(rawAt) : null, { value: String(raw).slice(0, 60), path: rawAt || null });
  const when = get("date"), d = has(when) ? dayOf(when, m.dateOrder, env) : null;
  const name = m.donorName.map(p => pull(e, p)).filter(has).map(v => String(v).trim()).join(" ").replace(/\s+/g, " ").slice(0, 200);
  const email = shape.emailIdentity(get("email")) || "";
  from = { name, email };
  const cents = money && Number.isInteger(money.cents) && !money.ask ? money.cents : null;
  const about = { cents, on: d && d.day ? d.day : null };
  const hold = r => out({ ...r, about });

  if (status === "paid") for (const w of oddWords(e, m)) {
    const said = own(own(m.words, pathKey(w.path)), w.key);
    if (!said) return hold(wait("word_new", `${pathKey(w.path)}:${w.key}`, { value: w.value, field: pathText(w.path), path: w.path }));
    if (said === "never" || said === "not_yet") return out({ state: said, about });
    if (said === "given_back") status = said;
  }
  if (!status) return hold(wait("status_new", String(get("status")).trim().toLowerCase(), { value: String(get("status")).trim().slice(0, 120) }));
  const coin = otherMoney(e);
  if (coin) return hold(wait("currency", String(coin.value).trim().toUpperCase(), { value: String(coin.value).trim().slice(0, 12) }));
  const back = get("refund"), b = has(back) ? beside(back, find("refund").p) : null;

  if (status === "given_back") {
    if (!paymentId || m.noPaymentId) return hold(m.noPaymentId ? wait("refund_no_id", null) : missing("paymentId"));
    const said = b && b.cents ? b : money;
    if (said && said.reason) return hold(wait(said.reason, String(b && b.cents ? back : raw).slice(0, 60), { value: String(b && b.cents ? back : raw).slice(0, 60) }));
    if (said && said.ask) return hold(askUnit());
    return out({ state: "refund", refundCents: said && said.cents ? Math.abs(said.cents) : null, chosen: !!(b && b.cents), on: d && d.day ? d.day : null, about });
  }

  if (!money) return hold(missing("amount"));
  if (money.reason) return hold(wait(money.reason, money.reason === "currency" ? "" : null, { value: String(raw).slice(0, 60), field: "amount" }));
  if (money.ask) return hold(askUnit());
  if (cents === 0) return out({ state: "never" });   // $0: a card check or a free ticket. No money, so nothing to wait for.
  if (cents < 0) return hold(wait("negative", null, { value: String(raw).slice(0, 60) }));
  if (!d) return hold(missing("date"));
  if (d.ask) return hold(wait("date_order", null, { value: String(when).slice(0, 40), a: d.a, b: d.b }));
  if (d.reason) return hold(wait("bad_date", null, { value: String(when).slice(0, 40) }));
  if (!paymentId) return hold(missing("paymentId"));
  if (!name && !email) return hold(m.email ? missing("email") : wait("missing", "donor:", { field: "donor", was: m.donorName.map(pathText).join(" + ") || null }));

  let feeCents = 0;
  const f = get("fee"), n = get("net");
  if (has(f)) { const x = beside(f, find("fee").p); if (x.cents === undefined || x.ask || x.cents < 0) return hold(wait("fee", null, { value: String(f).slice(0, 60) })); feeCents = x.cents; }
  else if (has(n)) { const x = beside(n, find("net").p); if (x.cents === undefined || x.ask) return hold(wait("fee", null, { value: String(n).slice(0, 60) })); feeCents = cents - x.cents; }
  if (feeCents < 0 || feeCents > cents) return hold(wait("fee", null, { value: String(has(f) ? f : n).slice(0, 60) }));

  let fundId = null, fundSaid = false;
  const fv = m.fund ? get("fund") : undefined;
  if (has(fv)) {
    const key = String(fv).trim().toLowerCase().slice(0, 300), to = own(m.funds, key), fund = env.funds.find(x => x.id === to && !x.retired);
    if (to !== "none" && !fund) return hold(wait("fund_new", key, { value: String(fv).trim().slice(0, 120) }));
    fundId = to === "none" ? null : to; fundSaid = true;
  }
  const rv = get("repeats"), repeats = has(rv) && !/^(false|0|no|none|n|once|one[ -_]?time|onetime|single|never)$/i.test(String(rv).trim()) ? String(rv).trim() : null;
  // An id names the plan. A word (monthly, true) only says that it repeats: the read works the rhythm out, as for Zeffy.
  const recurringRef = repeats && /\d/.test(repeats) && /^[\w:.\-]{4,120}$/.test(repeats) ? repeats : null;
  const cv = get("campaign"), campaign = has(cv) ? String(cv).trim().slice(0, 200) : "";
  const notes = m.notes.map(p => [pathText(p), pull(e, p)]).filter(([, v]) => has(v)).map(([k, v]) => `${k}: ${String(v).trim()}`);
  let refundCents = null;
  if (b) { if (b.cents === undefined || b.ask) return hold(wait(b.ask ? "unit" : "bad_amount", null, { value: String(back).slice(0, 60) })); refundCents = Math.abs(b.cents) || null; }
  return out({ state: "gift", about, saysBack: refundCents ? null : saysBack(e, m), refundCents, repeats, campaign, fundSaid,
    row: { externalId: paymentId, occurredAt: d.day, amountCents: cents, feeCents, donorName: name, donorEmail: email, recurringRef, status: "completed", memo: notes.join(" · "), fundId } });
}

// What still stops "Turn it on", field by field, read off the newest message. [] when she can.
function missingOf(m, result) {
  const need = [];
  if (!m.amount) need.push({ field: "amount", sentence: "Choose the field that holds the amount. Without it, Steward can't record a gift." });
  if (!m.date) need.push({ field: "date", sentence: "Choose the field that holds the date of the gift." });
  if (!m.paymentId && !m.noPaymentId) need.push({ field: "paymentId", sentence: "Choose the payment ID, or say there isn't one. It is how Steward knows it has a gift already." });
  if (!m.email && !m.donorName.length) need.push({ field: "donor", sentence: "Choose the donor's name or email, so Steward knows who gave." });
  if (!need.length && result && result.state === "waiting") need.push({ field: FIELD_OF[result.reason] || (result.detail || {}).field || "amount", reason: result.reason, detail: result.detail });
  return need;
}
const FIELD_OF = { unit: "amount", bad_amount: "amount", negative: "amount", currency: "amount", date_order: "date", bad_date: "date", status_new: "status", word_new: "status", fund_new: "fund", fee: "fee", refund_no_id: "paymentId" };

module.exports = { BLANK, FIELDS, STATUS_ANSWERS, ready: words2, suggest, complete, hear, cleanMapping, entriesOf, choicesOf, pull, readGift, missingOf, has, own, pathKey, saysUnit, moneyOf, dayOf };
