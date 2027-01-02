// shared/importShape/workbookRecurring.js · A workbook's Recurring sheet, and who each of its rows is.
//
// Moved out of workbookRows.js by FIX-292, which gave it the ordinary import's own rule (shared/monthlyGivers.js monthlyFact):
//   · Failed, with a last charge 60 to 200 days back: the RECOVERY list. They didn't leave; their card did.
//   · Active, with no charge for 100 days: a claim the gift PATTERN gets to overrule (the flag is shown either way).
//   · Quarterly, yearly, weekly, cancelled or ended, and neither of the above: not a monthly giver, and said so by row.
// A row used to need an ID; one with only a name or an email was dropped without a word.
import { monthlyFact, otherLine } from "../monthlyGivers.js";
import { whoAtEmail, atOneEmail } from "../sheetRead/oneEmail.js";
import { matchNameKey } from "./cells.js";
import { donorIdKey, normalizeIdCell, normalizeMoneyCell, normalizeDateCell } from "./workbookCells.js";
import { buildStandardMapping } from "./workbookFields.js";

export function extractWorkbookRecurring(sheet, opts = {}) {
  const { headers = [], rows = [], typedRows = [], rowLines = [], name: sheetName = "Recurring" } = sheet;
  const anchor = opts.anchorDate || new Date().toISOString().slice(0, 10);
  const find = (re, not = null) => headers.find(h => re.test(String(h)) && !(not && not.test(String(h)))) || "";
  const emailCol = find(/e-?mail/i), firstCol = find(/^first\b/i), lastNameCol = find(/^(last|sur|family)\s*name$/i);
  const idCol = find(/constituent|donor|account|^id$/i, /name|e-?mail|phone/i);
  const nameCol = find(/^(full |donor |constituent |supporter )?name$/i);
  const freqCol = find(/frequency|freq/i) || find(/how often|recurrence|interval|^recurring$/i);
  const amtCol = find(/amount/i);
  const lastCol = find(/last\s*charge|last\s*payment/i);
  const endCol = find(/^(end|ends|ended|cancel(l?ed)?)(\s*(date|on))?$/i);
  const statusCol = find(/status/i);
  const cardCol = find(/card/i);
  const text = (row, h) => String((h && row[h]) ?? "").trim();
  const asked = !!freqCol && rows.some(r => text(r, freqCol));
  const claims = [], notMonthly = [];
  rows.forEach((row, i) => {
    const typed = typedRows[i] || {};
    const cellOf = h => (typed[h] !== undefined ? typed[h] : row[h]);
    const id = idCol ? normalizeIdCell(cellOf(idCol)).value : "", email = text(row, emailCol).toLowerCase();
    // a column headed just "Donor" can hold a name
    const name = text(row, nameCol) || [text(row, firstCol), text(row, lastNameCol)].filter(Boolean).join(" ") || (id && /\s/.test(String(id)) ? String(id).trim() : "");
    const amt = normalizeMoneyCell(cellOf(amtCol), opts);
    if (!id && !email && !name && amt.value == null) return;
    const line = rowLines[i] || i + 2;
    if ((opts.skipLines || new Map()).has(line)) { notMonthly.push({ donorExternalId: id || null, email, name, line, sheet: sheetName, amount: amt.value, why: "you chose to skip this row" }); return; }   // FIX-194
    const last = normalizeDateCell(cellOf(lastCol), opts), ends = endCol ? normalizeDateCell(cellOf(endCol), opts).value : null;
    const status = text(row, statusCol), freqRaw = text(row, freqCol);
    const says = { cents: amt.value == null ? null : Math.round(amt.value * 100), every: freqRaw, header: freqCol, asked, last: last.value || null, status, ends, today: anchor };
    let f = monthlyFact(says);
    const monthly = f.mark;
    // This screen's own rule since BUILD-77: a card that failed, or a charge that is long gone, is worth a look however often they gave.
    if (!f.mark && ["other", "blank", "unread"].includes(f.kind)) { const g = monthlyFact({ ...says, asked: false }); if (g.tags.length) f = g; }
    const c = { donorExternalId: id || null, email, name, line, sheet: sheetName,
      frequency: freqRaw, monthly, amount: amt.value, lastCharge: last.value || null,
      status: status.toLowerCase(), cardOnFile: cardCol ? String(row[cardCol] || "") : "",
      daysSince: last.value ? Math.round((new Date(anchor + "T12:00:00Z") - new Date(last.value + "T12:00:00Z")) / 86400000) : null };
    if (!f.mark) { notMonthly.push({ ...c, why: f.why }); return; }
    if (f.kind === "failed") c.recovery = true;
    else if (f.kind === "stopped") c.staleClaim = true;
    claims.push(c);
  });
  return { claims, notMonthly,
           recovery: claims.filter(c => c.recovery),
           stale: claims.filter(c => c.staleClaim) };
}

const mail = v => String(v || "").toLowerCase().trim();

