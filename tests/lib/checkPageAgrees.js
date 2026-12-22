// tests/lib/checkPageAgrees.js · FIX-61, a leg of the truth check (surfacesAgree.js). AN IMPORT'S CHECK PAGE IS ITS FILE.
// GET /imports/:id/verify for each spreadsheet import whose gifts are all still there: "In Steward" is those gifts in the
// database; "Your file" is the receipt's money in the file; and the two differ by exactly the rows the page names. With
// the file's own key (a suite that just imported it) the file side less its refused rows is the key's total, and no year or donor differs.
// Red on main: DonorPerfect's file side is $599,413.78 over its own total (pledges and split totals added as money).
// FIX-65: and its money table (checkTable.js) foots: rows to totals, each figure to its rows, refunds on their gift's row.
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
    // (with the one table, its rows name the difference, an edit made in Steward since included: the table's leg below)
    if (!v.table) agree(`import ${imp.id}, the file less the rows the check page names`, [["In Steward", v.money.heldCents], ["Your file less them", v.money.fileCents - v.money.gaps.reduce((s, g) => s + g.cents, 0)]], money);
    // FIX-65: the money is one table. Its rows add up to the page's two totals; each figure opens rows that add up to it; a refund
    // whose gift Steward holds sits on the row of that gift ("Gifts, with their refunds"), never on a row of its own.
    if (v.table) {
      const t = v.table, sum = k => t.rows.reduce((n, x) => n + x[k], 0);
      agree(`import ${imp.id}, the check table's Your file`, [["its rows added up", sum("file")], ["its total", t.total.file], ["the page's Your file", v.money.fileCents]], money);
      agree(`import ${imp.id}, the check table's In Steward`, [["its rows added up", sum("held")], ["its total", t.total.held], ["the page's In Steward", v.money.heldCents]], money);
      if (v.money.foots && t.rows.some(x => x.key === "unexplained")) diffs.push(`import ${imp.id}, the check table has a Not explained row on a page that foots`);
      for (const x of t.rows) for (const side of x.key === "unexplained" ? [] : ["file", "held"]) {
        // the figure engine's own sum of every row it opens (cents), and on a file of up to 2,000 rows the rows themselves, added here
        const at = page => get(`/figures/import-check/rows?${new URLSearchParams({ import: imp.id, row: x.key, side, pageSize: "200", page: String(page) })}`).catch(() => null);
        const first = await at(1), rows = [...((first && first.rows) || [])];
        for (let page = 2; first && first.totalRows <= 2000 && rows.length < first.totalRows; page++) { const got = await at(page); if (!got || !(got.rows || []).length) break; rows.push(...got.rows); }
        const name = `import ${imp.id}, the check table's "${x.label}", ${side === "file" ? "Your file" : "In Steward"}`;
        agree(name, [["the figure", x[side]], ["the source's sum of the rows it opens", first ? first.cents : null]], money);
        if (first && first.totalRows <= 2000) agree(name, [["the figure", x[side]], ["the rows it opens, added here", Math.round(rows.reduce((n, r) => n + Number(r.amount) * 100, 0))]], money);
      }
      const [rf] = await q(`SELECT COUNT(*)::int AS n FROM import_file_rows f JOIN gifts g ON g.id = f.gift_id AND g.org_id = f.org_id AND g.import_id = f.import_id
                             JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id AND d.erased_at IS NULL AND (d.deleted_at IS NULL OR d.staged_import_id = g.import_id)
                            WHERE f.org_id = $1 AND f.import_id = $2 AND f.kind = 'refund' AND ROUND(g.amount * 100) = f.cents`, [orgId, imp.id]);
      const gifts = t.rows.find(x => x.key === "gifts") || { refunds: 0 };
      agree(`import ${imp.id}, the check table's refunds that Steward holds`, [["in the file, against a gift Steward holds", rf.n], ["on the gifts row", gifts.refunds]], String);
    }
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
      // FIX-77: with a report on the sheet, What you imported is the files' own total all the same, and its Steward side is the total's
      const imp = s.sections[0].lines.find(l => l.key === "imported");
      if (imp) agree(`verification sheet ${m.id}, What you imported`, [["the sheet", imp.old], ["its imports' check pages", pages.reduce((n, v) => n + v.money.fileCents, 0)]], money);
      if (imp) agree(`verification sheet ${m.id}, What you imported in Steward`, [["the line", imp.steward], ["Total giving in Steward", total.steward]], money);
    }
    for (const l of s.sections.flatMap(x => x.lines)) if (l.old != null) agree(`verification sheet ${m.id}, "${l.label}"`, [["the difference, In Steward minus the file (FIX-65)", l.steward - l.old], ["its named parts and Not explained", l.reasons.reduce((n, r) => n + r.value, 0) + l.unexplained], ["the line's own difference", l.diff]], l.kind === "money" ? money : String);
  }
};
