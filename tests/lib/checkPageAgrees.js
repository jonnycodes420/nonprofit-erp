// tests/lib/checkPageAgrees.js · FIX-61, a leg of the truth check (surfacesAgree.js). AN IMPORT'S CHECK PAGE IS ITS FILE.
// GET /imports/:id/verify for each spreadsheet import whose gifts are all still there: "In Steward" is those gifts in the
// database; "Your file" is the receipt's money in the file; and the two differ by exactly the rows the page names. With
// the file's own key (a suite that just imported it) the file side less its refused rows is the key's total, and no year or donor differs.
// Red on main: DonorPerfect's file side is $599,413.78 over its own total (pledges and split totals added as money).
"use strict";
const { civilDay } = require("../clock");
const CREDITS = "'soft credit','soft-credit','soft_credit','matching gift credit','matched gift credit','hard credit reversal'";
module.exports = async function checkPageAgrees({ q, get, agree, diffs, money, orgId, today, imports, fileKey }) {
  const sheets = imports.filter(i => i.shape === "sheet" && i.line_rows != null && i.gift_rows === Number(i.line_rows));
  await Promise.all(sheets.map(async imp => {
    const [v, r] = await Promise.all([`/imports/${encodeURIComponent(imp.id)}/verify`, `/imports/${encodeURIComponent(imp.id)}`].map(p => get(p).catch(() => null)));
    if (!v || !v.money || v.money.fileCents == null) return;
    const [h] = await q(`SELECT COALESCE(SUM(ROUND(g.amount * 100)), 0)::bigint AS c FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
                          WHERE g.org_id = $1 AND g.import_id = $2 AND (d.deleted_at IS NULL OR d.staged_import_id = g.import_id) AND (g.date IS NULL OR LEFT(g.date, 10) <= $3)
                            AND LOWER(TRIM(COALESCE(g.type, ''))) NOT IN (${CREDITS})`, [orgId, imp.id, today || civilDay()]);
    const foot = r && r.import && r.import.footing;
    agree(`import ${imp.id}, the check page's In Steward`, [["its gifts in the database", Number(h.c)], ["the check page, less gifts already here", v.money.heldCents - (v.money.alreadyCents || 0)]], money);
    agree(`import ${imp.id}, the file's money`, [["the check page", v.money.fileCents], ["the receipt", foot && foot.dollars ? foot.dollars.moneyFileCents : undefined]], money);
    agree(`import ${imp.id}, the file less the rows the check page names`, [["In Steward", v.money.heldCents], ["Your file less them", v.money.fileCents - v.money.gaps.reduce((s, g) => s + g.cents, 0)]], money);
    if (!fileKey || !fileKey.gifts || imports.length !== 1) return;
    // The key counts gifts. A row the importer refused (money paid out, a refund with no gift) is in the file's total and named
    // beside it; a promise never is. import-systems.test.js holds the stricter rule, the key outright, for files with no such row.
    const aside = v.money.gaps.filter(g => g.bucket === "set aside").reduce((s, g) => s + g.cents, 0);
    agree(`import ${imp.id}, the file's own total`, [["the file's key", fileKey.gifts.cents], ["the check page's Your file, less its set-aside rows", v.money.fileCents - aside]], money);
    for (const g of v.money.gaps) if (g.bucket !== "set aside") diffs.push(`import ${imp.id}, the check page's total holds rows that are not the file's money: ${g.sentence}`);
    // Not held here, OPEN in docs/fleet/FIX-61.md: the People line, and gifts with no fund named beside the default fund they went to.
    for (const l of v.byYear || []) if (!l.matches && !aside) diffs.push(`import ${imp.id}, the check page's "${l.label}" line differs: the file ${l.file}, Steward ${l.held}`);
    for (const s of v.spot || []) if (!s.matches) diffs.push(`import ${imp.id}, the check page's donor check differs for one person: the file ${JSON.stringify(s.file)}, Steward ${JSON.stringify(s.held && { cents: s.held.cents, gifts: s.held.gifts, last: s.held.last })}`);
  }));
  // MIGRATE-1: a verification sheet can't disagree with the check page of any import on it, and every difference on it is its named parts.
  const moves = await get("/migrations").catch(() => null);
  for (const m of (moves && moves.migrations) || []) {
    const s = await get(`/migrations/${m.id}`).catch(() => null);
    if (!s || !s.sections) { diffs.push(`verification sheet ${m.id} did not open`); continue; }
    const pages = await Promise.all(s.runs.map(r => get(`/imports/${encodeURIComponent(r.id)}/verify`).catch(() => null)));
    const total = s.sections[0].lines.find(l => l.key === "total");
    if (pages.every(v => v && v.money && v.money.fileCents != null)) {
      agree(`verification sheet ${m.id}, Steward`, [["the sheet", total.steward], ["its imports' check pages, less gifts already here", pages.reduce((n, v) => n + v.money.heldCents - (v.money.alreadyCents || 0), 0)]], money);
      if (s.sections[0].from === "From your export file") agree(`verification sheet ${m.id}, the export file`, [["the sheet", total.old], ["its imports' check pages", pages.reduce((n, v) => n + v.money.fileCents, 0)]], money);
    }
    for (const l of s.sections.flatMap(x => x.lines)) if (l.old != null) agree(`verification sheet ${m.id}, "${l.label}"`, [["the difference", l.old - l.steward], ["its named parts and Not explained", l.reasons.reduce((n, r) => n + r.value, 0) + l.unexplained]], l.kind === "money" ? money : String);
  }
};
