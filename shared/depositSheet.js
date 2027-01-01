// shared/depositSheet.js — BUILD-88b B.1. THE DEPOSIT SHEET.
//
// A church treasurer sits down on Monday with a bank deposit slip: eleven
// lines, a name, an amount, and a memo somebody wrote on the back of a cheque.
// Getting that into Steward was eleven trips through the gift form, and the
// only thing that told her she had finished was adding the numbers up herself.
//
// THE RULE THIS FILE EXISTS TO ENFORCE: **nothing is placed by guess.** Every
// line leaves with exactly one of five states, and two of them are Steward
// saying so out loud:
//
//   placed            — a donor on file, and a fund the memo actually named
//   placed_new_donor  — nobody on file answers to this name. That is a FACT
//                       Steward checked, not a guess, so the line places and
//                       the commit creates the person.
//   needs_you         — anything Steward cannot stand behind: a name that
//                       matches two people, a memo that matches no fund, an
//                       amount NEAR an instalment but not equal to it, an
//                       amount it cannot read. A short list, with the answer
//                       it needs named.
//   not_a_gift        — a refund, a transfer, a grant draw, a store deposit, a
//                       programme fee, a subtotal. Real money on the slip, and
//                       not a contribution. On a known person it is recorded as
//                       a PAYMENT on their record, out of every giving total.
//   on_file           — SAFE-4: the same person, amount and date as a gift
//                       Steward already holds (the importer's rule). Counts
//                       toward the slip, written only on "Record it anyway".
//
// A GUESSED DESIGNATION IS AN AUDIT FINDING. A memo that matches no fund is
// `needs_you` carrying the fund list — never General, and never the org's
// default either. A BLANK memo takes the org's unrestricted default ONLY if
// somebody chose one (orgs.default_fund_id); with nothing chosen it is also
// needs_you, because "we do not know" is not the same as "unrestricted".
//
// Pure and JSX-free: the org's own data (donors, funds, open instalments)
// arrives as arrays, so the whole engine is unit-testable and the route's only
// job is to fetch and to write. Every matching rule here is BUILD-88a A.7's —
// `matchNameKey`/`matchNamesCompatible` for people, `normalizeMoney` for money,
// `containsTokenRun` for text — so the deposit sheet and the importer cannot
// come to different conclusions about the same name.

import { normalizeMoney, normalizeName, matchNameKey, matchNamesCompatible, normalizeHeader } from "./importShape.js";
import { containsTokenRun } from "./textMatch.js";
import { plural } from "./countWords.js";

// ── The paste, turned into a table ─────────────────────────────────────────
// A slip is typed, not exported: tabs from a spreadsheet, or two-and-more
// spaces from a screen, or commas. It becomes { headers, rows } — the same
// shape a parsed CSV has — so ONE mapper reads both.
const MONEY_CELL = /^[-(]?\s*(?:usd\s*)?[$€£]?\s*[\d][\d,. ]*\)?-?$/i;
const CHECK_CELL = /^(?:c(?:k|hk|heck)?|chq|cheque)?\s*#?\s*(\d{2,8})$/i;
const CHECK_WORD = /\b(?:ck|chk|check|cheque|chq)\b/i;

function splitLine(line) {
  if (line.includes("\t")) return line.split("\t").map(c => c.trim());
  if (/\s{2,}/.test(line)) return line.split(/\s{2,}/).map(c => c.trim());
  if (line.includes(",")) return line.split(",").map(c => c.trim());
  // One run of single spaces: the LAST money-shaped token is the amount and
  // the words before it are the name. A memo needs a real separator.
  const parts = line.trim().split(/\s+/);
  for (let i = parts.length - 1; i > 0; i--) {
    if (MONEY_CELL.test(parts[i]) && normalizeMoney(parts[i]).value != null) {
      return [parts.slice(0, i).join(" "), parts[i], parts.slice(i + 1).join(" ")].filter((c, j) => j < 2 || c);
    }
  }
  return [line.trim()];
}

