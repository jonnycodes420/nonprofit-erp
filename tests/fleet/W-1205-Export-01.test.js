// fleet: "The audit log claims the donors export had 81 rows; the banner said 77 and the file has 77." "Donors export: 77 rows against 75 people on the Donors tab." "donors.csv 137 rows against Everyone 135; gifts.csv 291 against 287 posted."
// fixed by: HONEST-7
// inputs: Donors → Export CSV in the test's own org (made-up people, two of them on records that share an email and one with a two-line street address); the Your Data zip's README lines from 137 people (2 archived) and 291 gift rows (287 posted, 4 refunds)
//
// HONEST-7 item 3. Every export foots to its screen. The audit row counted the file's lines, so a mailing address with
// a line break in it was two rows (81 against the file's 77); it now takes the route's own count, and a line break
// inside a quoted cell is part of its row. The donors banner says what its rows are: people on more than one record.
// The zip's README says each file's rows beside the screen that counts them. Red on main: the audit row said 6 for a
// file of 5 rows, the export had no sentence, and the README said "donors.csv: 137" and nothing more.
"use strict";
const { ok, q, BASE } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");
const EF = require("../../shared/numbers/exportFooting");

run(async () => {
  const ORG = "org_fleet_w1205export";
  const tok = await freshOrg(ORG, "Fleet W-1205-Export-01 (test)");
  for (const n of ["Ottoline Marchbanks", "Severin Qualtrough", "Imelda Rookwood", "Barnaby Thistlewaite"]) await person(tok, n);
  // a second record for one person, sharing her email (the fleet's "4 people appear more than once"), and a street address on two lines
  await q(`UPDATE donors SET email='ottoline.marchbanks@fleet.invalid' WHERE org_id=$1 AND name='Severin Qualtrough'`, [ORG]);
  await q(`UPDATE donors SET name='Ottoline Marchbanks (second record)' WHERE org_id=$1 AND name='Severin Qualtrough'`, [ORG]);
  await q(`UPDATE donors SET address=E'14 Weir Lane\\nFlat 2', city='Harrowgate', state='VT', zip='05401' WHERE org_id=$1 AND name='Imelda Rookwood'`, [ORG]);
  await person(tok, "Percival Ashcombe");

  // the audit row this export writes comes after every row already here (the database's clock, not the test's)
  const [{ t0 }] = await q(`SELECT COALESCE(MAX(created_at), 'epoch'::timestamptz) AS t0 FROM fin_audit_log WHERE org_id=$1`, [ORG]);
  const r = await fetch(`${BASE}/donors/export/csv`, { headers: { Authorization: "Bearer " + tok } });
  const body = await r.text();
  const said = Number(r.headers.get("X-Steward-Export-Count"));
  const sentence = decodeURIComponent(r.headers.get("X-Steward-Export-Sentence") || "");
  const lines = body.split(/\r?\n/).filter(Boolean).length - 1;
  ok("the file has 5 rows, its header says 5, and a two-line address makes its physical lines more than its rows",
    r.status === 200 && said === 5 && EF.csvRecordCount(body) === 5 && lines === 6, { status: r.status, said, records: EF.csvRecordCount(body), lines });
  ok("the banner's sentence says what the rows are: one person appears more than once", /^5 rows: 1 person appears more than once \(2 records share an email/.test(sentence), sentence);
  let audit = null;
  for (let i = 0; i < 20 && !audit; i++) {
    [audit] = await q(`SELECT record_count FROM fin_audit_log WHERE org_id=$1 AND request_path LIKE '/donors/export/csv%' AND created_at > $2 ORDER BY created_at DESC LIMIT 1`, [ORG, t0]);
    if (!audit) await new Promise(res => setTimeout(res, 150));
  }
  ok("the audit row says the banner's count, 5 (main: 6, one per physical line)", !!audit && Number(audit.record_count) === 5, audit);

  // The Your Data zip's README, from the fleet's counts (the rows are the zip's own: archived_at, erased_at, file_kind).
  const donors = Array.from({ length: 137 }, (_, i) => ({ archived_at: i < 2 ? "2026-11-30" : null }));
  const gifts = [...Array.from({ length: 287 }, () => ({ file_kind: "posted" })), ...Array.from({ length: 4 }, () => ({ file_kind: "refund" }))];
  const z = EF.zipFooting({ donors, gifts });
  ok("the README says donors.csv's 137 rows beside Everyone's 135, and why", z.donorsLine === "donors.csv: 137 rows. Everyone counts 135; this file also holds 2 archived records, which Everyone leaves out. People in Trash are not in it.", z.donorsLine);
  ok("the README says gifts.csv's 291 rows are 287 posted gifts and 4 refunds", /^gifts\.csv: 291 rows: 287 gifts posted to the ledger \(Finance's Posted\) and 4 refunds \(rows below zero\)\./.test(z.giftsLine), z.giftsLine);
  // The bookkeeper's file, from its own rows: the month close and the banner read this (W-1201-Board-01 drives the route).
  const f = EF.giftFileFooting([{ giftId: "a", cents: 5000, counted: true }, { giftId: "b", cents: 3000, counted: true }, { giftId: "b", cents: 2000, counted: true }, { giftId: "r", cents: -1500 }]);
  ok("the bookkeeper's file says its 4 rows are 2 gifts, a refund and a split gift's second line", f.sentence === "4 rows: 2 gifts, as Finance counts them; the other 2 are 1 refund (a row below zero) and 1 more line for a gift split across funds.", f.sentence);
});
