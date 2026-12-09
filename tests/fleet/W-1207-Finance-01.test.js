// fleet: "After the Wave 16 1,000 gift import was undone through Imports, Finance Recent postings still shows a live Undo
// button for '1,000 gifts, $5,000' (and for '1 gift, $50' and '2 gifts, $55.55', also already undone). The deposit
// posting was never separately reversed in the audit log. Clicking behavior is unknown (error, no op, or a second
// $5,000 subtraction)."
// fixed by: MONEY-2
// inputs: an import of 2 gifts ($55.55, made-up donors), Finance > Post to the books > Post, Imports > Undo, then
// Finance's Recent postings and its Undo, and Recent changes
//
// Reproduced on staging (org_stagewalk, read-only SQL): the three batches had undone_at NULL and no ledger rows left.
// What the click did (read in code, server/finance/ledgerPost.js): deleted 0 rows, stamped the batch undone and said
// "Undone. 0 gifts ... ($0)". No second subtraction; a live button on an empty posting. Now a posting is undone when
// its Undo ran or its last row went (a trigger stamps it), every screen reads that one state, and a second Undo is
// refused in a sentence. tests/real-shaped.test.js §M2 runs the same walk with the truth check.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, run } = require("./lib/org");

const ORG = "org_fleet_w1207f01";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1207-Finance-01 (test)");
  const runId = "imp_fleet_w1207f01_" + Math.random().toString(36).slice(2, 10);
  await api("POST", "/donors/import-combined", tok, { donors: [{ name: "Octavian Merriweather", email: "octavian.m@fleet.invalid" }, { name: "Seraphina Dunleavy", email: "seraphina.d@fleet.invalid" }],
    gifts: [{ donorIndex: 0, amount: 50, date: "2026-12-05", type: "cash", externalId: runId + "a" }, { donorIndex: 1, amount: 5.55, date: "2026-12-05", type: "cash", externalId: runId + "b" }], importId: runId });
  await api("POST", "/imports", tok, { id: runId, name: "wave-16.csv", sourceFilename: "wave-16.csv", shape: "gift_file_with_donors", rowsIn: 2, donorsCreated: 2, giftsCreated: 2, dollars: 55.55 });
  const w = (await api("GET", "/finance/ledger-post", tok)).body || {};
  const post = await api("POST", "/finance/ledger-post", tok, { all: { rows: w.waiting.n, cents: w.waiting.cents } });
  const id = post.body && post.body.batchId;
  ok("posted: '2 gifts, $55.55'", post.status === 201 && post.body.cents === 5555, post.body);
  const undo = await api("POST", `/imports/${runId}/reverse`, tok, {});
  for (let i = 0; undo.status === 202 && i < 80; i++) { const s = await api("GET", `/imports/${runId}/undo-status`, tok); if (/^Undone/.test((s.body || {}).sentence || "")) break; await new Promise(r => setTimeout(r, 250)); }
  const b = ((await api("GET", "/finance/ledger-post", tok)).body.recent || []).find(x => x.id === id) || {};
  ok("after Imports > Undo, Recent postings shows 'Undone <date>' and no Undo", b.undone === true && /^Undone [A-Z][a-z]{2} \d{1,2}, \d{4}$/.test(b.undoneWords || ""), b);
  const again = await api("POST", `/finance/ledger-post/${id}/undo`, tok, {});
  ok("the click is refused with a sentence; nothing changes", again.status === 409 && /^That posting was already undone on .+\. Nothing changed\.$/.test(again.body.sentence || ""), again.body);
  const rc = (((await api("GET", "/recent-changes", tok)).body || {}).rows || []).find(r => r.id === "post:" + id);
  ok("Recent changes says the same, with no Undo", !!rc && rc.undoneWords === b.undoneWords && !rc.undo, rc);
});
