// shared/importHeadline.js · NUMBERS-10 item 6 (W-1127-Finance-02). THE IMPORT'S HEADLINE FOOTS THE FILE.
//
// "A director footing the file to the import still gets a different total without the scheduled-gift
// explanation in the headline." The receipt's footing line (server/imports/footing.js) said "imported
// + scheduled + set aside", but the headline she reads first said only "Imported 749 gifts ($206,375)":
// no rows, nothing set aside, and no word that some of those gifts are dated after today and count on
// their dates. One sentence now, on the preview and on the receipt, from the same rows:
//
//   "1,000 rows: 749 gifts $206,375 in (12 of them scheduled gifts, $13,050, that count on their
//    dates), 251 set aside ($62,050)."
//
// rows  = gifts + already here + pledges + set aside             (every row of the gift sheets)
// cents = gifts + already here + pledges + set aside, to the cent (the file's money)
// A scheduled gift is one of the gifts (it is on file), so it is said inside the gifts, never added.
// Pure, the same in the browser and on the server.

import { receiptOf, alreadyHereLines } from "./importReceipt.js";
import { lineKey } from "./importRowKind.js";

const usd = c => (c < 0 ? "-$" : "$") + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const n = (k, one, many) => `${Number(k).toLocaleString("en-US")} ${k === 1 ? one : many}`;

export function importHeadline({ gifts = 0, giftCents = 0, scheduled = 0, scheduledCents = 0, pledges = 0, pledgeCents = 0,
  already = 0, alreadyCents = 0, aside = 0, asideCents = 0, refunds = 0, refundCents = 0, softCredits = 0, peopleOnly = 0, monthly = 0, two = 0, asking = 0, askingCents = 0, done = false } = {}) {
  // TYPES-1: every row of the file, from the one receipt (shared/importReceipt.js): a refund, a soft credit and a
  // person-only row are rows too, so the headline's count is the receipt's. A soft credit is never in the money.
  const rows = gifts + already + pledges + aside + refunds + softCredits + peopleOnly + monthly + asking - two;   // FIX-112: a line with a gift and its match is one row
  const cents = giftCents + alreadyCents + pledgeCents + asideCents + refundCents + askingCents;
  if (!rows) return null;
  // IMPORT-13: a list of people with a total line set aside has no gift rows to foot ("1 row: 0 gifts $0 in")
  if (!gifts && !already && !pledges && !asideCents && !asking) return null;
  const parts = [];
  const verb = done ? "in" : "to bring in";
  if (gifts || !pledges) parts.push(`${n(gifts, "gift", "gifts")} ${usd(giftCents)} ${verb}`
    + (scheduled ? ` (${scheduled === gifts ? (scheduled === 1 ? "it is a scheduled gift" : `all ${scheduled.toLocaleString("en-US")} are scheduled gifts`) : `${scheduled.toLocaleString("en-US")} of them ${scheduled === 1 ? "a scheduled gift" : "scheduled gifts"}`}, ${usd(scheduledCents)}, that ${scheduled === 1 ? "counts on its date" : "count on their dates"})` : ""));
  if (refunds) parts.push(`${n(refunds, "refund", "refunds")} ${usd(refundCents)} against ${refunds === 1 ? "its gift" : "their gifts"}`);
  if (pledges) parts.push(`${n(pledges, "pledge", "pledges")} ${usd(pledgeCents)} promised`);
  if (softCredits) parts.push(`${n(softCredits, "soft credit", "soft credits")} (recognition, not money)`);
  if (monthly) parts.push(`${n(monthly, "row", "rows")} of what people give each month (not gifts)`);
  if (peopleOnly) parts.push(`${peopleOnly.toLocaleString("en-US")} ${peopleOnly === 1 ? "person" : "people"} with no gift`);
  if (already) parts.push(`${already.toLocaleString("en-US")} already here (${usd(alreadyCents)})`);
  if (asking) parts.push(`${asking.toLocaleString("en-US")} waiting for your answer (${usd(askingCents)})`);   // FIX-268
  parts.push(`${aside.toLocaleString("en-US")} set aside${asideCents ? ` (${usd(asideCents)})` : ""}`);
  return { rows, cents, gifts, giftCents, scheduled, scheduledCents, pledges, pledgeCents, already, alreadyCents, aside, asideCents, refunds, refundCents, softCredits, peopleOnly, monthly, ...(two ? { two } : {}),
    sentence: `${n(rows, "row", "rows")}${two ? `, ${two.toLocaleString("en-US")} of them ${two === 1 ? "a gift and its match" : "with a gift and its match"}` : ""}: ${parts.join(", ")}.` };
}

// The preview's figures, from what the reader decided (`u` of shared/sheetRead.js understand()).
// A first payment on a pledge rides on its pledge's row, so it is in the pledge, not a gift row.
export function previewHeadline(u, { already, scheduled, done = false } = {}) {
  if (!u) return null;
  return importHeadline(headlineArgs(u, { already, scheduled, done }));
}
// TYPES-1: the headline's figures are the receipt's parts (shared/importReceipt.js), on the preview and after the commit.
// A first payment on a pledge rides on its pledge's row, so it is in the pledge, not a gift row.
export function headlineArgs(u, { already = alreadyHereLines(u), scheduled = null, done = false } = {}) {
  const r = receiptOf(u, { already });
  const fut = new Set((((u.rowChecks || {}).future || {}).rows || []).map(x => `${x.sheet}:${x.line}`));
  const sched = scheduled || (() => { const g = (u.gifts || []).filter(x => x.kind !== "installment" && fut.has(`${x.sheet}:${x.line}`) && !already.has(lineKey(x)));
    return { n: g.length, cents: g.reduce((a, x) => a + (x.cents || 0), 0) }; })();
  const pledgeCents = (u.pledges || []).filter(p => !already.has(`${p.sheet}:${p.line}`)).reduce((a, p) => a + (p.pledgeCents || 0), 0);
  const asks = (u.aside || []).filter(a => a.asks);
  let askingCents = 0;
  for (const a of asks) askingCents += a.cents || 0;
  return { done, ...(asks.length ? { asking: asks.length, askingCents } : {}), gifts: r.parts.gift + r.parts.pledge_payment, giftCents: r.cents.gift + r.cents.pledge_payment,
    scheduled: sched.n, scheduledCents: sched.cents, pledges: r.parts.pledge, pledgeCents,
    refunds: r.parts.refund, refundCents: r.cents.refund, softCredits: r.parts.soft_credit, peopleOnly: r.parts.person, monthly: r.parts.monthly,
    already: r.parts.already, alreadyCents: r.cents.already, aside: r.parts.aside - asks.length, asideCents: r.cents.aside - askingCents, two: r.two || 0 };
}
