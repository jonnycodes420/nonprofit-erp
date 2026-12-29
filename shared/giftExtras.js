// shared/giftExtras.js · IMPORT-12 item 4. WHAT THE OLD SYSTEM KNEW ABOUT A
// GIFT SURVIVES THE MOVE.
//
// Every system our prospects run writes more on a gift row than an amount and a
// date: who else is credited (a soft credit), whom it honors (a tribute),
// whether the donor asked not to be named, whether it is one of a monthly
// series, which pledge it pays, and whether it was refunded. Before this the
// one reader set every refund aside (so Steward held more than the file) and
// kept the rest as notes. Here each becomes what Steward already has a home for:
//   · a refund is a negative row against its gift (gifts.refund_of, MONEY-4),
//     so totals net it out exactly as "Record a refund" does;
//   · a soft credit is a gift_soft_credits row, never money (creditTypes.js):
//     it is in nobody's lifetime;
//   · a tribute is the gift's tribute_type and tribute_name;
//   · anonymous is gifts.anonymous;
//   · a pledge payment is a gift on its pledge (pledge_id), the pledge recalculated.
// Pure: no DB, no clock. The reader (sheetRead.js) calls `extrasOf` per gift
// row and `settleRefunds` once; the commit (routes/sheetImport.js) writes them.
"use strict";
import { ANON_YES } from "./anonymousWords.js";

const s = v => (v == null ? "" : String(v)).replace(/\s+/g, " ").trim();

// FIX-210: a time in UTC gives a row the organization's day (`date`, sheetRead/moments.js). When the file writes another one
// it stays beside it, `fileDay`: gifts from before this build are saved on it (server/imports/knownGifts.js).
export const writtenDay = x => (x.fileDay && x.fileDay !== x.date ? { fileDay: x.fileDay } : {});
const firstDay = x => (x.fileDay && x.fileDay < x.date ? x.fileDay : x.date), lastDay = x => (x.fileDay && x.fileDay > x.date ? x.fileDay : x.date);

// FIX-257: HOW A FILE SAYS A GIFT IS ANONYMOUS, in one place. The heading is still matched whole, once a closing "?" or
// "(Y/N)" is off it (anonymousHeading). "Not Anonymous" and "Show Name" say the opposite, and are never on this list.
// Notes from before are read by the same yes words (shared/numbers/anonymousGifts.js).
const ANON_HEADINGS = ["anonymous", "is anonymous", "isanonymous", "anonymous gift", "anonymous type", "anonymous donation", "anonymous donor", "anonymous contribution",
  "anonymous giving", "anonymous flag", "anonymous to public", "anonymously", "anonymity", "gift is anonymous", "donation is anonymous", "donor is anonymous",
  "make donation anonymous", "make gift anonymous", "make anonymous", "make this gift anonymous", "make this donation anonymous", "make my gift anonymous", "make my donation anonymous",
  "give anonymously", "gave anonymously", "given anonymously", "donate anonymously", "donated anonymously", "list anonymously", "listed anonymously", "list as anonymous",
  "listed as anonymous", "display as anonymous", "show as anonymous", "appear as anonymous", "keep anonymous", "keep gift anonymous", "stay anonymous", "remain anonymous",
  "wants to be anonymous", "donor wants to be anonymous", "wishes to remain anonymous", "donor wishes to remain anonymous", "hide name", "hide my name", "hide donor name"];
const ANON_SET = new Set(ANON_HEADINGS);
export const anonymousHeading = h => ANON_SET.has(s(h).toLowerCase().replace(/_+/g, " ").replace(/(\s*(\?|\((y|yes)\s*\/\s*(n|no)\)))+$/, "").replace(/\s+/g, " ").trim());

