// server/imports/softCreditsHeld.js · HONOR-1 item 2. A SOFT CREDIT LANDS AS A SOFT CREDIT.
//
// The fleet (30 Nov): "a standalone soft credit row (a soft credit whose gift is not in the same file) is
// set aside and the person lands as a $0 contact with no soft credit, while a soft credit attached to a gift
// in the same file works." The one reader (shared/giftExtras.js) knows one file; this knows the org. It runs
// on the preview and again on the commit (routes/sheetImport.js buildUnderstanding), after people are
// matched, so the preview and the write are one plan:
//   · a soft-credit row whose gift is already in Steward attaches to that gift: by the gift ID the row
//     names, else the one gift of that amount on that day from someone other than the person credited;
//   · one whose gift can't be found is set aside, said in plain words ("No gift in Steward matches this
//     soft credit: $500 on Mar 3, credited to Juno Ashgrove"), and the person is not made a $0 contact
//     because of it: someone the file names only on such rows comes out of the plan;
//   · a soft credit is recognition, never money: a gift_soft_credits row, in nobody's lifetime
//     (creditTypes.js). Undo removes the credits it put on gifts that were already here (summary_json.giftExtras.heldSoftCreditIds).
"use strict";

const toCents = v => require("../money/cents").storedCentsOr0(v);
const usd = c => "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayWords = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || "")); return m ? `${MONTHS[+m[2] - 1]} ${+m[3]}, ${m[1]}` : null; };
const day = d => (d ? String(d).slice(0, 10) : null);
const ROLE_COUNT = { donor: "donors", pledger: "pledgers", volunteer: "volunteers", board: "board", staff: "staff", prospect: "prospects", contact: "contacts" };

// FIX-76 item 4: the reason says what to add, so the row can come in next time.
function notFound(c, who) {
  return `No gift in Steward matches this soft credit: ${usd(c.cents)}${c.date ? ` on ${dayWords(c.date)}` : " with no date"}, credited to ${who}. `
    + "Add the ID of the gift it credits, or the donor, date and amount of that gift";
}

async function placeHeldSoftCredits({ query }, { orgId, u, idOf }) {
  const pending = (u.aside || []).filter(a => a.softUnplaced);
  const out = { attached: 0, setAside: 0, peopleLeftOut: 0 };
  if (!pending.length) return out;
  const links = [...new Set(pending.map(a => a.softUnplaced.giftLink).filter(Boolean))];
  const dates = [...new Set(pending.flatMap(a => [a.softUnplaced.date, a.softUnplaced.fileDay]).filter(Boolean))];
  const gifts = await query(`SELECT g.id, g.donor_id, g.import_id, LOWER(g.external_id) AS ext, g.amount::text AS amount, g.date::text AS date, CASE WHEN d.erased_at IS NULL THEN LOWER(d.name) END AS donor_name, CASE WHEN d.erased_at IS NULL THEN LOWER(COALESCE(d.email, '')) END AS donor_email
                               FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
                              WHERE g.org_id = ? AND g.amount > 0 AND g.refund_of IS NULL AND d.deleted_at IS NULL
                                AND (LOWER(g.external_id) = ANY(?::text[]) OR LEFT(g.date::text, 10) = ANY(?::text[]))`, [orgId, links, dates]);
  const attached = new Set(), unmatched = [], daysOf = await require("./savedDays").savedDays(query, orgId, gifts);
  for (const a of pending) {
    const c = a.softUnplaced, pid = idOf(c.personKey);
    const notMine = g => !pid || g.donor_id !== pid;
    let g = c.giftLink ? gifts.find(x => x.ext === c.giftLink && notMine(x)) : null;
    if (!g && c.date) {
      // FIX-76 item 4: a row that names whose gift it is (Hard Credit Donor) narrows the day's gifts to theirs
      const theirs = x => !c.hardDonor || (!!x.donor_name && x.donor_name === c.hardDonor) || (!!x.donor_email && x.donor_email === c.hardDonor);   // an erased giver is matched by no name (giftPerson.js)
      // FIX-210: an import says which day it saved (server/imports/savedDays.js). A gift from no import is on its own day, or, when nothing is, on the written one
      const fits = gifts.filter(x => toCents(x.amount) === c.cents && notMine(x) && theirs(x)), sure = fits.filter(x => daysOf(c, x)[0] === day(x.date));
      const same = sure.length ? sure : fits.filter(x => daysOf(c, x).includes(day(x.date)));
      if (same.length === 1) g = same[0];
    }
    if (!g) { a.reason = notFound(c, a.who); unmatched.push(a); continue; }
    attached.add(a);
    (u.softCredits || (u.softCredits = [])).push({ existingGiftId: g.id, giftCents: toCents(g.amount), personKey: c.personKey, cents: c.cents > 0 ? Math.min(c.cents, toCents(g.amount)) : toCents(g.amount), how: "held", ...(c.says ? { says: c.says } : {}),
      sheet: a.sheet, line: a.line, fromRow: true });
  }
  if (attached.size) {
    u.aside = u.aside.filter(a => !attached.has(a));
    if (u.rowLedger && u.rowLedger.setAside) u.rowLedger.setAside = u.rowLedger.setAside.filter(x => ![...attached].some(a => a.sheet === x.sheet && a.line === x.line));
    if (u.counts) u.counts.aside = Math.max(0, (u.counts.aside || 0) - attached.size);
  }
  for (const a of unmatched) if (u.rowLedger && u.rowLedger.setAside) for (const x of u.rowLedger.setAside) if (x.sheet === a.sheet && x.line === a.line) x.reason = a.reason;
  // a person the file names only on soft-credit rows that found no gift is not made a record because of them
  const lonely = new Set(unmatched.map(a => `${a.sheet}:${a.line}`));
  const leave = u.people.filter(p => p.lines.length && p.lines.every(l => lonely.has(l)) && !(p.roles || []).some(r => !(r === "contact" || r === "prospect")));
  if (leave.length) {
    const gone = new Set(leave.map(p => p.key));
    const cnt = u.counts || (u.counts = {});
    const sub = (k, n) => { if (typeof cnt[k] === "number") cnt[k] = Math.max(0, cnt[k] - n); };
    for (const p of leave) {
      sub("records", 1); sub("people", Math.max(1, (p.people || []).length)); sub("persons", Math.max(1, (p.people || []).length));
      for (const r of p.roles || []) if (ROLE_COUNT[r]) sub(ROLE_COUNT[r], 1);
      if (p.kind === "organization") sub("organizations", 1);
    }
    u.people = u.people.filter(p => !gone.has(p.key));
  }
  out.attached = attached.size; out.setAside = unmatched.length; out.peopleLeftOut = leave.length;
  // FIX-73 item 5: said in one line on the preview, whatever else the file holds
  if (unmatched.length) u.softAsideSentence = unmatched.length === 1 ? "1 soft credit has no gift to credit. It wasn't added."
    : `${unmatched.length.toLocaleString("en-US")} soft credits have no gift to credit. They weren't added.`;
  u.softHeld = out;
  return out;
}

module.exports = { placeHeldSoftCredits, notFound };