export function parseDepositPaste(text) {
  const lines = String(text || "").split(/\r?\n/).map(l => l.replace(/\s+$/, "")).filter(l => l.trim() !== "");
  const rows = [], refused = [];
  // A header row, if the paste came out of a spreadsheet with one.
  let start = 0;
  if (lines.length) {
    const first = splitLine(lines[0]).map(normalizeHeader);
    if (first.some(h => h === "name" || h === "donor" || h === "donor name") && first.some(h => /amount|total/.test(h))) start = 1;
  }
  for (let i = start; i < lines.length; i++) {
    const cells = splitLine(lines[i]);
    const line = i + 1;
    // The amount: the money-shaped cell whose value actually parses. A cell
    // that LOOKS like money and does not parse is kept as the amount anyway,
    // so the line refuses with its own text rather than silently becoming a memo.
    let amountIdx = -1;
    for (let c = cells.length - 1; c >= 0; c--) {
      if (!MONEY_CELL.test(cells[c])) continue;
      if (CHECK_CELL.test(cells[c]) && normalizeMoney(cells[c]).value != null && !/[.,]/.test(cells[c]) && cells.length > 2) continue;
      amountIdx = c; break;
    }
    if (amountIdx === -1) {
      const moneyish = cells.findIndex(c => /\d/.test(c));
      if (moneyish === -1) { refused.push({ line, raw: lines[i], reason: "no amount on the line" }); continue; }
      amountIdx = moneyish;
    }
    const rest = cells.filter((_, c) => c !== amountIdx);
    // A cheque number is a number wearing a cheque's clothes, or a bare short
    // integer beside a memo. It is never the amount and never the name.
    let check = "";
    const checkIdx = rest.findIndex((c, j) => j > 0 && (CHECK_WORD.test(c) || /^\d{3,8}$/.test(c)) && CHECK_CELL.test(c.replace(CHECK_WORD, "").trim() || c));
    if (checkIdx > 0) { check = (rest[checkIdx].match(/\d{2,8}/) || [""])[0]; rest.splice(checkIdx, 1); }
    rows.push({
      line, raw: lines[i],
      name: (rest[0] || "").trim(),
      amount: cells[amountIdx],
      memo: rest.slice(1).filter(Boolean).join(" ").trim(),
      check,
    });
  }
  return { headers: ["Name", "Amount", "Memo", "Check"], rows, refused };
}

// ── What is NOT a gift ─────────────────────────────────────────────────────
// Money on the slip that is not a contribution. Every phrase here is one a
// treasurer writes; the match is a WHOLE TOKEN RUN (BUILD-84's rule), so
// "transfer" does not fire on "Transferrin Research Fund".
export const NOT_A_GIFT_RULES = [
  { kind: "refund", phrases: ["refund", "refunded", "reversal", "returned check", "returned check", "nsf", "chargeback"] },
  { kind: "transfer", phrases: ["transfer", "bank transfer", "internal transfer", "between accounts", "sweep"] },
  { kind: "grant_draw", phrases: ["grant draw", "grant drawdown", "drawdown", "reimbursement request", "grant reimbursement"] },
  { kind: "store", phrases: ["store", "bookstore", "book sales", "merch", "merchandise", "t shirt", "t shirts", "tshirt sales", "coffee bar", "cafe"] },
  { kind: "program_fee", phrases: ["program fee", "program fee", "tuition", "registration fee", "class fee", "camp fee", "retreat fee", "ticket sales", "dues"] },
  { kind: "rent", phrases: ["rent", "facility use", "hall rental", "building use"] },
  { kind: "interest", phrases: ["interest", "dividend", "bank interest"] },
  { kind: "subtotal", phrases: ["subtotal", "sub total", "total", "deposit total", "slip total", "grand total", "page total"] },
];