// Each claim to one person in the file: ID, then email, then a full name only one person has. Never a guess: an email two people
// share needs a name that fits one of them, and a name two people have marks nobody.
// -> { ...found, matched: [{ claim, donor }], listed: [{ line, sheet, who, sentence }] }
// FIX-194: somebody she chose to skip is known too (`skipped`), so their row says that and never lands on somebody else.
export function matchWorkbookRecurring(found, donors, skipped = []) {
  const byId = new Map(), byEmail = new Map(), byName = new Map(), matched = [], none = [], taken = new Map();
  const add = (m, k, v) => { if (k && !(m.get(k) || []).includes(v)) m.set(k, [...(m.get(k) || []), v]); };
  const out = new Set(skipped);
  for (const d of [...donors, ...skipped]) {
    const p = { names: [{ name: d.name || "", title: d.salutation, middle: d.middleName, suffix: d.suffix }], d };
    for (const one of Array.isArray(d.externalDonorIds) && d.externalDonorIds.length ? d.externalDonorIds : [d.externalDonorId]) add(byId, donorIdKey(one), p);
    add(byEmail, mail(d.email), p);
    add(byName, matchNameKey(d.name || "").key, p);
  }
  // One of these people, or nobody. The name must say who, by the rule people at one email go by (FIX-152): a middle initial or a title can rule out
  const oneOf = (list, c) => { const w = c.name && whoAtEmail(list, c.name); return w && w.is === "same" && (list.length < 2 || list.filter(p => atOneEmail(p.names[0], c.name) === "same").length === 1) ? w.who.d : null; };
  const whoIs = c => {
    const k = donorIdKey(c.donorExternalId), ids = (k && byId.get(k)) || [];
    if (ids.length === 1) {
      const other = c.email && mail(ids[0].d.email) !== c.email && byEmail.has(c.email), named = c.name && atOneEmail(ids[0].names[0], c.name) === "same";
      return other && !named ? { why: `the ID ${c.donorExternalId} and the email ${c.email} are two different people in this file` } : { d: ids[0].d };
    }
    if (ids.length) {
      const there = c.email ? ids.filter(p => mail(p.d.email) === c.email) : [], d = there.length === 1 ? there[0].d : oneOf(there.length ? there : ids, c);
      return d ? { d } : { why: `${ids.length} people in this file share the ID ${c.donorExternalId}` };
    }
    const at = c.email ? byEmail.get(c.email) : null;
    if (at) {
      const w = !c.name && at.length === 1 ? { is: "same", who: at[0] } : whoAtEmail(at, c.name);
      return w && w.who && (w.is !== "ask" || at.length === 1) ? { d: w.who.d } : { why: at.length > 1 ? `${at.length} people in this file share the email ${c.email}` : `the email ${c.email} is on somebody with another name` };
    }
    const same = c.name ? (byName.get(matchNameKey(c.name).key) || []) : [], fits = same.filter(p => atOneEmail(p.names[0], c.name) === "same");
    if (fits.length > 1) return { why: `${fits.length} people in this file have this name` };
    // another email or another ID is somebody else with the same name
    if (fits.length === 1 && !(c.email && mail(fits[0].d.email)) && !(k && !/\s/.test(String(c.donorExternalId)) && donorIdKey(fits[0].d.externalDonorId))) return { d: fits[0].d };
    return { why: "nobody in this file matches this row" };
  };
  for (const c of found.claims) {
    const { d, why } = whoIs(c);
    if (!d) none.push({ ...c, why });
    else if (out.has(d)) none.push({ ...c, why: "you chose to skip this person" });
    else if (taken.has(d)) none.push({ ...c, why: `another row for the same person, whose first row is ${taken.get(d)}` });
    else { taken.set(d, c.line); matched.push({ claim: c, donor: d }); }
  }
  const listed = [...none, ...(found.notMonthly || [])].sort((a, b) => a.line - b.line).map(c => {
    const who = c.name || c.email || (c.donorExternalId ? `ID ${c.donorExternalId}` : "no name");
    return { sheet: c.sheet, line: c.line, who, why: c.why, dollars: c.amount, sentence: otherLine({ ...c, who, cents: c.amount == null ? null : Math.round(c.amount * 100) }) };
  });
  return { ...found, matched, listed };
}

// How many of a Recurring sheet's rows find their person, before anything else is answered: the first screen's button.
export function recurringMatched(donorsSheet, recurringSheet) {
  if (!donorsSheet || !recurringSheet) return 0;
  const head = Object.entries(buildStandardMapping(donorsSheet.headers, donorsSheet.rows, "donor").mapping), at = k => (head.find(([, v]) => v === k) || [])[0];
  const [id, email, name, first, last, title, middle, suffix] = ["donorId", "email", "name", "_firstName", "_lastName", "salutation", "middleName", "suffix"].map(at), seen = new Set(), people = [];
  for (const r of donorsSheet.rows) {
    const d = { externalDonorId: id ? normalizeIdCell(r[id]).value : "", email: email ? r[email] : "", name: String((name && r[name]) || [first && r[first], last && r[last]].filter(Boolean).join(" ")).trim(), salutation: title && r[title], middleName: middle && r[middle], suffix: suffix && r[suffix] };
    // the same person written twice is folded into one before the import
    const k = d.email ? `${mail(d.email)}|${matchNameKey(d.name).key}` : null;
    if (k && seen.has(k) && !d.externalDonorId) continue;
    if (k) seen.add(k);
    people.push(d);
  }
  return matchWorkbookRecurring(extractWorkbookRecurring(recurringSheet), people).matched.length;
}
