// HONEST-10 item 1 · EVERY DIP ON /status SAYS WHY.
//
// Fleet (night of 6 to 7 Dec, and again 7 to 8 Dec): "the headline flipped to 'Something is affected.' because
// Stripe gift sync degraded through Dec 7 ... 79.9% ... 63.7%", then "Dec 7 29.4% of 2844, Dec 8 0% of 1456", and
// "Guard text self contradictory: 'found no charge without a gift. A charge reached Stripe without a gift.'"
//
// Two things were wrong. Each card's standing sentence (STATUS_SERVICES.says) stated a RESULT ("found no charge
// without a gift", "ran recently without an error"), so beside a failing check the card said two opposite things;
// the standing sentence now says only what the check measures. And a bar that dipped said nothing about why: the
// reason was in the stored checks (their `detail`) and never reached the page. A dip is now worded from those same
// stored rows: the share of the day's checks that found the service working, and what the others said.
//
// Pure: the caller passes the service's days ({ day, measured, up, stored }) and the stored reasons for the
// window's non-working checks ({ day, state, detail, n }). Nothing here reads the clock.
"use strict";

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayWords = day => { const [, m, d] = day.split("-").map(Number); return `${MON[m - 1]} ${d}`; };
const n0 = n => Number(n || 0).toLocaleString("en-US");
const pct = (up, measured) => `${Math.floor((up / measured) * 1000) / 10}%`;
const plural = (n, one, many) => `${n0(n)} ${n === 1 ? one : many}`;
const DIP_DAYS = 14;        // the card names the last two weeks of dips; the bars still show 90 days
const MAX_SENTENCES = 4;
// FIX-176 item 3: the guard is blind for an account it can't read, so it can't say "working".
const UNREAD = "The check couldn't read every Stripe account, so it can't say every charge has its gift.";

// A stored detail, cut to its first sentence (the reason; what follows is the "last real gift read" line).
function reasonOf(detail) {
  const s = String(detail || "").trim();
  if (!s) return null;
  const m = /^(.+?[.!?])(\s|$)/.exec(s);
  return m ? m[1] : s;
}

// The one reason that accounts for most of a day's non-working checks.
function mainReason(rows) {
  const by = new Map();
  for (const r of rows) {
    const k = reasonOf(r.detail) || (r.state === "unknown" ? "The check could not run." : `Stored "${r.state}" with no reason.`);
    by.set(k, (by.get(k) || 0) + Number(r.n || 0));
  }
  return [...by.entries()].sort((a, b) => b[1] - a[1])[0] || [null, 0];
}

// HONEST-12 item 3 · THE BAR SAYS WHAT THE SENTENCE SAYS. Fleet: "The text says Dec 2 to 5 checks 'were stored every
// day' while the same days' chart tooltips say 'no checks stored,' for both Stripe gift sync and Other connection
// syncs." The page drew each bar's words from `measured` alone, so a day whose checks were all stored as "nothing to
// measure" read as a day with none stored. One reading of a day's stored row, here, gives both the dip sentences'
// kind and the bar's words; /status/summary sends the words with the day and the page draws them as they come.
function dayKind(d) {
  const measured = Number((d && d.measured) || 0), up = Number((d && d.up) || 0), stored = Number((d && d.stored) || 0);
  if (measured > 0) return up < measured ? "dip" : "working";
  return stored > 0 ? "blank" : "none";
}
function barWords(d) {
  const k = dayKind(d);
  // FIX-67 item 4: quiet checks count as working (statusCadence.DAY_RULE), and the bar says how many were quiet.
  const quiet = Number((d && d.quiet) || 0);
  if (k === "dip" || k === "working") return `${pct(Number(d.up || 0), Number(d.measured))} of ${plural(Number(d.measured), "check", "checks")} working${quiet ? ` (${n0(quiet)} quiet, counted as working)` : ""}`;
  if (k === "blank") return `${plural(Number(d.stored), "check", "checks")} stored, none measured anything`;
  return "no checks stored";
}