export function classifyDepositLine({ name = "", memo = "" } = {}) {
  const text = `${memo} ${name}`;
  for (const rule of NOT_A_GIFT_RULES) {
    for (const phrase of rule.phrases) {
      if (containsTokenRun(text, phrase)) return { kind: "not_a_gift", reason: rule.kind, matched: phrase };
    }
  }
  return { kind: "gift", reason: null, matched: null };
}

// ── The fund the memo actually named ───────────────────────────────────────
// `funds` = [{ id, name, aliases: [] , restricted }]. A memo matches a fund
// when it contains the fund's name or one of the org's own aliases as a whole
// token run. Two different funds matching is AMBIGUOUS, which is a question,
// not a coin toss.
export function matchFundFromMemo(memo, funds = []) {
  const text = String(memo || "").trim();
  if (!text) return { fundId: null, fundName: null, via: "blank", ambiguous: false };
  const hits = [];
  for (const f of funds) {
    const candidates = [f.name, ...(Array.isArray(f.aliases) ? f.aliases : [])].filter(Boolean);
    for (const cand of candidates) {
      if (containsTokenRun(text, cand)) { hits.push({ fundId: f.id, fundName: f.name, via: cand === f.name ? "name" : "alias", matched: cand, len: String(cand).length }); break; }
    }
  }
  if (!hits.length) return { fundId: null, fundName: null, via: "no_match", ambiguous: false };
  const distinct = [...new Set(hits.map(h => h.fundId))];
  if (distinct.length > 1) {
    // The LONGEST match wins only when one candidate contains the other
    // ("Xenia" inside "Xenia Mission Trip"); two unrelated funds is a question.
    return { fundId: null, fundName: null, via: "ambiguous", ambiguous: true,
             candidates: hits.map(h => ({ fundId: h.fundId, fundName: h.fundName, matched: h.matched })) };
  }
  const best = hits.sort((a, b) => b.len - a.len)[0];
  return { fundId: best.fundId, fundName: best.fundName, via: best.via, matched: best.matched, ambiguous: false };
}

// ── Who this is ────────────────────────────────────────────────────────────
// `donors` = [{ id, name, email }]. The SAME name rule the importer uses, so a
// name the importer would fold and a name the deposit sheet would fold are the
// same name. Two matches is `ambiguous`; none is a new person, which is a fact
// rather than a guess.
export function matchDepositDonor(name, donors = []) {
  const mk = matchNameKey(name);
  if (!mk.key) return { donorId: null, donorName: null, ambiguous: false, nameable: false };
  const hits = donors.filter(d => matchNamesCompatible(matchNameKey(d.name), mk));
  if (hits.length === 1) return { donorId: hits[0].id, donorName: hits[0].name, ambiguous: false, nameable: true };
  if (hits.length > 1) return { donorId: null, donorName: null, ambiguous: true, nameable: true, candidates: hits.slice(0, 5).map(d => ({ id: d.id, name: d.name })) };
  return { donorId: null, donorName: normalizeName(name), ambiguous: false, nameable: true };
}

// ── An instalment, or nearly one ───────────────────────────────────────────
// `installments` = [{ id, pledgeId, donorId, dueDate, amountCents }] — OPEN
// ones only. An exact amount on the right donor places as a pledge payment. An
// amount WITHIN TEN PER CENT is `needs_you`: it is probably the instalment and
// probably is not, and the difference matters to a balance somebody reports.
export const INSTALLMENT_NEAR_PCT = 0.10;

export function matchInstallment(donorId, cents, installments = []) {
  if (!donorId || !cents) return { installmentId: null, near: false };
  const mine = installments.filter(i => i.donorId === donorId);
  const exact = mine.find(i => i.amountCents === cents);
  if (exact) return { installmentId: exact.id, pledgeId: exact.pledgeId, dueDate: exact.dueDate, near: false, amountCents: exact.amountCents };
  const near = mine.find(i => i.amountCents > 0 && Math.abs(i.amountCents - cents) <= Math.round(i.amountCents * INSTALLMENT_NEAR_PCT));
  if (near) return { installmentId: null, nearInstallmentId: near.id, pledgeId: near.pledgeId, dueDate: near.dueDate, near: true, amountCents: near.amountCents };
  return { installmentId: null, near: false };
}

