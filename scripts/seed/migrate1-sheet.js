// scripts/seed/migrate1-sheet.js · MIGRATE-1. HARBORLIGHT'S MOVE FROM DONORPERFECT, AND THE SHEET THEIR DIRECTOR SIGNED.
//
// A made-up DonorPerfect gift export holding Harborlight's own gifts from two past years, and two rows that are honest
// differences: one gift the old system had twice (merged), and one dated ahead (set aside). Its giving summary, built from
// the same rows, stands beside it. No gift is added or changed: the gifts that were already in the demo are named as this
// import's, so every other figure on the demo is what it was.
//
// The sheet is worked out, drawn and stored by the server's own code (server/imports/migrations/), and the seed stops
// if it doesn't come out signed with exactly those two differences and nothing unexplained.
"use strict";
const crypto = require("crypto");
const { GIFT } = require("../../shared/numbers/money");
const O = require("../../server/reports/oldReports");

const IMPORT = "imp_b72demo_dpmove", MOVE = "mig_b72demo_dpmove", SHEET = "sht_b72demo_dpsummary", BATCH = "orb_b72demo_dpmove";
const FILE = "donorperfect-gifts-export.csv", REPORT = "DonorPerfect Giving Summary.csv";
const WHO = { id: "u_b72demo", name: "Dana Reyes" };
const AHEAD = 60000;   // $600.00, dated ahead
const sha = t => crypto.createHash("sha256").update(t).digest("hex"), dollars = c => (c / 100).toFixed(2);
const csv = rows => rows.map(r => r.map(v => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(",")).join("\n") + "\n";

async function seedMigrate1(q, ORG, { TODAY, dAdd }) {
  const Y = Number(TODAY.slice(0, 4)) - 3, ids = [MOVE];
  for (const t of ["migration_signatures", "migration_signers", "migration_reports", "migration_runs"]) await q(`DELETE FROM ${t} WHERE org_id=$1 AND migration_id = ANY($2::text[])`, [ORG, ids]);
  await q("DELETE FROM migrations WHERE org_id=$1 AND id=$2", [ORG, MOVE]);
  await q("DELETE FROM import_file_rows WHERE org_id=$1 AND import_id=$2", [ORG, IMPORT]);

  const gifts = await q(`SELECT g.id, g.donor_id, d.name, LEFT(g.date::text, 10) AS day, ROUND(g.amount * 100)::bigint AS cents, COALESCE(f.name, 'General Operating') AS fund
      FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id LEFT JOIN fin_funds f ON f.id=g.fund_id AND f.org_id=g.org_id
     WHERE g.org_id=$1 AND ${GIFT("g")} AND g.import_id IS NULL AND g.refund_of IS NULL AND d.deleted_at IS NULL AND d.erased_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM gifts r WHERE r.refund_of=g.id) AND g.date >= $2 AND g.date <= $3 ORDER BY g.date, g.id`, [ORG, `${Y - 1}-01-01`, `${Y}-12-31`]);
  if (gifts.length < 20) throw new Error(`migrate1 seed: Harborlight has only ${gifts.length} gifts in ${Y - 1} and ${Y}`);
  const number = new Map(); for (const g of gifts) if (!number.has(g.donor_id)) number.set(g.donor_id, 2001 + number.size);
  const twice = gifts.reduce((a, g) => (Math.abs(Number(g.cents) - 25000) < Math.abs(Number(a.cents) - 25000) ? g : a)), ahead = gifts[0], aheadDay = dAdd(TODAY, 45);
  const rows = gifts.map((g, i) => ({ ...g, cents: Number(g.cents), line: i + 2, gift: String(70001 + i) }));
  const copyOf = rows.find(r => r.id === twice.id);
  const extra = [{ ...copyOf, line: rows.length + 2, reason: "copy", words: `an exact copy of row ${copyOf.line}` },
    { ...ahead, cents: AHEAD, day: aheadDay, line: rows.length + 3, gift: String(70001 + rows.length), reason: "future", words: "dated in the future" }];
  const all = [...rows, ...extra], file = csv([["GIFT_ID", "DONOR_ID", "DONOR_NAME", "GIFT_DATE", "AMOUNT", "GL_CODE"], ...all.map(r => [r.gift, number.get(r.donor_id), r.name, r.day, dollars(r.cents), r.fund])]);

  // the import, as the importer stores one: every dollar of the file imported or set aside
  const inC = all.reduce((n, r) => n + r.cents, 0), setC = extra.reduce((n, r) => n + r.cents, 0), at = `${dAdd(TODAY, -75)}T15:00:00Z`;
  const summary = { fileName: FILE, rowsIn: all.length, giftsCreated: rows.length, rowsSetAside: 2, dollarsIn: dollars(inC), dollarsCreated: dollars(inC - setC), dollarsSetAside: dollars(setC),
    fromSystem: "DonorPerfect", aside: extra.map(r => ({ sheet: null, line: r.line, who: r.name, cents: r.cents, reason: r.words })), files: [{ name: FILE, bytes: Buffer.byteLength(file), sha256: sha(file) }] };
  // what its check page reads, from the function the importer stores it with; the ten donors it spot-checks are always the same ten
  const at0 = r => ({ ...r, personKey: r.donor_id, date: r.day, rowId: r.gift, kind: "gift", sheet: null });
  summary.verifyFile = require("../../server/onboard/sheetVerify").fileFacts({ u: { gifts: rows.map(at0), pledges: [], aside: summary.aside, people: [...new Map(rows.map(r => [r.donor_id, { key: r.donor_id, name: r.name }])).values()] },
    personId: new Map(rows.map(r => [r.donor_id, r.donor_id])), dupLines: new Set(), duplicateCents: 0, pledgeCents: 0, installmentCents: 0, random: () => 0.5 });
  await q(`INSERT INTO imports (id, org_id, name, source_filename, shape, started_at, committed_at, rows_in, gifts_created, donors_created, donors_merged, rows_set_aside, rows_errored, dollars_in, dollars_created, actor_user_id, actor_user_name, summary_json, created_at)
           VALUES ($1,$2,$3,$3,'sheet',$4,$4,$5,$6,0,0,2,0,$7,$8,$9,$10,$11::jsonb,$4) ON CONFLICT (id) DO UPDATE SET shape=EXCLUDED.shape, committed_at=EXCLUDED.committed_at, rows_in=EXCLUDED.rows_in, gifts_created=EXCLUDED.gifts_created, dollars_in=EXCLUDED.dollars_in, dollars_created=EXCLUDED.dollars_created, summary_json=EXCLUDED.summary_json, reversed_at=NULL`,
    [IMPORT, ORG, FILE, at, all.length, rows.length, dollars(inC), dollars(inC - setC), WHO.id, WHO.name, JSON.stringify(summary)]);
  await q("UPDATE gifts SET import_id=$2 WHERE org_id=$1 AND id = ANY($3::text[])", [ORG, IMPORT, rows.map(r => r.id)]);
  const col = f => all.map(f);
  await q(`INSERT INTO import_file_rows (org_id, import_id, n, sheet, line, kind, reason, words, gift_id, donor_id, who, old_key, old_id, date, cents, fund, campaign)
           SELECT $1, $2, v.n, NULL, v.line, v.kind, v.reason, v.words, v.gift, v.donor, NULL, 'id:' || v.old, v.old, v.day, v.cents, v.fund, NULL
             FROM unnest($3::int[], $4::int[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[], $10::text[], $11::text[], $12::bigint[], $13::text[]) AS v(n, line, kind, reason, words, gift, donor, old, day, cents, fund)`,
    [ORG, IMPORT, all.map((_, i) => i + 1), col(r => r.line), col(r => (r.reason ? "aside" : "gift")), col(r => r.reason || null), col(r => r.words || null), col(r => (r.reason ? null : r.id)), col(r => r.donor_id), col(r => String(number.get(r.donor_id))), col(r => r.day), col(r => r.cents), col(r => r.fund)]);

  // its own giving summary, kept as a file: no historical totals, so no other report on the demo moves
  const years = [...new Set(all.map(r => r.day.slice(0, 4)))].sort().map(y => { const x = all.filter(r => r.day.startsWith(y)); return [y, x.length, new Set(x.map(r => r.donor_id)).size, dollars(x.reduce((n, r) => n + r.cents, 0))]; });
  const text = csv([["Year", "Number of Gifts", "Number of Donors", "Total Amount"], ...years, ["Grand Total", all.length, number.size, dollars(inC)]]), t = O.parseCsv(text);
  const buf = Buffer.from(text, "utf8"), asset = "pa_" + sha(ORG + "|sheetfile|text/csv|").slice(0, 8) + sha(buf).slice(0, 16);
  await q(`INSERT INTO portal_assets (id,org_id,kind,content_type,bytes,storage,data) VALUES ($1,$2,'sheetfile','text/csv',$3,'db',$4) ON CONFLICT (id) DO UPDATE SET deleted_at=NULL`, [asset, ORG, buf.length, buf.toString("base64")]);
  await q(`INSERT INTO old_report_batches (id,org_id,created_by,created_by_name,created_at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING`, [BATCH, ORG, WHO.id, WHO.name, at]);
  await q(`DELETE FROM stored_sheets WHERE org_id=$1 AND id=$2`, [ORG, SHEET]);
  await q(`INSERT INTO stored_sheets (id,org_id,kind,title,file_name,content_type,bytes,asset_id,headers,rows,batch_id,report_kind,source_system,mapping,created_by,created_by_name,created_at)
           VALUES ($1,$2,'old_report','DonorPerfect Giving Summary',$3,'text/csv',$4,$5,$6::jsonb,$7::jsonb,$8,'giving_summary','donorperfect',$9::jsonb,$10,$11,$12)`,
    [SHEET, ORG, REPORT, buf.length, asset, JSON.stringify(t.headers), JSON.stringify(t.rows), BATCH, JSON.stringify(O.guessMapping(t.headers)), WHO.id, WHO.name, at]);

  await q(`INSERT INTO migrations (id, org_id, system, name, created_at, created_by, created_by_name) VALUES ($1,$2,'donorperfect','Move from DonorPerfect',$3,$4,$5)`, [MOVE, ORG, at, WHO.id, WHO.name]);
  await q(`INSERT INTO migration_runs (org_id, migration_id, import_id, created_by, created_by_name) VALUES ($1,$2,$3,$4,$5)`, [ORG, MOVE, IMPORT, WHO.id, WHO.name]);
  await q(`INSERT INTO migration_reports (org_id, migration_id, sheet_id, created_by, created_by_name) VALUES ($1,$2,$3,$4,$5)`, [ORG, MOVE, SHEET, WHO.id, WHO.name]);
  if (!process.env.DATABASE_URL) { console.log("[seed] migrate-1: the move is there, unsigned (no DATABASE_URL for the server's own code)"); return; }

  const M = require("../../server/imports/migrations/model"), W = require("../../server/imports/migrations/words"), { storeSignature } = require("../../server/imports/migrations/routes"), { query, run } = require("../../db");
  const L = await M.loadMigration(query, ORG, MOVE), s = M.buildSheet(L), total = s.sections[0].lines.find(l => l.key === "total");
  const named = total.reasons.map(r => `${r.key} ${r.value}`).join(", ");
  if (named !== `future ${-AHEAD}, dup ${-copyOf.cents}`   /* FIX-65: In Steward minus your file */ || s.sections.some(x => x.lines.some(l => l.unexplained))) throw new Error(`migrate1 seed: the sheet's differences are "${named}", with ${s.unexplained} lines not explained`);
  await storeSignature({ run }, { L, sheet: { ...s, headline: W.headline(s) }, name: WHO.name, title: "Executive Director", who: WHO, at: new Date(`${dAdd(TODAY, -70)}T16:20:00Z`) });
  console.log(`[seed] migrate-1: a signed move from DonorPerfect, ${rows.length} gifts. ${W.headline(s)}`);
}

module.exports = { seedMigrate1, IMPORT, MOVE };
