// server/imports/lateDays.js · FIX-212. GIFTS ALREADY HERE, A DAY LATE.
//
// A file that writes the time of each gift in UTC put an evening gift on the next day until FIX-210, and that import saved it so.
// The same file again shows which: knownGifts.js leaves each in u.late, with the day it was really paid. Here they are listed, those
// a receipt or statement has gone out for first. Nothing is suggested and nothing waits for it. A gift moves only when a
// person presses the button and then Import (server/donors/moveGift.js), only the gifts they were shown, and the import's Undo puts them back.
// Nothing here sends, voids or makes a paper.
"use strict";
const { formatCents: usd } = require("../money/cents");
const { formatCivil, orgDayOf } = require("../../shared/numbers/orgTime");
const { orgRow } = require("../core/orgRow"), FACTS = require("../core/savedGiftFacts");
const wholeCents = v => parseInt(v, 10);   // text from Postgres
const SHOW = 50, BOOKS = { quickbooks: "QuickBooks", xero: "Xero" };
const n = (k, one, many) => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;
const changedSentence = (who, cents, verb = "moved") => `${who ? `${who}'s ${usd(Math.abs(cents))}` : `A ${usd(Math.abs(cents))}`} ${cents < 0 ? "refund" : "gift"} was changed while you were here, so it wasn't ${verb}.`;

// What has gone out for these gifts -> Map(giftId -> [{ kind, text, ... }]). `years`: the two years a move is between, or none.
async function papersOf(query, orgId, gifts) {
  const { org } = await orgRow(query, orgId), on = v => formatCivil(orgDayOf(v, org));
  const { sent: rec, books: sent } = await FACTS.papers(query, orgId, gifts);
  const byGift = new Map(), byDonor = new Map(), byHousehold = new Map(), books = new Map(), put = (m, k, v) => (m.has(k) ? m.get(k).push(v) : m.set(k, [v]));
  for (const r of rec) put(r.type === "gift" ? byGift : r.type === "year_end" ? byDonor : byHousehold, r.type === "gift" ? r.gift_id : r.type === "year_end" ? r.donor_id : r.household_id, r);
  for (const b of sent) put(books, b.gift_id, b);
  const went = r => (r.sent_at ? `sent ${on(r.sent_at)}` : `mailed ${on(r.mailed_at)}`);
  return new Map(gifts.map(g => [g.id, [
    ...(byGift.get(g.id) || []).map(r => ({ kind: "receipt", id: r.id, number: r.receipt_number, text: `Receipt ${r.receipt_number} ${went(r)}` })),
    ...[...(byDonor.get(g.donor_id) || []), ...(byHousehold.get(g.household_id) || [])].filter(r => g.years.includes(String(r.tax_year)))
      .map(r => ({ kind: "statement", id: r.id, year: r.tax_year, text: `${r.tax_year} ${r.type === "household_year_end" ? "household " : ""}statement ${went(r)}` })),
    ...(books.get(g.id) || []).map(b => ({ kind: "books", text: `Sent to ${BOOKS[b.vendor] || b.vendor} ${on(b.synced_at)}. Steward won't change it there.` })),
  ]]));
}

