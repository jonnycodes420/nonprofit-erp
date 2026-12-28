// server/onboard/sheetVerify.js · ONBOARD-1. THE FILE'S OWN FIGURES, FROM THE
// SPREADSHEET READER'S PLAN, taken inside the import's transaction and stored
// on the run (summary_json.verifyFile). Never recomputed: the file is gone.
//
// The money equation is the reader's own (FIX-52: rows in the file = gifts +
// pledges + set aside), so the Verify page can say where every dollar went:
//   file = gift rows + pledges + set-aside rows
//   (the Verify page's "Your file" leaves out pledges not yet given and split totals, which are not money: verify.js isNotMoney)
//   held = gifts written (gift rows + paid first years of pledges)
//   file - held = set aside (by reason, by line) + already in Steward (by line)
//                 + pledged and not yet given
"use strict";

const centsOf = (rows, key = "cents") => rows.reduce((n, r) => n + (r[key] || 0), 0);

function fileFacts({ u, personId, dupLines, duplicateCents, pledgeCents, installmentCents, already = null, pick = 10, random = Math.random }) {
  const giftRows = u.gifts.filter(g => g.kind !== "installment");
  const allGifts = u.gifts;
  const asideCents = centsOf(u.aside);
  const fileCents = centsOf(giftRows) + centsOf(u.pledges, "pledgeCents") + asideCents;
  const fileGiftCents = centsOf(allGifts);
  const byYear = new Map(), byFund = new Map(), byPerson = new Map();
  const refunded = new Set(allGifts.filter(g => g.kind === "refund" && g.full && g.refundOf).map(g => g.refundOf));   // FIX-61: which gift each full refund took back
  for (const g of allGifts) {
    const y = g.date ? Number(String(g.date).slice(0, 4)) : null;
    if (y) byYear.set(y, (byYear.get(y) || 0) + g.cents);
    const fname = String(g.fund || "").trim() || "(no fund named)";
    const f = byFund.get(fname.toLowerCase()) || { name: fname, cents: 0, gifts: 0 };
    f.cents += g.cents; f.gifts++; byFund.set(fname.toLowerCase(), f);
    const id = personId.get(g.personKey);
    if (!id) continue;
    if (!byPerson.has(id)) byPerson.set(id, []);
    byPerson.get(id).push({ date: g.date || null, cents: g.cents, fund: g.fund || null, line: g.line, refunded: refunded.has(g.rowId) });
  }
  const names = new Map(u.people.map(p => [personId.get(p.key), p.name || p.email || ""]));
  const ids = [...byPerson.keys()];
  for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
  // The gaps, each one the rows that make it up.
  const reasons = new Map();
  for (const a of u.aside) {
    const r = reasons.get(a.reason) || { reason: a.reason, rows: 0, cents: 0, lines: [] };
    r.rows++; r.cents += a.cents || 0; if (r.lines.length < 50) r.lines.push(a.line); if (a.splitTotal) r.notMoney = true; reasons.set(a.reason, r);
  }
  const gaps = [...reasons.values()].map(r => ({ bucket: "set aside", reason: r.reason, words: r.notMoney ? `${r.reason}, the total of a split gift whose parts are counted on their own rows` : r.reason, rows: r.rows, cents: r.cents, lines: r.lines, ...(r.notMoney ? { notMoney: true } : {}) }));
  // FIX-61: a pledge already in Steward is still a promise, not money; a gift already there is in Steward, so only what its
  // amount has changed by since stands between the two sides (alreadyHeld.js). An older run stored them as one gap.
  const isDup = x => dupLines && dupLines.has(require("../../shared/importRowKind.js").lineKey(x));
  const dupPledges = u.pledges.filter(isDup), dupPaid = centsOf(allGifts.filter(g => isDup(g) && g.kind === "installment"));
  const dupPledgeCents = centsOf(dupPledges, "pledgeCents") - dupPaid;
  if (dupPledges.length && dupPledgeCents) gaps.push({ bucket: "pledged", reason: "pledged_already", words: "pledged and not yet given, and already in Steward", notMoney: true,
    rows: dupPledges.length, cents: dupPledgeCents, lines: dupPledges.slice(0, 50).map(p => p.line) });
  const dupGifts = allGifts.filter(isDup), moved = centsOf(dupGifts) - (already ? already.cents : 0);
  if (dupGifts.length && moved) gaps.push({ bucket: already ? "changed in Steward since" : "already in Steward", reason: "duplicate", words: already ? "already in Steward, where an amount has been changed since" : "already in Steward",
    rows: dupGifts.length, cents: moved, lines: dupGifts.slice(0, 50).map(g => g.line) });
  const pledgedOpen = Math.max(0, pledgeCents - installmentCents);
  if (pledgedOpen) gaps.push({ bucket: "pledged", reason: "pledged_not_given", words: "pledged and not yet given (a promise, not a gift)",
    rows: u.pledges.length - dupPledges.length, cents: pledgedOpen, lines: u.pledges.filter(p => !isDup(p)).slice(0, 50).map(p => p.line) });
  return {
    source: "sheet",
    fileCents, fileGiftCents,
    people: u.people.length, gifts: allGifts.length,
    byYear: [...byYear.entries()].sort((a, b) => b[0] - a[0]).map(([year, cents]) => ({ year, cents })),
    byFund: [...byFund.values()],
    gaps, ...(already ? { already } : {}),
    spot: ids.slice(0, pick).map(id => ({ key: id, byId: true, name: names.get(id) || "", rows: byPerson.get(id).slice(0, 200) })),
  };
}

module.exports = { fileFacts };