// [{ day, words }] newest first: one sentence per dipped day (or per stretch of days with one reason).
//   - a dip: some checks measured and fewer than all found it working;
//   - a blank: checks were stored but none measured anything (every one 'unknown').
function dipsOf(days, causes, { lastDay, windowDays = DIP_DAYS } = {}) {
  const from = lastDay ? new Date(Date.parse(lastDay + "T00:00:00Z") - (windowDays - 1) * 864e5).toISOString().slice(0, 10) : null;
  const causeByDay = new Map();
  for (const c of causes || []) { if (!causeByDay.has(c.day)) causeByDay.set(c.day, []); causeByDay.get(c.day).push(c); }
  const items = [];
  for (const d of [...(days || [])].sort((a, b) => (a.day < b.day ? -1 : 1))) {
    if (from && d.day < from) continue;
    const rows = causeByDay.get(d.day) || [];
    const measured = Number(d.measured || 0), up = Number(d.up || 0), stored = Number(d.stored || 0), kind = dayKind(d);
    if (kind === "dip") {
      const bad = rows.filter(r => r.state !== "unknown");
      const [reason, n] = mainReason(bad.length ? bad : rows);
      items.push({ day: d.day, kind: "dip", reason, words: `${pct(up, measured)} of ${plural(measured, "check", "checks")} found it working${reason ? `; ${n0(n)} said: "${reason}"` : ""}` });
    } else if (kind === "blank") {
      const [reason] = mainReason(rows);
      items.push({ day: d.day, kind: "blank", reason, words: `${plural(stored, "check was", "checks were")} stored and none measured anything${reason ? `; they said: "${reason}"` : ""}` });
    }
  }
  // Blank days with one reason, back to back, are one stretch ("Nov 29 to Dec 6"); a dip is always its own day.
  const merged = [];
  for (const it of items) {
    const prev = merged[merged.length - 1];
    const next = prev && new Date(Date.parse(prev.to + "T00:00:00Z") + 864e5).toISOString().slice(0, 10);
    if (prev && it.kind === "blank" && prev.kind === "blank" && prev.reason === it.reason && next === it.day) { prev.to = it.day; prev.n++; continue; }
    merged.push({ ...it, from: it.day, to: it.day, n: 1 });
  }
  const stretch = m => {
    if (m.from === m.to) return dayWords(m.to);
    const [a, b] = [dayWords(m.from), dayWords(m.to)];
    return a.slice(0, 3) === b.slice(0, 3) ? `${a} to ${b.slice(4)}` : `${a} to ${b}`;
  };
  // A sentence that ends on a quoted reason keeps the reason's own full stop.
  const end = w => (/["”]$/.test(w) || /[.!?]$/.test(w) ? w : w + ".");
  return merged.reverse().slice(0, MAX_SENTENCES).map(m => ({
    day: m.to, kind: m.kind,
    words: end(m.kind === "blank" && m.n > 1
      ? `${stretch(m)}: checks were stored every day and none measured anything; they said: "${m.reason}"`
      : `${stretch(m)}: ${m.words}`),
  }));
}

// HONEST-10 item 1 · THE STRIPE GUARD SAYS ONE THING. From reconciliationHealth() (and its divergences), the state
// and the sentence stored for "Stripe gift sync". A charge whose gift a person removed by hand is not a charge
// Steward failed to record: it is named, and the line stays working.
function stripeGuardLine(r, { intervalMin = 60, now = Date.now() } = {}) {
  const day = s => dayWords(require("./statusHeading").dayOf(s));   // FIX-89 item 3: Eastern, as the bars
  if (!r || !r.checkedAt) return { state: "unknown", detail: "Not checked since the last restart." };
  if (now - new Date(r.checkedAt).getTime() > 3 * intervalMin * 60000) return { state: "degraded", detail: "The reconciliation guard is overdue." };
  const divs = r.divergences || [];
  const removed = Number(r.removedByHand || 0);
  const removedWords = removed
    ? ` ${plural(removed, "charge's gift was", "charges' gifts were")} removed by a person in Steward; the money is still in Stripe, so ${removed === 1 ? "it is" : "they are"} named here and not counted as missing.`
    : "";
  const missing = Number(r.unrecordedCharges || 0);
  if (missing > 0) {
    const cw = divs.filter(d => d.kind === "charge_without_gift");
    const totalCents = require("../../shared/numbers/money").sumCents(cw);   // the one money sum (charges are never credits)
    const oldest = cw.reduce((m, d) => (d.ageMin != null && (m == null || d.ageMin > m) ? d.ageMin : m), null);
    const since = oldest != null ? ` (the oldest from ${day(now - oldest * 60000)})` : "";
    return { state: "degraded",
      detail: `${plural(missing, "charge", "charges")} ${cw.length ? `of ${require("../money/cents").formatCents(totalCents)} ` : ""}reached Stripe with no gift in Steward${since}; ${missing === 1 ? "it is" : "they are"} being looked at.${removedWords}` };
  }
  if (Number(r.accountsErrored || 0) > 0) return { state: "degraded", detail: UNREAD + removedWords };
  return { state: "up", detail: removed ? `Every charge has its gift.${removedWords}` : null };
}

module.exports = { dipsOf, reasonOf, stripeGuardLine, dayKind, barWords, DIP_DAYS, UNREAD };
