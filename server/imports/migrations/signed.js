// server/imports/migrations/signed.js · MIGRATE-1. WHAT IS SIGNED, AND WHETHER IT STILL READS THE SAME.
//
// Signing stores three things: the sheet as it read, its PDF, and a short state for each gift in the migration (its
// amount, day, fund, donor, and whether it still counts). A later read compares the gifts as they stand with the gifts as
// signed, so what changed since is worked out on the page and no write has to remember to raise it. A scheduled gift
// coming due is not a change: nothing was edited.
//
// FIX-83: the sheet compares what was brought over, so an edit, a merge or a deleted gift afterwards is listed under it and
// the sheet stays signed. "Changed since signed" is for the files, the reports or the totals themselves.
//
// The signed copy is never changed, and a person may ask to be erased after it is signed. So it names no donor: a top
// donor is written by their number in the old system. Their names are on the screen, where an erasure reaches them.
"use strict";
const crypto = require("crypto");
const { storedGiftType } = require("../../money/giftTypeStored");

const sha = s => crypto.createHash("sha256").update(s).digest("hex");

const typeNow = g => g.type.trim().toLowerCase();
const stateOf = (g, type) => sha([g.cents, g.day || "", g.fund_id || "", g.donor_id, type, g.live ? 1 : 0, g.full_refund ? 1 : 0].join("|")).slice(0, 10);
function giftState(L, typeOf = typeNow) {
  const mine = new Set(L.runs.map(r => r.id)), out = {};
  for (const g of L.ledger.gifts) if (mine.has(g.import_id)) out[g.id] = stateOf(g, typeOf(g));
  return out;
}
// FIX-130: a check signed while every door typed it "cash" and since typed by its method (scripts/ops/money3-card-type-repair.js)
// is the gift she signed. Nobody edited it and no money moved, so each gift is read with the type it was signed with.
const typeAsSigned = g => (typeNow(g) !== "cash" && storedGiftType("cash", g.payment_method) === typeNow(g) ? "cash" : typeNow(g));
function stateSince(sig, L) {
  const was = new Map(JSON.parse(sig.gift_state)), is = giftState(L), then = giftState(L, typeAsSigned);
  for (const id of Object.keys(is)) if (then[id] === was.get(id)) is[id] = then[id];
  return is;
}
const stateText = st => JSON.stringify(Object.keys(st).sort().map(k => [k, st[k]]));
// What she is about to sign: every gift, every file, every report and what it is taken to count.
const filesAndReports = L => JSON.stringify([L.runs.map(r => r.id).sort(), L.reports.map(r => [r.id, r.total, r.counts])]);
const stateKey = (L, state = giftState(L)) => sha(stateText(state) + filesAndReports(L));

// FIX-83. The files on the move and the reports beside it are the ones she signed (what happened to the gifts is not asked here).
const sameFiles = (sig, L) => sha(sig.gift_state + filesAndReports(L)) === sig.state_key;
// Signed before FIX-83, by gifts as they stood that day, and it still reads exactly as signed: it is read that way, untouched.
const readsAsSignedBefore = L => { const sig = L.signatures[0]; return !!sig && sig.as_brought !== true && sig.state_key === stateKey(L, stateSince(sig, L)); };
// The signed copy's totals are the totals the sheet has now.
function sameTotals(sig, sheet) {
  const of = secs => JSON.stringify(((secs || []).find(s => s.key === "totals") || { lines: [] }).lines.map(l => [l.key, l.old, l.steward, l.unexplained]));
  return of(sig.signed_sections) === of(sheet.sections);
}
// What she read: the lines, the files and the reports. A gift edited while she reads moves none of them, so she can still sign.
// The top donors are left out: two people merged while she reads puts their two lines on one, and no total moves.
const readKey = (L, sheet) => sha(JSON.stringify(sheet.sections.filter(s => s.key !== "donors").map(s => s.lines.map(l => [l.key, l.old, l.steward, l.unexplained, l.wrong || null]))) + filesAndReports(L));

// The gifts that differ from a signature: { edited, removed, added } as ids.
function changedSince(sig, L) {
  const was = new Map(JSON.parse(sig.gift_state)), is = stateSince(sig, L), out = { edited: [], removed: [], added: [] };
  for (const [id, h] of was) { if (!(id in is)) out.removed.push(id); else if (is[id] !== h) out.edited.push(id); }
  for (const id of Object.keys(is)) if (!was.has(id)) out.added.push(id);
  return out;
}
const anyChange = c => c.edited.length + c.removed.length + c.added.length > 0;

// The sheet without a donor's name in it.
function forPaper(sheet) {
  const sections = sheet.sections.map(s => ({ ...s, lines: s.lines.map(l => {
    const { sources, donorId, ...x } = l;
    if (s.key !== "donors") return x;
    return { ...x, key: `donor:${l.rank}`, label: l.oldIds && l.oldIds.length ? `Donor ${l.oldIds.join(" and ")} in ${sheet.systemLabel}` : `Donor ranked ${l.rank} (no number in your file)` };
  }) }));
  // FIX-77: the lines not signed, by the copy's own labels (a donor by their old number, never their name)
  const notSigned = sections.flatMap(s => s.lines.filter(l => l.sign && !l.sign.ok).map(l => ({ key: l.key, label: l.label, why: l.sign.why, fix: l.sign.fix })));
  return { ...sheet, reports: sheet.reports, hint: null, sections, notSigned };
}

module.exports = { sameFiles, readsAsSignedBefore, sameTotals, readKey, giftState, stateText, stateKey, changedSince, anyChange, forPaper, sha };