// The roles a column may take, by its whole header (the imports rule: matched
// whole, never by substring). Each system's own spelling is here.
export const GIFT_EXTRA_HEADER_ROLES = [
  ["softCredit", ["soft credit", "soft credits", "soft credit name", "soft credit name(s)", "soft credit names", "soft credit contact", "soft credit account number",
    "soft credit to", "soft credited to", "soft credit donor"]],
  // FIX-66 item 3: the credited person's email, so the credit lands on the person Steward already has (never a custom field on the giver)
  ["softCreditEmail", ["soft credit email", "soft credit e-mail", "soft credit email address", "soft credit contact email", "soft credited email", "soft credit to email"]],
  ["tributeName", ["honoree", "honoree name", "tribute", "tribute name", "tribute hon./mem. name", "in memory/honor of", "in honor of", "in memory of", "in honor/memory of", "tribute honoree"]],
  ["tributeLast", ["tribute last name", "honoree last name"]],
  ["tributeType", ["tribute type", "tribute dedication", "memory/honor", "honor/memory", "memory honor", "memory_honor"]],
  ["anonymous", ANON_HEADINGS],
  ["pledgeLink", ["plink", "pledge id", "pledge transaction number", "pledge number", "parent pledge id"]],
  ["giftLink", ["glink", "parent gift id", "linked gift id", "soft credit of gift",
    // FIX-76 item 4: a soft-credit row names the hard gift it credits by that gift's ID, however the export spells it
    "original gift id", "hard credit gift id", "hard gift id", "credited gift id", "gift id credited", "soft credit gift id", "related gift id"]],
  // FIX-76 item 4: or by whose gift it is (with its date and amount): "Hard Credit Donor: Hale Foundation"
  ["hardDonor", ["hard credit donor", "hard credit name", "hard credit", "hard credit to", "hard credit constituent", "hard credit account",
    "hard credit email", "original donor", "gift from", "credited gift donor"]],
  ["refunded", ["is refunded", "refunded"]],
  ["refundDate", ["refund date"]],
  ["refundAmount", ["amount refunded", "refunded amount", "refund amount"]],   // FIX-112
  ["recurring", ["recurring donation", "recurring", "is recurring", "recurring gift", "monthly"]],
];
export const GIFT_EXTRA_ROLE_LABELS = {
  softCredit: "Soft credit (who else is credited)", softCreditEmail: "Soft credit: their email", tributeName: "Tribute: in honor or memory of", tributeLast: "Tribute: the honoree's last name", tributeType: "Tribute type",
  anonymous: "Anonymous gift", pledgeLink: "Pledge this pays", giftLink: "The gift this row credits", hardDonor: "Whose gift this row credits", refunded: "Refunded (yes or no)",
  refundDate: "Refund date", refundAmount: "Amount given back", recurring: "Part of a recurring series",
};
export const GIFT_EXTRA_ROLES = new Set(Object.keys(GIFT_EXTRA_ROLE_LABELS));

const YES = new RegExp(`^(${ANON_YES.join("|")})$`, "i");
const NO = /^(n|no|false|f|0|not anonymous|none)$/i;
const yes = v => YES.test(s(v));

// FIX-257: a row's anonymous cells (a file can have two such columns). One clear yes marks the gift. A cell that is neither a
// yes nor a no marks nothing and is kept in words, under its own heading. `said`: the yes in words, for a promise, which has no mark.
export function anonymousCells(cells) {
  const at = c => `${s(c.header) || "Anonymous"}: ${s(c.value)}`, filled = cells.filter(c => s(c.value));
  return { yes: filled.some(c => yes(c.value)), said: filled.filter(c => yes(c.value)).map(at), unclear: filled.filter(c => !yes(c.value) && !NO.test(s(c.value))).map(at) };
}

// "In Memory Of", "Memorial", "M", "IMO" → memory (the word every reader asks for: tributeWords.js tributeKind); "In Honor Of", "Honor", "H", "IHO" → honor.
// `head`: with no type on the row, a column called "In Memory Of" says it (FIX-92: it was read as an honor).
export function tributeTypeOf(raw, nameRaw = "", head = "") {
  const t = s(raw).toLowerCase(), n = s(nameRaw);
  if (/^(m|imo|memorial|in memory( of)?|memory)$/.test(t) || /^(imo|in memory of)\b/i.test(n)) return "memory";
  if (/^(h|iho|honor|honour|in honor( of)?|in honour( of)?|honorary)$/.test(t) || /^(iho|in hono(u)?r of)\b/i.test(n)) return "honor";
  if (!t && n && /memor/i.test(head) && !/hono/i.test(head)) return "memory";
  return t ? "honor" : (n ? "honor" : null);
}
const tributeNameOf = raw => s(raw).replace(/^(imo|iho|in memory of|in hono(u)?r of)\s+/i, "") || null;

