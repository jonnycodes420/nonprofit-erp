// shared/numbers/deductibleElsewhere.js · FIX-180. WHOSE TAX RECEIPT IS IT?
//
// Steward claims a deduction only when the tax receipt is this organization's to give. Three kinds of gift are not: money
// straight from an IRA is usually left out of the giver's income already, so it can't be deducted as well; a donor-advised
// fund gave its own receipt when the money went into the fund; and a workplace giving program gives its own. Such a gift
// stays on the statement, the receipt and the letter at the amount given, counts $0 of deductible even when an amount is
// stored on it, and says why in the words below.
//
//   deductibleElsewhere(gift) -> "ira" | "daf" | "work" | null   first match wins:
//     1 the key an importer gave it: "benevity:..." is a workplace report, "grant:..." a fund's. It is the gift's own id
//       (external_id), or, on a gift typed by hand that somebody answered "Same gift" for, one more it is known by
//       (also_external_ids, "file:benevity:...")
//     2 its type: daf, ira, qcd
//     3 its payment method, by whole word
//     4 the file's own method, kept in the notes by the importer ("Method in your file: IRA QCD")
//   Never from gift_type (it holds a person named Ira) and never from what somebody wrote in the notes.
//
// A row read without one of the five columns is refused: answering "nothing" for it would call the gift deductible again.
"use strict";

const NEEDS = ["type", "payment_method", "notes", "external_id", "also_external_ids"];
const plain = v => String(v == null ? "" : v).toLowerCase().replace(/\./g, "").replace(/[_\-\u2010-\u2015]+/g, " ").replace(/\s+/g, " ").trim();
const IRA = /\b(qcd|ira|rmd)s?\b|\bqualified charitable dist|\bretirement dist|\bindividual retirement\b/, DAF = /\b(dafs?|dafpay)\b|\bdonor advis(ed|or)\b/;
const TYPES = { daf: "daf", ira: "ira", qcd: "ira" };
// The importer writes it as its own sentence, after any note the row had.
const IN_FILE = /(?:^|\. |\n)Method in your file: (.+?)(?=\. |\n|$)/;

const ofMethod = words => { const w = plain(words); return IRA.test(w) ? "ira" : DAF.test(w) ? "daf" : null; };

function deductibleElsewhere(g) {
  for (const k of NEEDS) if (!g || g[k] === undefined) throw new Error(`deductibleElsewhere: the gift was read without ${k}, so nobody can say whose tax receipt it is`);
  const also = typeof g.also_external_ids === "string" ? JSON.parse(g.also_external_ids) : g.also_external_ids;
  for (const k of [g.external_id, ...(Array.isArray(also) ? also : [])]) {
    const key = String(k || "").replace(/^file:/, "");
    if (key.startsWith("benevity:")) return "work";
    if (key.startsWith("grant:")) return "daf";
  }
  const file = IN_FILE.exec(String(g.notes || ""));
  return TYPES[plain(g.type)] || ofMethod(g.payment_method) || (file ? ofMethod(file[1]) : null);
}

// ── the words, approved by Jonathan 2026-12-28 ──
const CAME = { ira: "came straight from an IRA", daf: "came from a donor-advised fund", work: "came through a workplace giving program" };
const WHY = {
  ira: "money given straight from an IRA is usually left out of your taxable income already, and the same gift can't also be deducted",
  daf: "the tax receipt comes from the organization that runs the fund",
  work: "the tax receipt comes from the organization that runs the program",
};
const NOTE = {
  ira: "Straight from an IRA, not counted as tax-deductible here",
  daf: "From a donor-advised fund, not counted as tax-deductible here",
  work: "Through a workplace giving program, not counted as tax-deductible here",
};
const ASK = "If you're not sure how to report it, please ask your tax adviser.";
// What the other gifts bought: the email's sentence, and the paper's, which follows the reasons above it.
const GOODS = "The value of goods or services you received is not deductible and is shown beside each gift.";
const GOODS_PAPER = "The value of goods or services you received is not counted either, and is shown beside each gift.";
const STAFF_NOTE = "Gifts from an IRA, a donor-advised fund or a workplace giving program aren't counted in it.";
// `what` is "$5,000.00" on a statement, "This gift" on a receipt.
const say = (what, kind) => `${what} ${CAME[kind]}. We haven't counted it as tax-deductible, because ${WHY[kind]}.`;

const usd = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// A statement's lines, by kind: [{ kind, cents }], what is left of each after its refunds, and only what is above $0.
// `centsOf` reads a line's cents (a plan's line has cents, a stored paper's has dollars).
function elsewhereTotals(lines, centsOf) {
  return Object.keys(CAME).map(kind => ({ kind, cents: (lines || []).reduce((n, l) => (l.elsewhere === kind ? n + centsOf(l) : n), 0) })).filter(t => t.cents > 0);
}
// What a stored statement says about them, or null when it has none (every paper from before FIX-180): `why` is the
// sentences with the adviser's line after them, "" when all of it was refunded; `goods` and `goodsPaper` are what the
// other gifts bought, for the email and for the paper ("either" only when something else wasn't counted).
function onPaper(snapshot) {
  const lines = (snapshot && snapshot.lineItems) || [];
  if (!lines.some(l => l.elsewhere)) return null;
  const t = elsewhereTotals(lines, l => Math.round((l.amount || 0) * 100));
  const bought = lines.some(l => !l.elsewhere && l.goodsTakenOff && l.goodsValue > 0);
  return { why: t.length ? [...t.map(x => say(usd(x.cents), x.kind)), ASK].join(" ") : "",
    goods: bought ? GOODS : "", goodsPaper: !bought ? "" : t.length ? GOODS_PAPER : GOODS };
}

module.exports = { deductibleElsewhere, elsewhereTotals, onPaper, say, usd, CAME, NOTE, ASK, STAFF_NOTE };
