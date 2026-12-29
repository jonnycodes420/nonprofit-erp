// sources/field.js — BUILD-89S. READING A FIELD WHOSE NAME IS NOT CONFIRMED.
//
// Two of the four providers (Zeffy, Givebutter) publish an interactive API
// reference that cannot be read without an account, so the exact field names
// on a payment object are not confirmed. The answer is NOT to guess in the
// middle of a mapper: each adapter DECLARES its candidate paths per contract
// field, in priority order, and the mapper walks the declaration.
//
// The uncertainty then has a shape: it is visible, it is in one table per
// provider, each adapter's suite proves every declared candidate is actually
// read, and correcting it against a real payload is editing one line rather
// than hunting property reads. That is what "build the infrastructure so the
// API can be plugged in later" means in practice.

function readPath(obj, path) {
  let cur = obj;
  for (const part of String(path).split(".")) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = cur[part];
  }
  return cur;
}

// The first candidate that resolves to something real. Null, undefined and
// the empty string all fall through — a provider that sends `"email": ""`
// has not told us an email.
function firstOf(obj, paths) {
  for (const p of paths || []) {
    const v = readPath(obj, p);
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return undefined;
}

const { orgToday } = require("../shared/numbers/orgTime");
const AMOUNT_READER = require("../shared/numbers/amount");   // MONEY-1: the one amount reader

// Money, in integer CENTS, or null when the value cannot be read as money.
// NEVER a guess: a gift written at the wrong scale is worse than a gift
// refused, because nothing downstream can tell it happened.
//
// `unit: "cents"` for a provider that already speaks in minor units (Stripe),
// "major" for one that sends dollars (most others).
function toCents(v, { unit = "major" } = {}) {
  if (v == null) return null;
  if (typeof v === "object") return toCents(v.amount ?? v.value ?? v.total, { unit });
  if (unit !== "cents") return AMOUNT_READER.centsOf(v);   // MONEY-1: dollars are read by the one reader
  const n = Number(String(v).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? Math.round(n) : null;
}

// A civil date from whatever the provider sends: an ISO string, or a unix
// timestamp in seconds (Stripe, Givebutter). Returns null rather than a
// plausible-looking wrong day.
// FIX-204 · THE DAY IS THE ORGANIZATION'S. Every provider sends the moment, in UTC, and the first ten letters of it are
// London's day: a gift paid at 7:30 PM in New York on December 31 came in as January 1. A value that names only a day is
// that day. A moment with no zone written on it is UTC (Givebutter's own words). No zone given: normalizeTimezone's default.
// A time that can't be read keeps the day written beside it, so the gift still comes in.
// `midnightIsDay`: exactly 00:00:00 UTC is a day somebody typed, not a moment (Givebutter's checks and cash).
function toCivilDate(v, timezone, { midnightIsDay = false } = {}) {
  if (v == null) return null;
  const org = { timezone };
  if (typeof v === "number" || /^\d{9,11}$/.test(String(v))) {
    const d = new Date(Number(v) * 1000);
    return Number.isNaN(d.getTime()) ? null : orgToday(org, d);
  }
  const s = String(v).trim(), day = s.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  if (!/^[T ]\d{2}:\d{2}/.test(s.slice(10))) return day;
  const time = s.slice(11).replace(/ ?(UTC|GMT)$/i, "Z").replace(/ ?([+-]\d{2}):?(\d{2})?$/, (_, h, m) => `${h}:${m || "00"}`);
  const d = new Date(`${day}T${time}${/(Z|[+-]\d{2}:\d{2})$/i.test(time) ? "" : "Z"}`);
  if (Number.isNaN(d.getTime())) return day;
  return midnightIsDay && d.getTime() % 86400000 === 0 ? day : orgToday(org, d);
}

// "3 bank transfer, 1 pending" — the run summary's own words for what was
// read and deliberately not counted as a gift.
function dropNotice(provider, drops) {
  const parts = Object.entries(drops || {}).map(([k, n]) => `${n} ${k.replace(/_/g, " ")}`);
  return parts.length ? `${provider} rows not counted as gifts: ${parts.join(", ")}.` : null;
}

// CONNECT-2: a row refused for a problem with the ROW itself (no id, a date
// or an amount nobody can read) is LISTED, with the provider's id, so the
// card can say which one and why. A payout or a pending payment is not a
// problem and is only counted. FIX-113: a status nobody has seen is one too.
const LISTED_DROPS = ["no_external_id", "bad_date", "bad_amount", "unknown_status"];
function listSkip(skipped, out) {
  if (!out || !LISTED_DROPS.includes(out.drop) || skipped.length >= 100) return;
  skipped.push({ externalId: out.id ? String(out.id) : null, reason: out.drop });
}

// FIX-113 · WHAT A PAGE SAID, FOR EVERY ADAPTER. A payment that isn't money yet, or can't be read, is handed to the
// runner in `waiting`, so it is looked for again until it is one or the other (server/connections/waiting.js). It used to
// be counted and forgotten, and three days later the reading window had moved past it for good.
//   facts   what the adapter can still say about it: { on, cents, name, at (ms), locationId, method, over }
//           `over`: the provider says it failed or was given back, so there is nothing to wait for (its id goes in `over`).
//   left    payments the organization's own choice leaves out; one that was waiting stops.
//   newestAt  the latest payment this page could read, so the runner knows whether an unreadable one is the newest.
const WAITS = ["pending", ...LISTED_DROPS];
const LEFT = ["other_location", "phrase_not_found", "not_money_in"];
function readPageOf() {
  const page = { rows: [], drops: {}, skipped: [], refunds: [], waiting: [], over: [], left: [], newestAt: null };
  const seen = at => { if (Number.isFinite(at) && (page.newestAt == null || at > page.newestAt)) page.newestAt = at; };
  page.add = (out, facts) => {
    if (out.refund) page.refunds.push(out.refund);
    if (!out.drop) { page.rows.push(out.row); seen(facts().at); return; }
    page.drops[out.drop] = (page.drops[out.drop] || 0) + 1;
    listSkip(page.skipped, out);
    if (out.id && LEFT.includes(out.drop)) page.left.push(String(out.id));
    if (!WAITS.includes(out.drop)) return;
    const f = facts();
    if (out.drop === "pending") seen(f.at);
    if (f.over) { if (out.id) page.over.push(String(out.id)); return; }
    page.waiting.push({ externalId: out.id ? String(out.id) : null, reason: out.drop, ...f });
  };
  return page;
}
// An instant from what a provider sends (an ISO string or unix seconds), in ms. Null when it can't be read, or names only a day.
function instantOf(v) {
  if (v == null || v === "") return null;
  const n = typeof v === "number" || /^\d{9,11}$/.test(String(v)) ? Number(v) * 1000 : Date.parse(String(v));
  return Number.isFinite(n) ? n : null;
}

// FIX-113 · THE LIST ITSELF. A list that isn't there is not an empty list: the provider changed its answer, and "0 read"
// would have said there was nothing new. `blank(body)`: the provider's own way of saying there is none, when it leaves
// the list out.
function listOf(body, keys, provider, { blank = null } = {}) {
  for (const k of keys) {
    if (Array.isArray(body?.[k])) return body[k];
    if (body && typeof body === "object" && k in body && body[k] === null) return [];
  }
  if (Array.isArray(body)) return body;
  if (blank && body && typeof body === "object" && blank(body)) return [];
  throw Object.assign(new Error(`${provider}: its list of payments isn't in the answer`), { code: "FORMAT_CHANGED", step: "read" });
}

module.exports = { readPath, firstOf, toCents, toCivilDate, dropNotice, listSkip, LISTED_DROPS, readPageOf, instantOf, listOf };
