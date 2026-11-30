// tests/lib/types1Checks.js · TYPES-1. A SOFT CREDIT CAN'T BECOME A GIFT, AND A DATE CAN'T BECOME A NOTE.
//
// Run from tests/real-shaped.test.js (§T1; REAL_SHAPED_ONLY=T1 runs it alone). The fleet's typed file (29 Nov),
// rebuilt from the brief's words, into a fresh org through the background import the screen uses, then the
// truth check (tests/lib/surfacesAgree.js), then Undo and the truth check again:
//   · "soft_credit" in a Type column is Ben's soft credit on Ava's gift: a gift_soft_credits row, never money,
//     never in his Lifetime; "pledge_payment" pays Cal's pledge; the refund nets against its gift;
//   · ISO dates beside one "next Friday" are the gifts' dates: none on a note, the unreadable one set aside by name;
//   · the one receipt: rows in the file (never the header) = each row's one type, the same on the preview's
//     headline, the stored receipt and the receipt's footing.
// HOW IT GOES RED ON MAIN: Ben's row is a received $300 gift in his Lifetime; "When" is kept on the person and
// every gift is undated; the preview says "5 rows" where the receipt says 8.
"use strict";
const FILE = [
  "Name,Email,Amount,When,Type",
  "Ava Rook,ava.rook@example.test,300,2026-03-01,gift",
  "Ben Ostler,ben.ostler@example.test,300,2026-03-01,soft_credit",
  "Cal Nyberg,cal.nyberg@example.test,500,2026-04-02,pledge",
  "Cal Nyberg,cal.nyberg@example.test,200,2026-05-02,pledge_payment",
  "Ava Rook,ava.rook@example.test,-100,2026-03-09,refund",
  "Dora Penhale,dora.penhale@example.test,60,next Friday,gift",
  "TOTAL,,1260,,",
].join("\n") + "\n";

async function types1({ ok, api, q, freshOrg, importJob, surfaces }) {
  console.log("\n§T1 TYPES-1: the fleet's typed file, typed once from read to write");
  const ORG = "org_t1real";
  const tok = await freshOrg(ORG, "TYPES-1 typed file (test)");
  const R = await import("../../shared/sheetRead.js");
  const body = { fileName: "typed.csv", sheets: [{ name: "Sheet1", grid: R.gridFromText(FILE) }], answers: { pledgeDue: "none" } };
  const u = (await api("POST", "/sheet-import/understand", tok, body)).body || {};
  const col = h => ((u.tables || [])[0] || { columns: [] }).columns.find(c => c.header === h) || {};
  ok("§T1 a column of ISO dates with one 'next Friday' is the gifts' date, not a note or a field", col("When").role === "date", col("When"));
  ok("§T1 'next Friday' is set aside by name", (u.aside || []).some(a => a.line === 7 && /couldn't read/.test(a.reason)), u.aside);
  ok("§T1 'soft_credit' in a Type column is a soft credit, not a gift", (u.softCredits || []).length === 1 && !(u.gifts || []).some(g => g.who === "Ben Ostler"), { soft: u.softCredits, gifts: (u.gifts || []).map(g => g.who) });
  const { previewHeadline } = await import("../../shared/importHeadline.js");
  const h = previewHeadline(u);
  ok("§T1 the preview counts every row of the file, the header not among them (7)", h && h.rows === 7, h && h.sentence);
  const j = await importJob(tok, body);
  ok("§T1 the typed file imports", j.end && j.end.status === "done", j.end || j.start.body);
  const one = async (sql, a) => (await q(sql, a))[0];
  const ben = await one(`SELECT d.total_giving::numeric AS life, (SELECT COUNT(*) FROM gifts g WHERE g.donor_id=d.id)::int AS gifts,
                                (SELECT COALESCE(SUM(sc.amount),0) FROM gift_soft_credits sc WHERE sc.donor_id=d.id)::numeric AS soft
                           FROM donors d WHERE d.org_id=$1 AND d.name='Ben Ostler'`, [ORG]);
  ok("§T1 Ben has a $300 soft credit, no gift, and Lifetime $0", ben && Number(ben.soft) === 300 && ben.gifts === 0 && Number(ben.life) === 0, ben);
  const cal = await one(`SELECT (SELECT COUNT(*) FROM gifts g WHERE g.donor_id=d.id AND g.pledge_id IS NOT NULL)::int AS paid FROM donors d WHERE d.org_id=$1 AND d.name='Cal Nyberg'`, [ORG]);
  ok("§T1 Cal's pledge_payment is a gift on his pledge", cal && cal.paid === 1, cal);
  const noteRows = await q(`SELECT notes FROM gifts WHERE org_id=$1 AND notes IS NOT NULL AND notes <> ''`, [ORG]);
  const notes = await one(`SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1 AND (notes ILIKE '%When:%' OR notes ILIKE '%Date in your file%')`, [ORG]);
  ok("§T1 no date went into a gift's note (no \"When:\" or \"Date in your file\")", notes.n === 0, noteRows);
  const imp = await one(`SELECT id, rows_in, summary_json->'receipt'->>'sentence' AS s, summary_json->'headline'->>'sentence' AS hl FROM imports WHERE org_id=$1`, [ORG]);
  const d = (await api("GET", `/imports/${imp.id}`, tok)).body.import || {};
  ok("§T1 the stored receipt, the headline and the footing say the same 7 rows",
    imp.rows_in === 7 && /^7 rows in the file = 1 gift \+ 1 pledge payment \+ 1 refund \+ 1 pledge \+ 1 soft credit \+ 2 set aside ✓$/.test(imp.s || "") && /^7 rows:/.test(imp.hl || "") && d.footing && d.footing.rowsSentence === imp.s,
    { rows_in: imp.rows_in, receipt: imp.s, headline: imp.hl, footing: d.footing && d.footing.rowsSentence });
  await surfaces(ORG, { step: "TYPES-1 typed file imported" });
  const un = await api("POST", `/imports/${imp.id}/reverse`, tok, {});
  ok("§T1 Undo of the typed file", un.status < 300, un.body);
  await surfaces(ORG, { step: "TYPES-1 typed file undone" });
}

module.exports = { types1 };