// ── The plan ───────────────────────────────────────────────────────────────
// One entry per row, with its state, the reason for it, and the answer it
// needs. Plus the equation: the slip is only recordable when every line is
// explained and the cents add up.
// SAFE-4 item 4: two more inputs, both from the server (server/imports/depositKnown.js):
//   knownAs = { [line]: { donorId, donorName, via } | { ambiguous, candidates } }: the importer's person match
//             for a name the rule below would call new. A name that matches someone on file is never a new person.
//   onFile  = [{ giftId, donorId, cents, date }]: the org's gifts on the deposit date. The importer's duplicate
//             rule (knownGifts.js): the same person, cents and date is already here, and each gift on file
//             answers for one line (twins are counted). Such a line is `on_file`: it is on the slip, so it
//             counts toward the slip total, and it is not written unless she ticks "Record it anyway"
//             (resolutions[line].recordAnyway).
const ON_FILE_MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const onFileWords = (cents, name, date) => {   // SAFE-5 item 2: the gift form says it in these words too
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date || ""));
  const $ = (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
  return `Already on file: ${$} from ${name}${m ? `, ${ON_FILE_MON[+m[2] - 1]} ${+m[3]}` : ""}`;
};

export function buildDepositPlan({ rows = [], refused = [], donors = [], funds = [], installments = [],
                                   defaultFundId = null, slipTotal = null, depositDate = null,
                                   resolutions = {}, knownAs = {}, onFile = [] } = {}) {
  const c = v => { const m = normalizeMoney(v); return m.cents == null ? null : m.cents; };   // MONEY-1: integer cents from the reader
  const lines = [];
  const held = new Map();   // "donorId|cents" -> the gifts on file not yet answering for a line
  // FIX-270: each installment is paid once on a slip. `taken`: a line pays it. `asked`: a line above asks about it, so the next line is
  // offered the next one while there is one. An answer holds its installment only when its line is a gift from the person who
  // promised it: the screen keeps the answer when she changes the line to "Not a gift" or to somebody else. So every line is read
  // for who and what it is first, and then each gift is put on its pledge.
  const taken = new Map(), asked = new Set(), toPlace = [];
  for (const g of onFile || []) { const k = `${g.donorId}|${g.cents}`; held.set(k, [...(held.get(k) || []), g]); }

  for (const r of refused) {
    lines.push({ line: r.line, raw: r.raw, name: "", amount: null, cents: null, memo: "",
                 state: "needs_you", reason: "unreadable_line", needs: r.reason });
  }

  for (const r of rows) {
    const res = resolutions[String(r.line)] || {};
    const cents = c(r.amount);
    const base = { line: r.line, raw: r.raw, name: r.name, memo: r.memo, check: r.check || "",
                   amount: r.amount, cents };

    // The user's own answer, given on the Needs-you list, outranks everything
    // below it — that is what resolving one MEANS.
    if (res.notAGift === true) {
      const d = matchDepositDonor(r.name, donors);
      lines.push({ ...base, state: "not_a_gift", reason: res.reason || "marked_by_you",
                   donorId: d.donorId || null, donorName: d.donorName || r.name });
      continue;
    }

    if (cents == null) {
      lines.push({ ...base, state: "needs_you", reason: "unreadable_amount",
                   needs: `Steward could not read "${r.amount}" as money.` });
      continue;
    }

    const cls = classifyDepositLine({ name: r.name, memo: r.memo });
    if (cls.kind === "not_a_gift" && res.isGift !== true) {
      const d = matchDepositDonor(r.name, donors);
      lines.push({ ...base, state: "not_a_gift", reason: cls.reason, matched: cls.matched,
                   donorId: d.donorId || null, donorName: d.donorName || r.name });
      continue;
    }

    // WHO
    const donor = res.donorId ? { donorId: res.donorId, donorName: (donors.find(d => d.id === res.donorId) || {}).name || r.name, ambiguous: false, nameable: true }
      : res.newDonor === true ? { donorId: null, donorName: normalizeName(r.name), ambiguous: false, nameable: true, forced: true }
      : (knownAs[String(r.line)] ? { nameable: true, ambiguous: false, ...knownAs[String(r.line)] } : matchDepositDonor(r.name, donors));
    if (!donor.nameable) {
      lines.push({ ...base, state: "needs_you", reason: "no_name", needs: "This line has no name on it. Say whose gift it is." });
      continue;
    }
    if (donor.ambiguous) {
      lines.push({ ...base, state: "needs_you", reason: "ambiguous_donor",
                   needs: `More than one person answers to "${r.name}". Say which.`,
                   candidates: donor.candidates });
      continue;
    }

    // ALREADY ON FILE (SAFE-4 item 4): the same person, amount and date as a gift Steward holds.
    const twins = donor.donorId ? held.get(`${donor.donorId}|${cents}`) : null;
    if (twins && twins.length && res.recordAnyway !== true) {
      const g = twins.shift();
      lines.push({ ...base, state: "on_file", reason: "already_on_file", donorId: donor.donorId, donorName: donor.donorName,
                   donorVia: donor.via || null, onFileGiftId: g.giftId, onFileDate: g.date,
                   goesOn: g.open !== false, onFileWhere: g.where || null,   // FIX-86: put on this deposit, or already on another
                   needs: onFileWords(cents, donor.donorName, g.date) });
      continue;
    }

    if (res.installmentId && !taken.has(res.installmentId) && installments.some(i => i.id === res.installmentId && i.donorId === donor.donorId)) taken.set(res.installmentId, r.line);

    // WHICH FUND. A guessed designation is an audit finding, so there are
    // exactly three honest outcomes and one of them is a question.
    let fundId = res.fundId || null, fundVia = res.fundId ? "you" : null, fundName = null;
    if (!fundId) {
      const fm = matchFundFromMemo(r.memo, funds);
      if (fm.ambiguous) {
        lines.push({ ...base, state: "needs_you", reason: "ambiguous_fund", donorId: donor.donorId,
                     donorName: donor.donorName, newDonor: !donor.donorId,
                     needs: `"${r.memo}" could be more than one fund. Say which.`,
                     fundCandidates: fm.candidates, funds: funds.map(f => ({ id: f.id, name: f.name })) });
        continue;
      }
      if (fm.fundId) { fundId = fm.fundId; fundVia = fm.via; fundName = fm.fundName; }
      else if (fm.via === "blank" && defaultFundId) { fundId = defaultFundId; fundVia = "org_default"; }
      else {
        lines.push({ ...base, state: "needs_you", donorId: donor.donorId, donorName: donor.donorName,
                     newDonor: !donor.donorId,
                     reason: fm.via === "blank" ? "no_default_fund" : "unmatched_memo",
                     needs: fm.via === "blank"
                       ? "No memo, and this organization has not set an unrestricted default. Say which fund."
                       : `Nothing matches the memo "${r.memo}". Say which fund.`,
                     funds: funds.map(f => ({ id: f.id, name: f.name })) });
        continue;
      }
    }
    if (!fundName) fundName = (funds.find(f => f.id === fundId) || {}).name || null;

    toPlace.push({ at: lines.push(null) - 1, r, res, cents, base, donor, fundId, fundVia, fundName });
  }

  const put = (at, line) => { lines[at] = line; };
  for (const { at, r, res, cents, base, donor, fundId, fundVia, fundName } of toPlace) {
    // A PLEDGE INSTALMENT, or nearly one.
    let inst = { installmentId: null, near: false };
    if (donor.donorId && res.installmentId !== null) {
      // FIX-270: her answer is looked up, and it brings its pledge. One that isn't open any more is asked again. One on somebody
      // else's pledge was given before she changed whose gift this is, so this line is read as if she hadn't answered.
      const about = res.installmentId ? installments.find(i => i.id === res.installmentId) : null, theirs = about && about.donorId === donor.donorId;
      const named = theirs && taken.get(about.id) === r.line && about;
      const free = installments.filter(i => !taken.has(i.id)), first = matchInstallment(donor.donorId, cents, free.filter(i => !asked.has(i.id)));
      inst = named ? { installmentId: named.id, pledgeId: named.pledgeId, near: false }
        : first.installmentId || first.near ? first : matchInstallment(donor.donorId, cents, free);
      if (res.installmentId && !named && (theirs || !about)) inst = { ...inst, installmentId: null, nearInstallmentId: inst.installmentId || inst.nearInstallmentId || null, again: true, elsewhere: !!theirs };
    }
    if (inst.near || inst.again) {
      if (inst.nearInstallmentId) asked.add(inst.nearInstallmentId);
      const of = inst.nearInstallmentId ? `${(inst.amountCents / 100).toFixed(2)} due ${inst.dueDate}` : "";
      put(at, { ...base, state: "needs_you", reason: "near_installment", donorId: donor.donorId,
                   donorName: donor.donorName, fundId, fundName,
                   needs: inst.again ? `${inst.elsewhere ? "Another line on this slip already pays that installment." : "That installment has been paid since."} Is this for another one, or a separate gift?${of ? ` The next one is ${of}.` : ""}`
                     : `This is within ten per cent of an installment of ${of}. Is it that payment, or a separate gift?`,
                   nearInstallmentId: inst.nearInstallmentId, funds: funds.map(f => ({ id: f.id, name: f.name })) });
      continue;
    }

    if (inst.installmentId) taken.set(inst.installmentId, r.line);
    put(at, { ...base,
      state: donor.donorId ? "placed" : "placed_new_donor",
      donorId: donor.donorId, donorName: donor.donorName, newDonor: !donor.donorId, donorVia: donor.via || null,
      recordAnyway: res.recordAnyway === true || undefined,
      fundId, fundName, fundVia,
      installmentId: inst.installmentId || null, pledgeId: inst.pledgeId || null,
      reason: null });
  }

  const sum = pred => lines.filter(pred).reduce((s, l) => s + (l.cents || 0), 0);
  const giftCents = sum(l => l.state === "placed" || l.state === "placed_new_donor");
  const notGiftCents = sum(l => l.state === "not_a_gift");
  const onFileCents = sum(l => l.state === "on_file");   // SAFE-4: on the slip, already in Steward, not written again
  const goingOn = lines.filter(l => l.state === "on_file" && l.goesOn);
  const putOnCents = sum(l => l.state === "on_file" && l.goesOn);   // FIX-86 item 5: the gifts on file this deposit takes
  const depositCents = giftCents + putOnCents, depositGifts = lines.filter(l => l.state === "placed" || l.state === "placed_new_donor").length + goingOn.length;
  const holds = depositCents + notGiftCents;   // what this slip puts in the bank that no other deposit holds
  const needsCents = sum(l => l.state === "needs_you");
  const slipCents = slipTotal == null || slipTotal === "" ? null : c(slipTotal);
  const accounted = giftCents + notGiftCents + onFileCents;
  const needsYou = lines.filter(l => l.state === "needs_you");

  return {
    depositDate: depositDate || null,
    lines,
    counts: {
      placed: lines.filter(l => l.state === "placed").length,
      placedNewDonor: lines.filter(l => l.state === "placed_new_donor").length,
      needsYou: needsYou.length,
      notAGift: lines.filter(l => l.state === "not_a_gift").length,
      onFile: lines.filter(l => l.state === "on_file").length,
      total: lines.length,
    },
    totals: { giftCents, notGiftCents, onFileCents, putOnCents, depositCents, needsCents, accountedCents: accounted, slipCents },
    // THE GATE. Two conditions, both stated on screen: nothing unexplained,
    // and the cents add up. `balanced` is null when nobody typed a slip total —
    // an unstated total is not a passed check.
    balanced: slipCents == null ? null : accounted + needsCents === slipCents,
    canCommit: needsYou.length === 0 && slipCents != null && accounted === slipCents && giftCents >= 0 && holds > 0,
    // FIX-86 item 5: a $0.00 deposit is never recorded
    empty: lines.length > 0 && needsYou.length === 0 && holds <= 0,
    commitLabel: `Record deposit of ${(depositCents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" })}, ${depositGifts} ${plural(depositGifts, "gift")}`,
  };
}