// One gift row's extras, from its cells by role. get(role) → the raw cell.
export function extrasOf(get, has, headOf = () => "") {
  const out = {};
  if (has("softCredit")) { const v = s(get("softCredit")); if (v) out.softCredit = v.split(/\s*;\s*/).filter(Boolean); }
  // FIX-66 item 3: one email per credited name, in the same order ("a@x.org; b@y.org")
  if (has("softCreditEmail")) { const v = s(get("softCreditEmail")).toLowerCase(); if (v) out.softCreditEmail = v.split(/\s*[;,]\s*/).map(e => (/@/.test(e) ? e : ""));
    if (!out.softCredit && (out.softCreditEmail || []).some(Boolean)) out.softCredit = out.softCreditEmail = out.softCreditEmail.filter(Boolean); }
  const tn = [has("tributeName") ? s(get("tributeName")) : "", has("tributeLast") ? s(get("tributeLast")) : ""].filter(Boolean).join(" ");
  const tt = has("tributeType") ? s(get("tributeType")) : "";
  // DonorPerfect writes the honoree in two cells (GFNAME first, GLNAME last); the reader joins them as one
  if (tn || (tt && !NO.test(tt))) {
    const name = tributeNameOf(tn);
    if (name) out.tribute = { type: tributeTypeOf(tt, tn, s(headOf("tributeName"))), name };
  }
  if (has("anonymous") && yes(get("anonymous"))) out.anonymous = true;
  if (has("pledgeLink")) { const v = s(get("pledgeLink")); if (v) out.pledgeLink = v.toLowerCase(); }
  if (has("giftLink")) { const v = s(get("giftLink")); if (v) out.giftLink = v.toLowerCase(); }
  if (has("refunded") && yes(get("refunded"))) out.refunded = { date: has("refundDate") ? s(get("refundDate")) || null : null };
  if (has("recurring")) { const v = s(get("recurring")); if (v && !NO.test(v)) out.recurring = true; }
  return out;
}

