// shared/monthlyGivers.js · FIX-292. A LIST OF WHAT PEOPLE GIVE EACH MONTH IS NOT A LIST OF GIFTS.
//
// A Recurring or Sustainers sheet (one row a person, an amount, how often, the last or next charge) was read as gifts: 16 rows
// became 16 gifts nobody gave, Failed ones too, and "next charge" gave gifts dated ahead. Three answers live here, so the
// ordinary import and the workbook screen can't disagree:
//
//   · readPlanSheets  which sheets are lists of monthly givers. A day a gift was given always makes a sheet gifts. When neither
//                     its days nor its name settle it, Steward asks (planSheetQuestions) and never picks gifts unsaid.
//   · monthlyFact     what one row says: a monthly giver, one whose card failed, one who may have stopped, or not one at all.
//   · monthlyMarks    every row of those sheets: the marks to put on, and the rows that got none, each with why.
//
// A mark is for staff ("gave monthly in the old system"). It is never a plan Steward charges, and nothing is sent. Pure.
import TOTAL from "./numbers/monthlyTotal.js";

const low = v => String(v == null ? "" : v).trim().toLowerCase();
// "LastChargeDate", "last_charge_date" and "Last charge date" are one header.
const words = h => String(h || "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\s]+/g, " ").trim();
const usd = c => "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const n = (k, one, many = one + "s") => `${Number(k).toLocaleString("en-US")} ${k === 1 ? one : many}`;

// ── the words ─────────────────────────────────────────────────────────────
const CHARGE = "(charge|charged|payment|paid|billing|billed|bill|run|processed)";
const LAST_DAY = new RegExp(`\\b(last|latest|most recent|previous)\\b.*\\b${CHARGE}\\b`, "i");
const END_DAY = /^(plan |subscription |recurring |monthly |schedule )?(end|ends|ended|ending|cancel|cancels|canceled|cancelled|stop|stopped)( (date|on|day))?$|^(final|cancellation) (charge|payment|date)/i;
const PLAN_DAY = new RegExp(`\\b(next|upcoming|final|first)\\b.*\\b${CHARGE}\\b|\\bnext (gift|donation|date|due)\\b|^(plan |subscription |recurring |monthly |schedule )?(start|starts|started|starting|begin|begins|began|since|signed up|sign up)( (date|on|day))?$`, "i");
const isPlanDay = h => LAST_DAY.test(h) || PLAN_DAY.test(h) || END_DAY.test(h);
// A day that could be either: the gift's own, or a plan's. "Last gift" is a day a gift was given; "Created" is a row's.
const UNCLEAR_DAY = /\blast (gift|donation)\b|\bmost recent (gift|donation)\b|^(created|added|entered)\b/i;
// A day about the person, never about money.
const PERSON_DAY = /\b(birth|dob|born|anniversary|joined|updated|modified|expir\w*|deceased|member)\b/i;
const EVERY_HDR = /^(gift |giving |donation |payment )?(frequency|recurring|is recurring|recurrence|interval|schedule|how often|cadence)$/i;
const EVERY_AMOUNT = /\b(month|monthly|recurring|sustain\w*)\b/i;
const PLAN_NAME = /\b(recurring|sustainers?|sustaining|monthly)\b/i;
const FAILED = /failed|declined|past.?due/i, RUNNING = /\b(active|current|ok)\b/i;
const ENDED = /\b(cancel|cancels|canceled|cancelled|ended|stopped|inactive|closed|terminated|deactivated|expired)\b/i;

// How often, in the file's words: "monthly", "other" (weekly, quarterly, yearly), "once", "blank" or "unread".
export function howOften(raw, header = "") {
  const t = low(raw);
  if (!t) return "blank";
  if (/^(once|one[- ]?(time|off)|onetime|single)\b/.test(t)) return "once";
  if (/\b(bi|semi|twice|two|other|\d+)[- ]?(a |per |times? |x )*month|\bquarter|\bannual|\byear|\bweek|\bfortnight|\bdaily|\bevery (2|3|4|6|two|three|four|six)\b/.test(t) && !/^12\s*\/\s*yr/.test(t) && !/\b(1|12)[ -]?(month|x|times)/.test(t)) return "other";
  if (/^m$|month|^mo$|\/mo\b|^12\s*\/\s*yr|^rec+ur+ing( gift)?$|^sustain/.test(t)) return "monthly";
  if (/recurring|monthly/i.test(header)) return /^(yes|y|true|x|1)$/.test(t) ? "monthly" : /^(no|n|false|0)$/.test(t) ? "once" : "unread";
  return "unread";
}

const dayOf = iso => { const [y, m, d] = String(iso).split("-").map(Number); return Date.UTC(y, m - 1, d) / 86400000; };
export const CARD_FAILED = "card-failed", MAY_HAVE_STOPPED = "stale-frequency";

// One row. `every`: its cell; `asked`: the sheet has a "how often" column with something in it. `last`, `ends`: days (YYYY-MM-DD).
// -> { mark, tags, kind, why }. Failed 60 to 200 days ago: their card stopped, they didn't. "Active" with no charge for 100 days:
// the file's word is out of date. Both limits are the workbook screen's own.
export function monthlyFact({ every = "", header = "", asked = !!every, last = null, status = "", ends = null, today }) {
  const no = (kind, why) => ({ mark: false, tags: [], kind, why }), said = String(status || "").trim();
  if (ENDED.test(said)) return no("ended", `status "${said}"`);
  if (ends && ends < today) return no("ended", `ended ${ends}`);
  if (asked) {
    const k = howOften(every, header);
    if (k === "blank") return no("blank", "doesn't say how often");
    if (k !== "monthly") return no(k, `"${String(every).trim()}", not monthly`);
  }
  const days = last ? Math.round(dayOf(today) - dayOf(last)) : null;
  if (FAILED.test(said) && days != null && days >= 60 && days <= 200) return { mark: true, tags: [CARD_FAILED], kind: "failed", why: null };
  if (RUNNING.test(said) && days != null && days >= 100) return { mark: true, tags: [MAY_HAVE_STOPPED], kind: "stopped", why: null };
  return { mark: true, tags: [], kind: "monthly", why: null };
}

// ── which sheets ──────────────────────────────────────────────────────────
const MONEY_ROLES = new Set(["amount", "date", "dueDate", "pledgedOn", "method", "fund", "campaign", "giftId", "paid", "status", "frequency", "type"]);
const role = (t, r) => t.cols.find(c => c.role === r);
const everyCol = t => role(t, "frequency") || t.cols.find(c => EVERY_HDR.test(words(c.header)));

// "monthly", "gifts" or "ask" for one sheet of amounts.
function kindOfSheet(t, { dataRows, cellOf }) {
  const rows = dataRows(t), amt = role(t, "amount"), every = everyCol(t), named = PLAN_NAME.test(words(t.sheet));
  if (["pledgeTotal", "pledgedOn", "paid"].some(r => role(t, r) && !isPlanDay(words(role(t, r).header)))) return "gifts";
  const often = every ? rows.map(b => howOften(cellOf(t, b, every), words(every.header))).filter(k => k !== "blank") : [];
  const regular = often.filter(k => k === "monthly" || k === "other").length, once = often.filter(k => k === "once").length;
  const saysOften = often.length ? regular >= often.length / 2 : !!every && named;
  if (!saysOften && !EVERY_AMOUNT.test(words(amt.header)) && !named) return "gifts";
  if (often.length && once > often.length / 2) return "gifts";
  // the days: one a gift was given on settles it
  let plan = false, unclear = once > 0;
  // "Paid" or "Completed" on every row is what a list of real charges says
  const st = role(t, "status") || t.cols.find(c => /\bstatus\b/i.test(words(c.header))), said = st ? rows.map(b => low(cellOf(t, b, st))).filter(Boolean) : [];
  if (said.length && said.filter(v => /^(paid|complete|completed|succeeded|success|received|settled|cleared|deposited)$/.test(v)).length > said.length / 2) unclear = true;
  for (const c of t.cols) {
    const h = words(c.header), p = c.profile || {};
    const aDay = ["date", "dueDate", "pledgedOn"].includes(c.role) || (["keep", "ignore", null, undefined].includes(c.role) && p.count > 0 && (p.date >= 0.8 || (/\b(date|day)\b/i.test(h) && p.dateLoose >= 0.8)));
    if (isPlanDay(h)) { plan = true; continue; }
    if (!aDay || PERSON_DAY.test(h)) continue;
    if (UNCLEAR_DAY.test(h)) unclear = true; else return "gifts";
  }
  // one row a person
  const who = ["externalId", "email", "name", "lastFirst"].map(r => role(t, r)).find(Boolean), first = role(t, "first"), last = role(t, "last");
  const keys = rows.map(b => low(who ? cellOf(t, b, who) : [first, last].filter(Boolean).map(c => cellOf(t, b, c)).join(" "))).filter(Boolean);
  if (!keys.length || new Set(keys).size < keys.length * 0.95) return "gifts";
  return (plan || named) && !unclear ? "monthly" : "ask";
}

// After the sheets are read, joined and called pledges or not (shared/sheetWorkbook.js). Her answer wins. A sheet that is monthly
// givers is a list of people from here on: its money columns are kept beside each person and none of them is a gift.
export function readPlanSheets(tables, answers, tools) {
  const want = (answers && answers.sheetKinds) || {}, asks = [];
  for (const t of tables) {
    if (t.kind !== "gifts" || t.shape || t.pledgeSheet || !role(t, "amount")) continue;
    const k = want[t.sheet];
    if (k && k !== "monthly") continue;
    const read = kindOfSheet(t, tools);
    if (!k && read === "ask") asks.push(t);
    if (k !== "monthly" && read !== "monthly") continue;
    const find = re => t.cols.find(c => re.test(words(c.header)));
    t.kind = "people";
    t.monthly = { chosen: k === "monthly" && read !== "monthly", amount: role(t, "amount"), every: everyCol(t) || null, last: find(LAST_DAY) || null, ends: find(END_DAY) || null,
      status: role(t, "status") || find(/\bstatus\b/i) || null };
    for (const c of t.cols) if (MONEY_ROLES.has(c.role)) { c.role = "keep"; c.by = "rule"; c.reason = "about what they give each month, never money received"; }
    // "Amount: 25" on a person says nothing. These two are kept under a name that does.
    t.monthly.amount.keepAs = "Monthly gift in your file";
    if (t.monthly.status) t.monthly.status.keepAs = "Monthly gift status in your file";
  }
  return asks;
}

export const planSheetQuestions = (asks, dataRows) => asks.map(t => ({ id: `sheetKind:${t.sheet}`, kind: "sheetKind", key: t.sheet, sheet: t.sheet, count: dataRows(t).length,
  text: `${/^sheet ?1$/i.test(t.sheet) ? "This file" : `The ${t.sheet} sheet`} has one row for each person and says how often, but not the day a gift was given. Is it what people give each month, or gifts you already received?`,
  options: [{ key: "monthly", label: "What they give each month" }, { key: "gifts", label: "Gifts we received" }] }));

// ── every row ─────────────────────────────────────────────────────────────
// Filled while the rows are read: note() for each row that is a person, result() at the end.
export function monthlyMarks({ cellOf, moneyOf, cents, dayIn, today }) {
  const sheets = [], marks = new Map(), others = [], rows = [];
  const start = (t, body) => {
    const m = t.monthly, asked = !!m.every && body.some(b => low(cellOf(t, b, m.every)));
    const all = body.map(b => moneyOf(cellOf(t, b, m.amount))).filter(v => v != null).map(v => ({ cents: cents(v) }));
    sheets.push({ sheet: t.sheet, chosen: m.chosen, rows: all.length, cents: TOTAL.monthlyTotalCents(all) });
    m.asked = asked;
  };
  const note = (t, b, person) => {
    const m = t.monthly, get = c => (c ? cellOf(t, b, c) : null), v = moneyOf(get(m.amount));
    // a list of everybody with a "Monthly amount" column: a row with nothing in it says nothing about monthly giving
    if (v == null && !low(get(m.every)) && !PLAN_NAME.test(words(t.sheet))) return void rows.push({ sheet: t.sheet, line: b.line });
    const at = { sheet: t.sheet, line: b.line, personKey: person.key, who: person.name, cents: v == null ? null : cents(v) };
    rows.push({ sheet: t.sheet, line: b.line });
    const last = m.last ? dayIn(t, m.last, get(m.last)) : null;
    const f = v != null && v <= 0 ? { mark: false, kind: "none", why: `the amount is ${usd(cents(v))}` }
      : monthlyFact({ every: get(m.every), header: m.every ? words(m.every.header) : "", asked: m.asked, last, status: get(m.status), ends: m.ends ? dayIn(t, m.ends, get(m.ends)) : null, today });
    if (!f.mark) return void others.push({ ...at, kind: f.kind, why: f.why });
    if (marks.has(person.key)) return void others.push({ ...at, kind: "again", why: `another row for the same person, whose first row is ${marks.get(person.key).line}` });
    marks.set(person.key, { ...at, last: last && last <= today ? last : null, tags: f.tags, kind: f.kind });
  };
  // Somebody whose only rows here are quarterly or cancelled is not a monthly giver, whatever a gift's own "how often" says.
  const ruledOut = key => others.some(o => o.personKey === key) && !marks.has(key);
  const result = () => (sheets.length ? { sheets, rows, marks: [...marks.values()], others, people: marks.size, cents: TOTAL.monthlyTotalCents([...marks.values()]) } : null);
  return { start, note, ruledOut, has: key => marks.has(key), result };
}

// ── the sentences ─────────────────────────────────────────────────────────
// "16 monthly givers, $400 a month". The people marked, and what the file says they give.
export const monthlyWords = ({ people = 0, cents = 0 } = {}) => `${n(people, "monthly giver")}${cents ? `, ${usd(cents)} a month` : ""}`;
export const notGiftsWords = x => `${n(x.rows, "row")}, ${usd(x.cents)}, on this sheet won't be gifts.`;
export const otherLine = (o, many) => `${many ? `${o.sheet}, row` : "Row"} ${o.line}: ${o.who || "no name"}${o.cents ? `, ${usd(o.cents)}` : ""}, ${o.why}.`;
export const othersWords = k => `${n(k, "row")} ${k === 1 ? "is" : "are"} not marked as ${k === 1 ? "a monthly giver" : "monthly givers"}:`;