// ── The instalment schedule ────────────────────────────────────────────────
// A pledge that states a cadence but no schedule can generate one. Cents are
// split so the instalments SUM to the pledge: each is the even share rounded
// down to the cent, and the remainder rides the LAST (GIFTS-1: "4 × $300", or
// $1,000 in 3 is $333.33, $333.33, $333.34), never a rounding error that
// leaves a balance nobody can clear. Weekly steps in days; the rest in months.
export const PLEDGE_FREQUENCIES = { weekly: "1w", monthly: 1, quarterly: 3, semiannual: 6, annual: 12, yearly: 12 };

export function generateInstallments({ amountCents, frequency, count, firstDue }) {
  const step = PLEDGE_FREQUENCIES[String(frequency || "").toLowerCase()];
  const n = Number(count) || 0;
  if (!step || n < 1 || n > 520 || !amountCents || !/^\d{4}-\d{2}-\d{2}$/.test(String(firstDue || ""))) return [];
  const each = Math.floor(amountCents / n);
  const remainder = amountCents - each * n;
  const [y, m, d] = String(firstDue).split("-").map(Number);
  const iso = dt => dt.toISOString().slice(0, 10);
  const out = [];
  for (let i = 0; i < n; i++) {
    let dueDate;
    if (step === "1w") dueDate = iso(new Date(Date.UTC(y, m - 1, d + 7 * i)));
    else {
      const mo = m - 1 + i * step;
      const yy = y + Math.floor(mo / 12);
      const mm = (mo % 12 + 12) % 12;
      // The last day of the target month, so the 31st of a 30-day month is the
      // 30th rather than the 1st of the month after.
      const last = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
      dueDate = `${yy}-${String(mm + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
    }
    out.push({ seq: i + 1, dueDate, amountCents: each + (i === n - 1 ? remainder : 0) });
  }
  return out;
}

// The schedule in one line, the way the form shows it before saving:
// "4 × $300, Dec 1, Jan 1, Feb 1, Mar 1", or with an uneven last one
// "3 × $333.33 (the last $333.34), ...". Dates as "Mon D" in the org's year
// (`today`, its civil date), with the year on any date outside it:
// POLISH-14 item 2, Duet read "Dec 1, Jan 1" for a schedule crossing Jan 1.
// Once a date carries its year, the dates are set apart with semicolons.
export function scheduleWords(rows, today) {
  if (!rows || !rows.length) return "";
  const usd = c => "$" + (c / 100).toLocaleString("en-US", c % 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {});
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const thisYear = Number(String(today || rows[0].dueDate).slice(0, 4));
  const day = s => { const [yy, mm, dd] = String(s).split("-").map(Number); return `${MON[mm - 1]} ${dd}${yy !== thisYear ? ", " + yy : ""}`; };
  const words = rows.map(r => day(r.dueDate));
  const first = rows[0].amountCents, last = rows[rows.length - 1].amountCents;
  const head = last === first ? `${rows.length} × ${usd(first)}` : `${rows.length} × ${usd(first)} (the last ${usd(last)})`;
  return `${head}, ${words.join(words.some(w => w.includes(",")) ? "; " : ", ")}`;
}