// The reader's two calls per row. A soft-credit row (status) is recognition on
// its own person; a gift row carries its extras, and a refund row (or a gift
// marked refunded) becomes a refund candidate. true: the row is used up.
export function softCreditRow({ t, b, pkey, who, cents, get, normalizeDate }) {
  const on = normalizeDate(get("date"));
  return { sheet: t.sheet, line: b.line, personKey: pkey, who: who.name, cents, date: on.value || null, ...writtenDay({ date: on.value, fileDay: on.fileDay }), giftLink: (get("giftLink") || get("giftId")).toLowerCase() || null,
    hardDonor: s(get("hardDonor")).toLowerCase() || null };   // FIX-76 item 4: whose gift it credits, when the row says   // HONOR-1: a Gift ID on a soft-credit row names the gift it credits
}
// FIX-73 item 5: A ROW THAT CREDITS ITS OWN PERSON IS A SOFT CREDIT, NOT A GIFT. Fleet W220: one row, donor and soft_credit
// the same person, $45, landed as a $45 gift: a credit to the giver was dropped (settleSoftCredits) and the money kept.
// Nobody is soft-credited for their own gift, so a Soft Credit column naming only the row's own person (by name, email
// or ID), or a plain "yes", says the row is the credit. It goes the way a typed soft-credit row goes: onto the gift it
// stands on when there is one, else set aside, never money. A column that also names somebody else is a gift, as before.
const plainName = v => s(v).toLowerCase().replace(/[^\p{L}\p{N}& ]+/gu, " ").replace(/\s+/g, " ").trim();
export function creditsOnlyItself({ get, has, who, ids = [] }) {
  const gx = extrasOf(get, r => (r === "softCredit" || r === "softCreditEmail") && has(r));
  const refs = gx.softCredit || [];
  if (!refs.length) return false;
  if (refs.length === 1 && /^(y|yes|true|x)$/i.test(refs[0])) return true;
  const own = new Set(ids.filter(Boolean).map(x => s(x).toLowerCase())), mail = has("email") ? s(get("email")).toLowerCase() : "", name = plainName(who);
  return refs.every((r, i) => {
    const em = (gx.softCreditEmail || [])[i] || (/@/.test(r) ? r.toLowerCase() : "");
    if (em && mail) return em === mail;
    return (!!name && plainName(r) === name) || own.has(r.toLowerCase());
  });
}
// FIX-112: A PAYMENT PARTLY GIVEN BACK IS THE GIFT WITH A REFUND ON IT, as a live connection records it
// (server/connections/sourceRefunds.js). `cents`: the payment. { back } is what went back; { aside } why it can't be read.
const PARTLY = /^partial(ly)?[ _-]refund(ed)?$/;
export function moneyBack({ get, has, status, cents, centsOf }) {
  const partly = PARTLY.test(s(status).toLowerCase()), v = has("refundAmount") ? centsOf(get("refundAmount")) : null, back = v == null ? 0 : Math.abs(v);
  const word = `marked "${s(get("status"))}" in your file`;
  if (partly && !back) return { aside: `${word}, which doesn't say how much was given back` };
  if (partly && back >= cents) return { aside: `${word}, but it says ${dollars(back)} of ${dollars(cents)} was given back` };
  if (back > cents) return { aside: `the file says ${dollars(back)} was given back of ${dollars(cents)}` };
  return { partly, back };
}
export function takeGiftExtras({ base, isRefund, back = 0, get, has, refundCands, columnCredits, normalizeDate, headOf, creditRole = null, credit = null }) {
  const gx = extrasOf(get, has, headOf);
  const at = { sheet: base.sheet, line: base.line, ...(base.part ? { part: base.part } : {}), personKey: base.personKey, who: base.who };
  if (isRefund) { refundCands.push({ rowId: "rf:" + base.rowId, ...at, cents: base.cents, date: base.date, ...writtenDay(base), ref: s(get("note")) || gx.giftLink || "" }); return true; }
  base.extras = gx;
  if (gx.softCredit) columnCredits.push({ giftRowId: base.rowId, sheet: base.sheet, line: base.line, refs: gx.softCredit, emails: gx.softCreditEmail || [], ...(creditRole ? { role: creditRole } : {}) });
  // FIX-112: the employee whose gift a company matched has a soft credit for the match (docs/decisions/house.md)
  if (credit) columnCredits.push({ giftRowId: base.rowId, sheet: base.sheet, line: base.line, refs: [credit.name], emails: [String(credit.email || "").toLowerCase()] });
  const said = back ? (has("refundDate") ? get("refundDate") : null) : gx.refunded && gx.refunded.date, on = said ? normalizeDate(said) : {};
  const day = on.value ? { date: on.value, ...writtenDay({ date: on.value, fileDay: on.fileDay }) } : { date: base.date, ...writtenDay(base) };
  if (back) refundCands.push({ rowId: "rf:" + base.rowId, of: base.rowId, amountBack: true, ...at, cents: -back, ...day });
  else if (gx.refunded) refundCands.push({ rowId: "rf:" + base.rowId, of: base.rowId, ...at, cents: -base.cents, ...day });
  return false;
}

// A row type that is a soft credit, not money: DonorPerfect's record type S
// and Little Green Light's gift type "Soft Credit". Read as status words.
export const SOFT_CREDIT_STATUS = "soft credit";