async function ask({ query }, { orgId, u, answers = {}, privacy = {} }) {
  const late = [...new Map((u.late || []).map(x => [x.giftId, x])).values()], unsure = u.lateUnsure || [];
  delete u.late; delete u.lateUnsure;
  const held = (await FACTS.withGivers(query, orgId, late.map(x => x.giftId))).filter(h => !h.deleted_at && !h.stripe_payment_id && !(privacy.on && h.is_client));
  const from = new Map(late.map(x => [x.giftId, x.g])), year = d => String(d).slice(0, 4), seen = new Set();
  const gifts = held.map(h => { const g = from.get(h.id), to = g.paidDay; return { ...h, cents: wholeCents(h.cents), g, to, years: year(h.date) === year(to) ? [] : [year(h.date), year(to)] }; }).filter(h => h.date !== h.to);
  const papers = gifts.length ? await papersOf(query, orgId, gifts) : new Map(), gone = r => r.papers.filter(p => p.kind !== "books").length;
  const rows = gifts.map(h => ({ giftId: h.id, donorId: h.donor_id, who: h.name, cents: h.cents, from: h.date, to: h.to, refund: h.cents < 0, sheet: h.g.sheet, line: h.g.line, papers: papers.get(h.id),
    day: `Saved as ${formatCivil(h.date)}. It was ${formatCivil(h.to)}.`, now: `Now ${formatCivil(h.to)}.` })).sort((a, b) => !!gone(b) - !!gone(a) || a.line - b.line);
  const shown = new Set(Array.isArray(answers.lateGifts) ? answers.lateGifts : rows.map(r => r.giftId)), fix = answers.lateDays === "fix", k = rows.length, sent = rows.filter(gone).length, late1 = rows.every(r => r.from > r.to);
  if (k) u.questions.push({ id: "lateDays", kind: "lateDays", optional: true, answer: fix || answers.lateDays === "leave" ? answers.lateDays : null, chosen: fix || answers.lateDays === "leave", count: k, sent, rows: rows.slice(0, SHOW), more: Math.max(0, k - SHOW), giftIds: rows.map(r => r.giftId),
    text: `${n(k, "gift", "gifts")} already in Steward ${k === 1 ? "is" : "are"} dated ${late1 ? "a day late" : "on the wrong day"}.`,
    hint: `This file has the time of each gift. ${late1 ? (k === 1 ? "This one was made in the evening where you are, and an earlier import saved it on the next day." : "These were made in the evening where you are, and an earlier import saved them on the next day.") : `An earlier import saved ${k === 1 ? "this one" : "these"} on the day it was somewhere else.`}`,
    sentHead: sent ? `A receipt or statement has already gone out for ${sent === 1 ? "this one" : `these ${sent.toLocaleString("en-US")}`}` : null,
    restHead: sent && sent < k ? (rows.some(r => !gone(r) && r.papers.length) ? "No receipt or statement has gone out for the rest" : "Nothing has gone out for the rest") : null,
    foot: `Moving a gift sends nothing. ${sent ? "A receipt already sent keeps the day printed on it until you reissue it, and a statement stays as it was until you make it again. " : ""}Undo on this import puts every gift back.`,
    options: [{ key: "fix", label: k === 1 ? "Put it on the right day" : `Put ${k.toLocaleString("en-US")} on the right day` }, { key: "leave", label: k === 1 ? "Leave it as it is" : "Leave as they are" }] });
  if (unsure.length) {
    const m = unsure.length, also = k ? `${m.toLocaleString("en-US")} more` : n(m, "gift", "gifts");
    u.lateUnsure = { count: m, sentence: `${also} may be a day late, and Steward can't tell which gift ${m === 1 ? "it is. Check it by hand." : "is which. Check them by hand."}`, more: Math.max(0, m - SHOW),
      rows: unsure.slice(0, SHOW).map(({ g, donorId }) => ({ donorId, who: g.who, cents: g.cents, sheet: g.sheet, line: g.line, day: `Row ${g.line}: the file says ${formatCivil(g.paidDay)}.` })) };
  }
  u.moveCount = 0; u.notMoved = [];
  if (!fix) return;
  for (const r of rows) seen.add(r.giftId);
  const go = rows.filter(r => shown.has(r.giftId)), lost = [...shown].filter(id => !seen.has(id)).slice(0, 5000);
  u.moveCount = go.length; u.moveRows = go;
  u.giftUpdates = [...(u.giftUpdates || []), ...go.map(r => ({ giftId: r.giftId, donorId: r.donorId, sheet: r.sheet, line: r.line, day: true, before: { cents: r.cents, date: r.from }, after: { cents: r.cents, date: r.to } }))];
  if (lost.length) u.notMoved = (await FACTS.withGivers(query, orgId, lost)).map(g => changedSentence(privacy.on && g.is_client ? null : g.name, wholeCents(g.cents)));
}

// After the write: what the end of the import says about the days it moved.
function done(u, { done: made, kept }) {
  const did = new Set(made.filter(x => x.day).map(x => x.giftId)), rows = (u.moveRows || []).filter(r => did.has(r.giftId)), k = rows.length;
  const not = [...(u.notMoved || []), ...kept.map(x => (x.why === "gone" || x.why === "changed" ? changedSentence(x.who, x.cents, x.move.day ? "moved" : "updated") : `${x.who}'s ${usd(x.cents)} gift wasn't updated. ${x.why}`))];
  if (!k && !not.length) return null;
  return { count: k, sentence: k ? `${n(k, "gift is", "gifts are")} now on the right day.` : null, rows: rows.slice(0, SHOW), more: Math.max(0, k - SHOW), notMoved: not.slice(0, SHOW), moreNot: Math.max(0, not.length - SHOW) };
}
const buttonWords = u => (u.moveCount ? ` · ${n(u.moveCount, "gift", "gifts")} put on the right day` : "");
// What an Undo says of the gifts it left: somebody changed them since.
function keptSaid(kept) {
  if (!kept.length) return "";
  const l = kept.slice(0, 5).map(x => `${x.who ? `${x.who}'s ` : ""}${usd(x.cents)} gift`), more = kept.length - l.length;
  return ` ${n(kept.length, "gift was", "gifts were")} changed since, so ${kept.length === 1 ? "it stays as it is" : "they stay as they are"}: ${l.join(", ")}${more ? ` and ${more.toLocaleString("en-US")} more` : ""}.`;
}

module.exports = { ask, done, buttonWords, keptSaid };
