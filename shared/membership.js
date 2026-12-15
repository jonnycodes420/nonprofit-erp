// shared/membership.js — BUILD-101. MEMBERSHIPS.
//
// A membership is not a donation, even when the same person pays for both.
// This module holds the rules that make the difference exact:
//
//   · A LEVEL has a price and a FAIR-MARKET VALUE the org states for its
//     benefits. FMV may not exceed the price (the BUILD-98 event-level rule:
//     a negative deductible is a typo, not a tax position), and Steward never
//     estimates it. An FMV of $0 means the whole membership is deductible on
//     the receipt, and the level screen says so in a sentence.
//   · A membership's EXPIRY is worked out from its start and the level's term,
//     as civil dates (YYYY-MM-DD), never instants.
//   · A RENEWAL extends from the old expiry, not from today, so paying early
//     never costs a member time (Part 2).
//
// Pure: no DB, no network, no clock, no JSX. Money is integer cents.

export const TERMS = ["12_months", "calendar_year", "lifetime", "1_month"];
export const TERM_LABEL = { "12_months": "12 months", calendar_year: "Calendar year", lifetime: "Lifetime", "1_month": "Monthly" };
// PARITY-2 Part 1: what follows the price on the public card: "$60 a year".
export const TERM_PRICE_SUFFIX = { "12_months": "a year", calendar_year: "for the calendar year", lifetime: "once, for life", "1_month": "a month" };
// The one recurring frequency a term may renew on by itself, or null. A
// 12-month level renews yearly and a one-month level monthly, both on the
// existing recurring path; a calendar-year or lifetime level never does.
export function autoRenewFrequency(term) {
  return term === "12_months" ? "annual" : term === "1_month" ? "monthly" : null;
}
// A one-month membership never opens a renewal thread and is never matched
// from a plain gift of its price: with a 30-day window it would always be
// "due", so every month would raise a thread and every $10 gift would be
// read as a renewal. It renews by its subscription or by its own button.
export const NO_RENEWAL_THREAD_TERMS = ["1_month"];
export const MAX_DESCRIPTION = 400;
export const SCOPES = ["individual", "household"];
export const STATUSES = ["active", "grace", "lapsed", "cancelled", "renewed"];
// The org's two settings and their defaults (the brief's numbers).
export const DEFAULT_RENEWAL_DAYS = 30;
export const DEFAULT_GRACE_DAYS = 30;
export const MAX_BENEFITS = 20;

import AMOUNT_READER from "./numbers/amount.js";   // MONEY-1: the one amount reader
// MONEY-1: the one reader. A blank is $0 (no price); a value it can't read is NaN, refused below.
const toCents = v => { if (String(v ?? "").trim() === "") return 0; const c = AMOUNT_READER.centsOf(v); return c == null ? NaN : c; };

export function validateLevel(raw) {
  const errors = [];
  const name = String(raw?.name || "").trim().slice(0, 120);
  if (!name) errors.push("a level needs a name");
  const priceCents = toCents(raw?.price);
  if (!Number.isFinite(priceCents) || priceCents <= 0) errors.push("a price greater than zero");
  const fmvCents = raw?.fmv === undefined || raw?.fmv === null || raw?.fmv === "" ? 0 : toCents(raw.fmv);
  if (!Number.isFinite(fmvCents) || fmvCents < 0) errors.push("a fair-market value of zero or more");
  if (Number.isFinite(priceCents) && Number.isFinite(fmvCents) && fmvCents > priceCents)
    errors.push("the fair-market value cannot be more than the price, the deductible part would be negative");
  const term = TERMS.includes(raw?.term) ? raw.term : null;
  if (!term) errors.push(`a term: ${TERMS.map(t => TERM_LABEL[t]).join(", ")}`);
  const scope = SCOPES.includes(raw?.scope) ? raw.scope : "individual";
  const lines = Array.isArray(raw?.benefits) ? raw.benefits : String(raw?.benefits || "").split("\n");
  const benefits = lines.map(b => String(b || "").trim().slice(0, 200)).filter(Boolean);
  if (benefits.length > MAX_BENEFITS) errors.push(`no more than ${MAX_BENEFITS} benefit lines`);
  const description = String(raw?.description || "").trim();
  if (description.length > MAX_DESCRIPTION) errors.push(`a description of no more than ${MAX_DESCRIPTION} characters`);
  const hidden = raw?.hidden === true;
  return errors.length ? { ok: false, errors }
    : { ok: true, level: { name, priceCents, fmvCents, term, scope, benefits, description, hidden } };
}