// REFUNDS NET OUT. A negative row, or a gift marked refunded, is a refund of a
// gift on the same person: the one it names (a refund's own "Refund of …"
// link, or a gift id), else the latest earlier gift of the same amount, else
// the latest earlier gift at least that large. Each gift is refunded at most
// up to its amount. A refund with no gift to stand against is set aside, as
// before: Steward never writes money that left with nothing it came from.
// candidates: [{ personKey, cents (negative), date, sheet, line, who, of: rowId|null, ref: text }]
export function settleRefunds(candidates, gifts) {
  const byPerson = new Map();
  for (const g of gifts) {
    if (g.kind !== "gift" || !(g.cents > 0)) continue;
    if (!byPerson.has(g.personKey)) byPerson.set(g.personKey, []);
    byPerson.get(g.personKey).push(g);
  }
  const byRow = new Map(gifts.map(g => [g.rowId, g]));
  const byExt = new Map(gifts.filter(g => g.externalId).map(g => [String(g.externalId).toLowerCase(), g]));
  const left = new Map(gifts.map(g => [g.rowId, g.cents]));
  const refunds = [], unmatched = [];
  for (const c of candidates) {
    const want = -c.cents;
    let g = c.of ? byRow.get(c.of) : null;
    if (!g && c.ref) { const m = String(c.ref).match(/\b(\d{4,}|[A-Za-z0-9]{15,18})\b/); if (m) g = byExt.get(m[1].toLowerCase()) || null; if (g && g.personKey !== c.personKey) g = null; }
    if (!g) {
      const mine = (byPerson.get(c.personKey) || []).filter(x => (left.get(x.rowId) || 0) >= want && (!c.date || !x.date || firstDay(x) <= lastDay(c)));
      const later = (a, b) => String(b.date || "").localeCompare(String(a.date || ""));
      g = mine.filter(x => x.cents === want).sort(later)[0] || mine.sort(later)[0] || null;
    }
    if (!g || (left.get(g.rowId) || 0) < want) { unmatched.push(c); continue; }
    left.set(g.rowId, left.get(g.rowId) - want);
    refunds.push({ rowId: c.rowId, sheet: c.sheet, line: c.line, ...(c.part ? { part: c.part } : {}), personKey: g.personKey, who: c.who, cents: c.cents, date: c.date || g.date, ...writtenDay(c.date ? c : g), undated: !(c.date || g.date),
      method: g.method, methodOriginal: g.methodOriginal, fund: g.fund, campaign: g.campaign, externalId: null, note: `Refund of the ${dollars(g.cents)} gift of ${g.date || "no date"}`,
      frequency: "unknown", frequencyOriginal: null, flags: [], kind: "refund", refundOf: g.rowId, full: left.get(g.rowId) === 0, ...(c.amountBack ? { amountBack: true } : {}) });
  }
  return { refunds, unmatched };
}
const dollars = c => "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// SOFT CREDITS FIND THEIR GIFT AND THEIR PERSON. Two shapes:
//   a column on the gift naming who else is credited (Bloomerang, Neon,
//     Salesforce reports): the name or ID is looked up among the file's people;
//   a row of its own (DonorPerfect S, LGL "Soft Credit"): the row's person is
//     credited for the gift its link names (GLINK, Parent Gift ID), else the
//     gift of the same amount on the same day.
// people: the reader's people map values; returns [{ giftRowId, personKey, cents, how }] and the ones it could not place.
export function settleSoftCredits({ columnCredits, rowCredits }, gifts, people) {
  const byExt = new Map(), byName = new Map(), byEmail = new Map();
  // a name as letters and spaces: "Rafferty J. Redfern" is "rafferty j redfern" on both sides
  const nk = v => String(v || "").toLowerCase().replace(/[^a-z0-9& ]+/g, " ").replace(/\s+/g, " ").trim();
  for (const p of people) {
    for (const id of p.ids || [p.externalId].filter(Boolean)) byExt.set(String(id).toLowerCase(), p.key);
    for (const id of p.otherIds || []) byExt.set(String(id).toLowerCase(), p.key);
    if (p.name) { const k = nk(p.name); byName.set(k, byName.has(k) && byName.get(k) !== p.key ? null : p.key); }
    for (const q of p.people || []) if (q && q.name) { const k = nk(q.name); if (!byName.has(k)) byName.set(k, p.key); }
    if (p.email) { const e = String(p.email).toLowerCase(); byEmail.set(e, byEmail.has(e) && byEmail.get(e) !== p.key ? null : p.key); }
  }
  const giftExt = new Map(gifts.filter(g => g.externalId).map(g => [String(g.externalId).toLowerCase(), g]));
  const out = [], unplaced = [];
  const seen = new Set();
  const add = (g, personKey, how, row = null, role = null) => {
    const k = `${g.rowId}|${personKey}`;
    if (seen.has(k) || personKey === g.personKey) return;
    // TYPES-1: a soft-credit ROW keeps its own line, so it is typed once (shared/importRowKind.js typedRows)
    seen.add(k); out.push({ giftRowId: g.rowId, personKey, cents: g.cents, how, ...(role ? { role } : {}), ...(row ? { sheet: row.sheet, line: row.line, fromRow: true } : {}) });
  };
  for (const c of columnCredits) {
    const g = gifts.find(x => x.rowId === c.giftRowId);
    for (const [i, ref] of c.refs.entries()) {
      // FIX-66 item 3: the credited person's email decides first, then an ID, then the name
      const em = (c.emails || [])[i] || (/@/.test(ref) ? ref.toLowerCase() : "");
      const pk = (c.keys || {})[i] || (em && byEmail.get(em)) || byExt.get(ref.toLowerCase()) || byName.get(nk(ref)) || null;
      if (g && pk) add(g, pk, "column", null, c.role); else unplaced.push({ ...c, ref });
    }
  }
  for (const c of rowCredits) {
    let g = c.giftLink ? giftExt.get(c.giftLink) : null;
    // FIX-76 item 4: a row that names whose gift it credits takes that person's gift of that amount on that day
    const theirs = x => !c.hardDonor || String(x.who || "").toLowerCase() === c.hardDonor || String(x.personKey || "").toLowerCase() === c.hardDonor;
    if (!g) g = gifts.find(x => x.kind === "gift" && x.cents === c.cents && x.date === c.date && x.personKey !== c.personKey && theirs(x)) || null;
    if (g) add(g, c.personKey, "row", c); else unplaced.push(c);
  }
  return { credits: out, unplaced };
}

