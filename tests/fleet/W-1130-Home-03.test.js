// fleet: "Thank-you Mark sent Undo: count stayed 163 and the row stayed missing until reload" · "Add to a journey from Reports: no toast, count, or Undo on the Reports page." · "Counts flash wrong while loading (Everyone 64, Donors 64, Contacts 0, settling to 129, 71, 58)" · "profile Next banner names only one gift for a two-gift donor."
// fixed by: TRUST-3
// inputs: Thank-you drafts → Mark sent, then the toast's Undo; Reports → Add to a journey; Donors loading; a two-gift donor's profile (made-up data in the test's own org)
//
// Undo and toasts show at once (item 4):
//   · Mark sent's Undo puts the draft back on the server and the list re-reads, as Skip's Undo always did; before,
//     the list had already re-read without the row, so un-hiding it found nothing until a reload.
//   · Add to a journey from Reports closes the report's menu and says on the page how many started, with Undo.
//   · Everyone, Donors and Contacts are kept with the filters they answer and are blank while another question loads.
//   · The profile's Next banner names every gift of the person still waiting for thanks.
"use strict";
const fs = require("fs");
const path = require("path");
const { ok, api, q } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");

const ORG = "org_fleet_w1130h03";
const src = p => fs.readFileSync(path.join(__dirname, "..", "..", p), "utf8");

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1130-Home-03 (test)");
  const who = await person(tok, "Perpetua Galloway");
  await q(`UPDATE donors SET created_at = '2026-10-01' WHERE org_id = $1`, [ORG]);   // FIX-63 item 5: started with Steward before these gifts, so their drafts are ready ones
  const g1 = await give(tok, who, { amount: 50, date: "2026-11-02" });
  const g2 = await give(tok, who, { amount: 25, date: "2026-11-20" });

  // Mark sent, then Undo: the draft is back in the list and in its count.
  await q(`DELETE FROM thank_you_drafts WHERE org_id = $1`, [ORG]);
  await q(`INSERT INTO thank_you_drafts (id, org_id, donor_id, gift_id, body, also_gift_ids) VALUES ('tyd_w1130h03', $1, $2, $3, 'Thank you, Perpetua.', '{}')`, [ORG, who, g1]);
  const before = (await api("GET", "/thank-yous", tok)).body || {};
  const sent = await api("POST", "/thank-yous/tyd_w1130h03/sent", tok);
  const during = (await api("GET", "/thank-yous", tok)).body || {};
  const undo = await api("POST", "/thank-yous/tyd_w1130h03/unsent", tok);
  const after = (await api("GET", "/thank-yous", tok)).body || {};
  ok("Mark sent takes the draft off the list", sent.status === 200 && during.count === before.count - 1, { before: before.count, during: during.count, status: sent.status });
  ok("Undo puts it back, in the list and its count", undo.status === 200 && after.count === before.count && (after.drafts || []).some(d => d.id === "tyd_w1130h03"), { after: after.count, status: undo.status });
  // FIX-103: the write and its Undo are the open letter's own (ThankYouOpen.jsx), and the list hands it what to do once undone
  ok("the list re-reads on Undo, as Skip's Undo does", /unsent`, \{ method: "POST" \}\);[\s\S]{0,400}onUndone\(\);\s*announce\(\);/.test(src("client/src/components/communications/ThankYouOpen.jsx"))
    && /markSent\(d, \{[^\n]*onUndone: \(\) => \{ unhide\(d\.id\); reload\(\); \}/.test(src("client/src/components/ThankYouDrafts.jsx")));

  // The Next banner names both waiting gifts. (Thanked: g1 above was put back unthanked by Undo.)
  const ins = (await api("GET", `/insights/donor/${who}`, tok)).body || {};
  const a = ins.after || (ins.nextMove && ins.nextMove.after) || null;
  if (a) {
    ok("the Next banner's words name both gifts waiting for thanks", /\$50 gift on Nov 2, 2026 and the \$25 gift on Nov 20, 2026/.test(a.thankWords || ""), a.thankWords);
    ok("its reason says neither is thanked", /None of these 2 gifts is thanked yet/.test(a.why || ""), a.why);
  } else ok("the profile's next move answers (a move of its own, or the thank-you step)", !!(ins.move || ins.preparing), Object.keys(ins));
  void g2;

  // Reports' Add to a journey says what happened, with Undo, on the page.
  const ra = src("client/src/components/reports/ReportActions.jsx"), bj = src("client/src/components/BulkJourney.jsx");
  ok("Reports' Add to a journey closes with a toast that counts and offers Undo", /onDone=\{b => \{ setOpen\(null\); journeyToast\(b\); \}\}/.test(ra)
    && /offerUndo\(\{ message: b\.sentence[\s\S]{0,200}\/journeys\/batches\/\$\{encodeURIComponent\(b\.batchId\)\}\/undo/.test(ra), null);
  ok("the batch goes with Done to whoever closes the dialog", (bj.match(/onDone\(r\)/g) || []).length === 2);

  // Everyone, Donors and Contacts answer their own filters, or show nothing (FRESH-6).
  const dn = src("client/src/components/Donors.jsx");
  ok("the three counts are kept with the question they answer", /setRoleCounts\(r\.roleCounts\?\{key:roleKeyOf\(want\),counts:r\.roleCounts\}:null\)/.test(dn)
    && /const rowCounts=roleCounts&&roleCounts\.key===roleKeyOf\(dirQuery\(\)\)\?roleCounts\.counts:null;/.test(dn)
    && (dn.match(/roleCounts=\{/g) || []).length === (dn.match(/roleCounts=\{rowCounts\}/g) || []).length);   // FIX-102: nothing is handed the unkeyed counts
});