// The one sentence the level screen owes an org about what its receipts say.
export function fmvSentence({ priceCents, fmvCents }) {
  const usd = c => "$" + (c / 100).toFixed(2).replace(/\.00$/, "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (!fmvCents) return `No fair-market value is set, so receipts will call the whole ${usd(priceCents)} deductible. Set the value of the benefits if members receive anything.`;
  return `Receipts will say ${usd(fmvCents)} of each ${usd(priceCents)} membership bought benefits, and ${usd(priceCents - fmvCents)} is deductible.`;
}

// ── CIVIL-DATE ARITHMETIC ──────────────────────────────────────────────────
const parse = d => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d || "")); return m ? { y: +m[1], mo: +m[2], d: +m[3] } : null; };
const fmt = (y, mo, d) => `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const daysIn = (y, mo) => new Date(Date.UTC(y, mo, 0)).getUTCDate();
export function addDaysCivil(d, n) {
  const p = parse(d); if (!p) return null;
  const t = new Date(Date.UTC(p.y, p.mo - 1, p.d + n));
  return fmt(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}
// One month on, clamped: 31 January + 1 month is 28 (or 29) February.
function addMonth(d) {
  const p = parse(d); if (!p) return null;
  const y = p.mo === 12 ? p.y + 1 : p.y, mo = p.mo === 12 ? 1 : p.mo + 1;
  return fmt(y, mo, Math.min(p.d, daysIn(y, mo)));
}
// One year on, clamped: 29 Feb + 1 year is 28 Feb.
function addYear(d) {
  const p = parse(d); if (!p) return null;
  const y = p.y + 1; return fmt(y, p.mo, Math.min(p.d, daysIn(y, p.mo)));
}

// The last day a membership that begins on `startsOn` is valid. A 12-month
// membership bought on 15 March runs THROUGH 14 March next year; a calendar-
// year one through 31 December of its year; a lifetime one has no expiry.
export function expiryFor({ term, startsOn }) {
  if (term === "lifetime") return null;
  const p = parse(startsOn); if (!p) return null;
  if (term === "calendar_year") return fmt(p.y, 12, 31);
  // PARITY-2: a month bought on 15 March runs THROUGH 14 April.
  if (term === "1_month") return addDaysCivil(addMonth(startsOn), -1);
  return addDaysCivil(addYear(startsOn), -1);
}

// Part 2 — a renewal's new term starts the day after the OLD expiry when that
// is still ahead of today (or within grace), so paying early never costs time.
// A membership already lapsed starts again from today.
export function renewalStart({ oldExpires, today, lapsed = false }) {
  if (!oldExpires || lapsed) return today;
  return addDaysCivil(oldExpires, 1);
}

// Where a membership stands on `today`, from its expiry and the org's grace
// period. Status is DERIVED from the dates; the sweep only writes it down.
export function statusOn({ expiresOn, today, graceDays = DEFAULT_GRACE_DAYS }) {
  if (!expiresOn) return "active";
  if (today <= expiresOn) return "active";
  return today <= addDaysCivil(expiresOn, graceDays) ? "grace" : "lapsed";
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function civilLong(d) {
  const p = parse(d); return p ? `${p.d} ${MONTHS[p.mo - 1]}` : "";
}
const firstOf = name => String(name || "").trim().split(/\s+/)[0] || "";
// "Renew Maya's Family membership, expires 14 March" — the thread's label.
// An organisation is named whole; a person by first name, as it is said aloud.
export function renewalLabel({ donorName, levelName, expiresOn, isPerson = true }) {
  const who = isPerson ? firstOf(donorName) : String(donorName || "").trim();
  const poss = who ? (/s$/i.test(who) ? `${who}'` : `${who}'s`) : "the";
  return `Renew ${poss} ${levelName} membership, expires ${civilLong(expiresOn)}`;
}

export function quidProQuoDescription({ levelName, benefits = [] }) {
  const b = benefits.filter(Boolean);
  return `${levelName} membership benefits${b.length ? " (" + b.slice(0, 3).join("; ") + (b.length > 3 ? "; …" : "") + ")" : ""}`;
}

// ── WHEN IT ENDS, IN WORDS (HONEST-13 item 2) ──────────────────────────────
// Fleet: a canceled membership on the Members list still read "Expires Jan 11, 2027". A canceled membership has no
// expiry ahead of it, so every surface that shows the end of a membership reads this: the Members list, its PDF and
// the person's record. `canceledOn` is the org's day it was canceled (CANCELED_ON_SQL in server/memberships/canceledOn.js);
// one with no day on file says Canceled alone. `fmt` is shared/displayDate.js displayDate.
export function endWords({ status, expiresOn, canceledOn }, fmt) {
  if (status === "cancelled") return canceledOn ? `Canceled ${fmt(canceledOn)}` : "Canceled";
  return expiresOn ? fmt(expiresOn) : "Lifetime";
}