// Everything above, once every row is read (the reader's one call). What
// cannot be placed is said: a refund with no gift is set aside, a soft-credit
// row with no gift is set aside, a soft-credit name nobody in the file has is
// kept on the gift's note.
export function settleGiftExtras({ refundCands, columnCredits, rowCredits, gifts, pledges, people, aside, fmt$ }) {
  const settled = settleRefunds(refundCands, gifts);
  // IMPORT-13: listed by name, and the server looks for the gift among the org's own (server/imports/knownGifts.js)
  for (const c of settled.unmatched) aside.push({ sheet: c.sheet, line: c.line, ...(c.part ? { part: c.part } : {}), who: c.who, cents: c.cents, reason: `a refund with no gift to match (${fmt$(c.cents)})`,
    refundUnmatched: true, personKey: c.personKey, date: c.date || null, ...writtenDay(c), rowId: c.rowId, ref: c.ref || "" });
  const soft = settleSoftCredits({ columnCredits, rowCredits }, gifts, people);
  // HONOR-1: the server looks for its gift among the org's own (server/imports/softCreditsHeld.js), by ID, else date, amount and donor
  for (const c of soft.unplaced.filter(x => !x.giftRowId)) aside.push({ sheet: c.sheet, line: c.line, who: c.who, cents: 0, reason: `a soft credit (${fmt$(c.cents)}) for a gift this file does not have, so recognition with nothing to stand on`,
    softUnplaced: { personKey: c.personKey, cents: c.cents, date: c.date || null, ...writtenDay(c), giftLink: c.giftLink || null, hardDonor: c.hardDonor || null } });
  const byRow = new Map(gifts.map(g => [g.rowId, g]));
  for (const c of soft.unplaced.filter(x => x.giftRowId)) {
    const g = byRow.get(c.giftRowId);
    if (g) g.note = [g.note, `Soft credit in your file: ${c.ref} (not found among this file's people)`].filter(Boolean).join(". ");
  }
  const pledgeOf = linkPledgePayments(gifts, pledges);
  for (const g of gifts) if (pledgeOf.has(g.rowId)) g.pledgeOf = pledgeOf.get(g.rowId);
  return { refunds: settled.refunds, soft };
}

// PLEDGE PAYMENTS APPLY TO THEIR PLEDGE. A gift whose pledge link names a
// pledge in the file (its own ID) pays that pledge; the pledge's open balance
// is what is left. Returns giftRowId → pledgeRowId.
export function linkPledgePayments(gifts, pledges) {
  const byExt = new Map(pledges.filter(p => p.externalId).map(p => [String(p.externalId).toLowerCase(), p]));
  const links = new Map();
  for (const g of gifts) {
    if (!g.extras || !g.extras.pledgeLink) continue;
    const p = byExt.get(g.extras.pledgeLink);
    if (p && p.personKey === g.personKey) links.set(g.rowId, p.rowId);
  }
  return links;
}
